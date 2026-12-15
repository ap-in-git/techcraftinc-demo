#!/usr/bin/env bash
# Simple stress test for the ticket booking API (curl + xargs only).
#
# Prerequisites:
#   - server running:        make run   (or BASE points at another instance)
#   - dev Postgres available (scripts/db-up.sh) when RESET=1
#
# Usage:
#   ./scripts/stress.sh                       # all scenarios, resets DB between them
#   MODE=oversell ./scripts/stress.sh         # only the oversell race
#   MODE=idempotency ./scripts/stress.sh      # only the idempotency storm
#   MODE=throughput ./scripts/stress.sh       # only the latency/throughput run
#   CONCURRENCY=100 EXTRA=200 ./scripts/stress.sh
#   RESET=0 BASE=http://host:8080 ./scripts/stress.sh
set -uo pipefail

BASE="${BASE:-http://localhost:8080}"
EVENT="${EVENT:-10000000-0000-4000-8000-000000000001}"
GA_TIER="${GA_TIER:-30000000-0000-4000-8000-000000000003}"
USER_ID="${USER_ID:-20000000-0000-4000-8000-000000000001}"
CONCURRENCY="${CONCURRENCY:-50}"
EXTRA="${EXTRA:-100}"
IDEMPOTENCY_N="${IDEMPOTENCY_N:-100}"
THROUGHPUT_N="${THROUGHPUT_N:-300}"
MODE="${MODE:-all}"
RESET="${RESET:-1}"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT
FAILED=0

export BASE EVENT GA_TIER USER_ID

json_field() {
  # json_field <curl-json-stdin> <key>
  python3 -c 'import json,sys; print(json.load(sys.stdin).get(sys.argv[1], ""))' "$1"
}

event_remaining() {
  curl -s "$BASE/api/events/$EVENT" | python3 -c 'import json,sys; print(json.load(sys.stdin)["remaining"])'
}

reset_db() {
  if [ "$RESET" != "1" ]; then
    echo "(RESET=0: skipping DB reset)"
    return 0
  fi
  echo "Resetting dev DB (seed -reset)..."
  (cd "$ROOT" && go run ./cmd/seed -reset >/dev/null)
}

check_server() {
  if ! curl -sf -o /dev/null "$BASE/healthz"; then
    echo "FAIL: server is not reachable at $BASE (start it with: make run)" >&2
    exit 1
  fi
}

summarize_statuses() {
  # summarize_statuses <file> <expected-ok>
  local file="$1" expected_ok="$2"
  local created conflicts other
  created=$(awk '$1==201' "$file" | wc -l | tr -d ' ')
  conflicts=$(awk '$1==409' "$file" | wc -l | tr -d ' ')
  other=$(awk '$1!=201 && $1!=409' "$file" | wc -l | tr -d ' ')
  echo "  status codes: 201=$created  409=$conflicts  other=$other  (total=$(wc -l < "$file" | tr -d ' '))"
  if [ "$other" != "0" ]; then
    echo "  unexpected statuses:"
    awk '$1!=201 && $1!=409 {c[$1]++} END {for (s in c) print "   ", s, c[s]}' "$file"
    FAILED=1
  fi
  if [ "$created" != "$expected_ok" ]; then
    echo "  FAIL: expected 201 count $expected_ok, got $created"
    FAILED=1
  fi
}

summarize_latency() {
  # summarize_latency <file> — latency is column 2 (seconds from curl)
  local file="$1" start="$2" end="$3" n="$4"
  sort -k2 -n "$file" | awk -v n="$n" -v start="$start" -v end="$end" '
    { t[NR] = $2 + 0 }
    END {
      if (NR == 0) exit
      p50 = t[int((NR - 1) * 0.50) + 1]
      p95 = t[int((NR - 1) * 0.95) + 1]
      p99 = t[int((NR - 1) * 0.99) + 1]
      max = t[NR]
      elapsed = end - start
      printf "  latency: p50=%.0fms p95=%.0fms p99=%.0fms max=%.0fms | wall=%.2fs req/s=%.1f\n", p50*1000, p95*1000, p99*1000, max*1000, elapsed, n/elapsed
    }'
}

post_booking() {
  # post_booking <idempotency-key> → prints "<http_code> <time_total>"
  local key="$1"
  curl -s -o /dev/null -w '%{http_code} %{time_total}\n' -X POST "$BASE/api/bookings" \
    -H 'Content-Type: application/json' \
    -H "X-User-Id: $USER_ID" \
    -H "Idempotency-Key: $key" \
    -d "{\"eventId\":\"$EVENT\",\"items\":[{\"tierId\":\"$GA_TIER\",\"qty\":1}]}"
}

# ---------------------------------------------------------------------------
# Scenario 1: oversell race
# Fire (capacity + EXTRA) concurrent unique-key reservations against all
# remaining tickets. Exactly `capacity` must succeed with 201; the rest 409.
# ---------------------------------------------------------------------------
scenario_oversell() {
  echo "=== 1. Oversell race ==="
  reset_db
  local cap n out
  cap=$(event_remaining)
  n=$((cap + EXTRA))
  out="$TMP_DIR/oversell.out"
  : > "$out"
  export GA_TIER EVENT USER_ID BASE
  echo "  inventory=$cap  requests=$n  concurrency=$CONCURRENCY  (expect 201=$cap, 409=$EXTRA)"

  local start end
  start=$(python3 -c 'import time; print(time.time())')
  seq 1 "$n" | xargs -P "$CONCURRENCY" -I{} bash -c '
    i="$1"
    curl -s -o /dev/null -w "%{http_code} %{time_total}\n" -X POST "$BASE/api/bookings" \
      -H "Content-Type: application/json" \
      -H "X-User-Id: $USER_ID" \
      -H "Idempotency-Key: stress-oversell-$i" \
      -d "{\"eventId\":\"$EVENT\",\"items\":[{\"tierId\":\"$GA_TIER\",\"qty\":1}]}"
  ' _ {} >> "$out"
  end=$(python3 -c 'import time; print(time.time())')

  summarize_latency "$out" "$start" "$end" "$n"
  summarize_statuses "$out" "$cap"

  local after
  after=$(event_remaining)
  if [ "$after" != "0" ]; then
    echo "  FAIL: remaining after oversell race is $after, want 0"
    FAILED=1
  else
    echo "  PASS: inventory exhausted exactly (remaining=0)"
  fi
}

# ---------------------------------------------------------------------------
# Scenario 2: idempotency storm
# N parallel requests with the same X-User-Id + Idempotency-Key.
# All successful should share one booking id; exactly one reservation/charge
# equivalent should exist (1 order, remaining decreased by 1).
# ---------------------------------------------------------------------------
scenario_idempotency() {
  echo "=== 2. Idempotency storm ==="
  reset_db
  local cap key n list count after_remaining
  cap=$(event_remaining)
  n="$IDEMPOTENCY_N"
  key="stress-idem-$$"
  export GA_TIER EVENT USER_ID BASE IDEM_KEY="$key" TMP_DIR
  mkdir -p "$TMP_DIR/idem"

  echo "  same user + key='$key'  requests=$n  concurrency=$CONCURRENCY  (expect one 201 booking)"
  seq 1 "$n" | xargs -P "$CONCURRENCY" -I{} bash -c '
    i="$1"
    curl -s -w "\n%{http_code}\n" -X POST "$BASE/api/bookings" \
      -H "Content-Type: application/json" \
      -H "X-User-Id: $USER_ID" \
      -H "Idempotency-Key: $IDEM_KEY" \
      -d "{\"eventId\":\"$EVENT\",\"items\":[{\"tierId\":\"$GA_TIER\",\"qty\":1}]}" > "$TMP_DIR/idem/$i.out"
  ' _ {}
  python3 - "$TMP_DIR/idem" <<'PY'
import glob, json, os, sys
ids = set()
codes = {}
bad = []
for f in glob.glob(os.path.join(sys.argv[1], "*.out")):
    lines = [l for l in open(f).read().splitlines() if l.strip()]
    if not lines or not lines[-1].strip().isdigit():
        bad.append(f)
        continue
    code = lines[-1].strip()
    codes[code] = codes.get(code, 0) + 1
    body = "\n".join(lines[:-1])
    try:
        d = json.loads(body)
        if isinstance(d, dict) and d.get("id"):
            ids.add(d["id"])
    except Exception:
        if code == "201":
            bad.append(f)
print("  status codes:", " ".join(f"{k}={v}" for k, v in sorted(codes.items())))
print("  distinct booking ids:", len(ids))
if bad:
    print("  FAIL: unparseable responses:", len(bad))
    sys.exit(1)
if any(c not in ("201", "409") for c in codes):
    print("  FAIL: unexpected status codes")
    sys.exit(1)
if len(ids) != 1:
    print("  FAIL: expected exactly one booking id across successful responses")
    sys.exit(1)
PY
  if [ $? -ne 0 ]; then FAILED=1; fi

  list=$(curl -s "$BASE/api/users/$USER_ID/bookings")
  count=$(echo "$list" | python3 -c 'import json,sys; print(len(json.load(sys.stdin)))')
  after_remaining=$(event_remaining)
  echo "  bookings for user: $count  remaining: $cap -> $after_remaining"
  if [ "$count" != "1" ]; then
    echo "  FAIL: expected 1 booking for the user, got $count"
    FAILED=1
  fi
  if [ "$after_remaining" != "$((cap - 1))" ]; then
    echo "  FAIL: remaining should decrease by exactly 1"
    FAILED=1
  fi
  if [ "$count" = "1" ] && [ "$after_remaining" = "$((cap - 1))" ]; then
    echo "  PASS: N concurrent retries produced one reservation"
  fi
}

# ---------------------------------------------------------------------------
# Scenario 3: throughput / latency (all reservations succeed, within capacity)
# ---------------------------------------------------------------------------
scenario_throughput() {
  echo "=== 3. Throughput / latency ==="
  reset_db
  local cap n out start end after
  cap=$(event_remaining)
  n="$THROUGHPUT_N"
  if [ "$n" -gt "$cap" ]; then n="$cap"; fi
  out="$TMP_DIR/throughput.out"
  : > "$out"
  export GA_TIER EVENT USER_ID BASE

  echo "  requests=$n  concurrency=$CONCURRENCY  (all unique keys, qty 1)"
  start=$(python3 -c 'import time; print(time.time())')
  seq 1 "$n" | xargs -P "$CONCURRENCY" -I{} bash -c '
    i="$1"
    curl -s -o /dev/null -w "%{http_code} %{time_total}\n" -X POST "$BASE/api/bookings" \
      -H "Content-Type: application/json" \
      -H "X-User-Id: $USER_ID" \
      -H "Idempotency-Key: stress-throughput-$i" \
      -d "{\"eventId\":\"$EVENT\",\"items\":[{\"tierId\":\"$GA_TIER\",\"qty\":1}]}"
  ' _ {} >> "$out"
  end=$(python3 -c 'import time; print(time.time())')

  summarize_latency "$out" "$start" "$end" "$n"
  summarize_statuses "$out" "$n"
  after=$(event_remaining)
  if [ "$after" != "$((cap - n))" ]; then
    echo "  FAIL: remaining after throughput run = $after, want $((cap - n))"
    FAILED=1
  else
    echo "  PASS: all $n reservations succeeded; remaining=$after"
  fi
}

check_server
case "$MODE" in
  oversell) scenario_oversell ;;
  idempotency) scenario_idempotency ;;
  throughput) scenario_throughput ;;
  all)
    scenario_oversell
    scenario_idempotency
    scenario_throughput
    ;;
  *)
    echo "Unknown MODE=$MODE (use oversell|idempotency|throughput|all)" >&2
    exit 2
    ;;
esac

echo
if [ "$FAILED" = "0" ]; then
  echo "ALL STRESS CHECKS PASSED"
else
  echo "SOME STRESS CHECKS FAILED"
  exit 1
fi
