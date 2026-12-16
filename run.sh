#!/usr/bin/env bash
#
# run.sh — build and run the whole stack (Postgres, API, hold reaper, web UI)
# with plain podman. No docker-compose / podman-compose needed.
#
#   ./run.sh up        build images, start everything, seed the database
#   ./run.sh down      stop everything (database volume is kept)
#   ./run.sh reset     stop everything and wipe the database
#   ./run.sh logs [x]  follow logs — db | api | reaper | web | all
#   ./run.sh ps        show the stack containers
#   ./run.sh seed      re-run the (idempotent) seeder
#   ./run.sh psql      open a psql shell in the database container
#   ./run.sh build     rebuild the images
#
# Tunables (env vars): WEB_PORT (default 5173), API_PORT (8080), PG_PORT
# (unset = Postgres not published on the host), STACK (container name prefix),
# PG_IMAGE.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

# ---------------------------------------------------------------- configuration
STACK="${STACK:-techcraft}"
NET="${STACK}-net"
VOLUME="${STACK}-pgdata"
DB_C="${STACK}-db"
API_C="${STACK}-api"
REAPER_C="${STACK}-reaper"
WEB_C="${STACK}-web"
API_IMG="${STACK}-api:local"
WEB_IMG="${STACK}-web:local"
DB_ALIAS="db"     # hostname inside the stack network
API_ALIAS="api"   # hostname nginx proxies to
LABEL="techcraft.stack=${STACK}"

PG_IMAGE="${PG_IMAGE:-docker.io/library/postgres:16-alpine}"
PG_USER="${PG_USER:-ticket}"
PG_PASS="${PG_PASS:-ticket_secret}"
PG_DB="${PG_DB:-ticket_booking}"
PG_PORT="${PG_PORT:-}"

API_PORT_EXPLICIT="${API_PORT:-}"
API_PORT="${API_PORT:-8080}"
WEB_PORT_EXPLICIT="${WEB_PORT:-}"
WEB_PORT="${WEB_PORT:-5173}"
API_PUBLISHED=0

DB_URL="postgres://${PG_USER}:${PG_PASS}@${DB_ALIAS}:5432/${PG_DB}?sslmode=disable"

# ---------------------------------------------------------------- output helpers
if [ -t 1 ]; then
  C_G=$'\033[32m'; C_Y=$'\033[33m'; C_R=$'\033[31m'; C_B=$'\033[1m'; C_0=$'\033[0m'
else
  C_G=""; C_Y=""; C_R=""; C_B=""; C_0=""
fi
step() { printf '%s→%s %s\n' "$C_B" "$C_0" "$*"; }
ok()   { printf '%s✓%s %s\n' "$C_G" "$C_0" "$*"; }
warn() { printf '%s!%s %s\n' "$C_Y" "$C_0" "$*" >&2; }
die()  { printf '%s✗%s %s\n' "$C_R" "$C_0" "$*" >&2; exit 1; }

usage() {
  cat <<'EOF'
run.sh — build and run the whole stack (Postgres, API, hold reaper, web UI)
with plain podman. No docker-compose / podman-compose needed.

  ./run.sh up [--build] [--no-seed]
                  build images, start everything, seed the database
                  --build    rebuild the images even if they exist
                  --no-seed  skip the (idempotent) seeder
  ./run.sh down      stop everything (database volume is kept)
  ./run.sh reset     stop everything, wipe the database, start again
  ./run.sh logs [x]  follow logs — db | api | reaper | web | all
  ./run.sh ps        show the stack containers
  ./run.sh seed      re-run the seeder (idempotent)
  ./run.sh psql      open a psql shell in the database container
  ./run.sh build     rebuild the images

Alternative: compose.yaml describes the same stack (same container names,
network, volume and labels), so either tool manages it:

  podman compose up --build     # needs a provider: podman-compose or docker-compose
  docker compose up --build

Tunables (env vars): WEB_PORT (default 5173), API_PORT (8080), PG_PORT
(unset = Postgres not published on the host), STACK (container name prefix),
PG_IMAGE.
EOF
}

# ---------------------------------------------------------------- prerequisites
need_podman() {
  command -v podman >/dev/null 2>&1 ||
    die "podman not found — install with: brew install podman && podman machine init"
  if ! podman info >/dev/null 2>&1; then
    if [ "$(uname -s)" = "Darwin" ]; then
      warn "podman machine is not running — starting it..."
      podman machine start >/dev/null || die "could not start the podman machine"
    else
      die "the podman service is not running"
    fi
  fi
}

# port_free <port> — true when nothing is listening on it locally
port_free() {
  if command -v lsof >/dev/null 2>&1; then
    ! lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1
  else
    ! (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null
  fi
}

resolve_ports() {
  if ! port_free "$WEB_PORT"; then
    if [ -n "$WEB_PORT_EXPLICIT" ]; then
      die "WEB_PORT=$WEB_PORT is already in use — pick another one"
    fi
    local p picked=""
    for p in $(seq $((WEB_PORT + 1)) $((WEB_PORT + 10))); do
      if port_free "$p"; then picked="$p"; break; fi
    done
    [ -n "$picked" ] || die "no free port between $WEB_PORT and $((WEB_PORT + 10))"
    warn "port $WEB_PORT is in use — web UI will use $picked"
    WEB_PORT="$picked"
  fi

  if ! port_free "$API_PORT"; then
    if [ -n "$API_PORT_EXPLICIT" ]; then
      die "API_PORT=$API_PORT is already in use — pick another one"
    fi
    warn "port $API_PORT is in use (a host backend?): the stack API stays internal; use http://localhost:${WEB_PORT}/api"
  else
    API_PUBLISHED=1
  fi
}

# ---------------------------------------------------------------- building
build_api() {
  step "building ${API_IMG} (backend)"
  podman build -t "$API_IMG" -f "$ROOT/backend/Dockerfile" "$ROOT/backend" >/dev/null
  ok "backend image built"
}

build_web() {
  step "building ${WEB_IMG} (frontend)"
  podman build -t "$WEB_IMG" -f "$ROOT/frontend/Dockerfile" "$ROOT/frontend" >/dev/null
  ok "frontend image built"
}

ensure_images() {
  if [ "$1" = "1" ] || ! podman image exists "$API_IMG"; then build_api; fi
  if [ "$1" = "1" ] || ! podman image exists "$WEB_IMG"; then build_web; fi
}

# Remove containers one at a time, dependents first: podman refuses to delete
# a container that another one depends on, and compose.yaml records exactly
# those dependencies (web → api → seed/reaper → db).
remove_containers() {
  local c
  for c in "$@"; do
    if ! podman rm -f "$c" >/dev/null 2>&1; then
      warn "could not remove container $c"
    fi
  done
}

# ---------------------------------------------------------------- services
ensure_network() {
  podman network exists "$NET" || podman network create "$NET" >/dev/null
}

ensure_db() {
  # The database container is always recreated (its data lives in the volume),
  # so `up` applies configuration changes; only the data survives.
  if podman container exists "$DB_C"; then
    step "recreating database container (volume ${VOLUME} is kept)"
    podman rm -f "$DB_C" >/dev/null 2>&1 || true
  else
    step "starting Postgres (${PG_IMAGE})"
  fi
  local port_args=()
  if [ -n "$PG_PORT" ]; then
    port_args=(-p "${PG_PORT}:5432")
  fi
  podman run -d --name "$DB_C" --network "$NET" --network-alias "$DB_ALIAS" \
    --label "$LABEL" --restart unless-stopped \
    --health-cmd="pg_isready -U ${PG_USER} -d ${PG_DB}" \
    --health-interval=10s --health-timeout=5s --health-retries=10 \
    -e POSTGRES_USER="$PG_USER" -e POSTGRES_PASSWORD="$PG_PASS" -e POSTGRES_DB="$PG_DB" \
    ${port_args[@]+"${port_args[@]}"} \
    -v "${VOLUME}:/var/lib/postgresql/data" \
    "$PG_IMAGE" >/dev/null
}

wait_db() {
  step "waiting for Postgres"
  local i
  for i in $(seq 1 60); do
    if podman exec "$DB_C" pg_isready -U "$PG_USER" -d "$PG_DB" >/dev/null 2>&1; then
      ok "database ready"
      return 0
    fi
    sleep 1
  done
  podman logs --tail 40 "$DB_C" >&2 || true
  die "Postgres did not become ready in 60s"
}

start_api() {
  step "starting API"
  local port_args=()
  if [ "$API_PUBLISHED" = "1" ]; then
    port_args=(-p "${API_PORT}:8080")
  fi
  # APP_ENV=production (gin release mode) + console logs + no log file: the
  # container's stdout is the log destination.
  podman run -d --name "$API_C" --network "$NET" --network-alias "$API_ALIAS" \
    --label "$LABEL" --restart unless-stopped \
    --health-cmd='wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1' \
    --health-interval=10s --health-timeout=3s --health-start-period=10s --health-retries=6 \
    -e PORT=8080 -e DATABASE_URL="$DB_URL" \
    -e APP_ENV=production -e LOG_FORMAT=console -e LOG_FILE=- \
    ${port_args[@]+"${port_args[@]}"} \
    "$API_IMG" >/dev/null
}

wait_api() {
  step "waiting for the API to become healthy"
  local i
  for i in $(seq 1 45); do
    if podman exec "$API_C" wget -qO- http://127.0.0.1:8080/healthz >/dev/null 2>&1; then
      ok "API healthy"
      return 0
    fi
    if [ "$(podman inspect -f '{{.State.Running}}' "$API_C" 2>/dev/null)" != "true" ]; then
      podman logs --tail 40 "$API_C" >&2 || true
      die "the API container exited — see logs above"
    fi
    sleep 1
  done
  podman logs --tail 40 "$API_C" >&2 || true
  die "the API did not become healthy in 45s"
}

run_seed() {
  step "seeding database (idempotent — safe to re-run)"
  podman run --rm --network "$NET" --label "$LABEL" \
    -e DATABASE_URL="$DB_URL" -e LOG_FORMAT=console -e LOG_FILE=- \
    "$API_IMG" /app/seed >/dev/null
  ok "database seeded"
}

start_reaper() {
  step "starting hold reaper"
  podman run -d --name "$REAPER_C" --network "$NET" \
    --label "$LABEL" --restart unless-stopped \
    --health-cmd='grep -q reaper /proc/1/comm || exit 1' \
    --health-interval=15s --health-timeout=3s --health-retries=3 \
    -e DATABASE_URL="$DB_URL" -e LOG_FORMAT=console -e LOG_FILE=- \
    "$API_IMG" /app/reaper >/dev/null
}

start_web() {
  step "starting web UI on port ${WEB_PORT}"
  podman run -d --name "$WEB_C" --network "$NET" \
    --label "$LABEL" --restart unless-stopped \
    --health-cmd='wget -qO- http://127.0.0.1/ >/dev/null || exit 1' \
    --health-interval=10s --health-timeout=3s --health-retries=6 \
    -p "${WEB_PORT}:80" \
    "$WEB_IMG" >/dev/null
}

wait_web() {
  step "waiting for the web UI"
  local i
  for i in $(seq 1 30); do
    if curl -fsS "http://127.0.0.1:${WEB_PORT}/" >/dev/null 2>&1; then
      ok "web UI reachable"
      return 0
    fi
    sleep 1
  done
  podman logs --tail 40 "$WEB_C" >&2 || true
  die "the web UI did not answer on port ${WEB_PORT}"
}

# ---------------------------------------------------------------- commands
cmd_up() {
  local force_build=0 do_seed=1
  local arg
  for arg in "$@"; do
    case "$arg" in
      --build) force_build=1 ;;
      --no-seed) do_seed=0 ;;
      *) die "unknown option for 'up': $arg" ;;
    esac
  done

  need_podman

  # Recreate the app containers first so their ports are free before we pick
  # one; the database container and its volume are left alone until ensure_db.
  # The seed container is one-shot but is also cleaned up when it was created
  # by compose.yaml instead.
  remove_containers "$WEB_C" "$API_C" "$REAPER_C" "${STACK}-seed"

  resolve_ports
  ensure_network
  ensure_images "$force_build"
  ensure_db
  wait_db

  start_api
  wait_api
  if [ "$do_seed" = "1" ]; then run_seed; fi
  start_reaper
  start_web
  wait_web

  echo
  ok "stack is up"
  printf '  %-8s http://localhost:%s\n' "Web" "$WEB_PORT"
  if [ "$API_PUBLISHED" = "1" ]; then
    printf '  %-8s http://localhost:%s/api  (docs: backend/API.md)\n' "API" "$API_PORT"
  else
    printf '  %-8s http://localhost:%s/api  (proxied; host port %s is busy)\n' "API" "$WEB_PORT" "$API_PORT"
  fi
  printf '  %-8s container %s, volume %s\n' "Postgres" "$DB_C" "$VOLUME"
  echo
  printf '  %-8s ./run.sh logs [db|api|reaper|web]\n' "Logs"
  printf '  %-8s ./run.sh down   (data kept)\n' "Stop"
  printf '  %-8s ./run.sh reset  (wipe database)\n' "Reset"
}

cmd_down() {
  need_podman
  step "stopping stack containers"
  remove_containers "$WEB_C" "$API_C" "$REAPER_C" "${STACK}-seed" "$DB_C"
  podman network rm "$NET" >/dev/null 2>&1 || true
  ok "stopped — database volume '$VOLUME' kept ('./run.sh reset' wipes it)"
}

cmd_reset() {
  need_podman
  cmd_down
  step "removing database volume"
  podman volume rm -f "$VOLUME" >/dev/null 2>&1 || true
  ok "database volume removed"
  cmd_up "$@"
}

cmd_build() {
  need_podman
  build_api
  build_web
}

cmd_logs() {
  need_podman
  local svc="${1:-api}"
  case "$svc" in
    all)
      local c
      for c in db api reaper web; do
        printf '\n=== %s ===\n' "$c"
        podman logs --tail 40 "${STACK}-${c}" 2>&1 || true
      done
      ;;
    db | api | reaper | web)
      podman logs -f --tail 200 "${STACK}-${svc}"
      ;;
    *) die "unknown service '$svc' — use db | api | reaper | web | all" ;;
  esac
}

cmd_ps() {
  need_podman
  podman ps -a --filter "label=${LABEL}" \
    --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}'
}

cmd_seed() {
  need_podman
  ensure_network
  run_seed
}

cmd_psql() {
  need_podman
  podman container exists "$DB_C" || die "database container '$DB_C' is not running (./run.sh up)"
  podman exec -it "$DB_C" psql -U "$PG_USER" -d "$PG_DB"
}

# ---------------------------------------------------------------- dispatch
cmd="${1:-up}"
if [ "$#" -gt 0 ]; then shift; fi

case "$cmd" in
  up) cmd_up "$@" ;;
  down) cmd_down "$@" ;;
  reset) cmd_reset "$@" ;;
  build) cmd_build "$@" ;;
  logs) cmd_logs "$@" ;;
  ps | status) cmd_ps "$@" ;;
  seed) cmd_seed "$@" ;;
  psql) cmd_psql "$@" ;;
  help | -h | --help) usage ;;
  *) usage; die "unknown command: $cmd" ;;
esac
