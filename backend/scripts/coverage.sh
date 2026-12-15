#!/usr/bin/env bash
# Merges cross-package coverage across every internal test package so the
# reported total is the union (go test with -coverpkg per package prints
# duplicate blocks that go tool cover does not merge reliably).
set -euo pipefail

cd "$(dirname "$0")/.."
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

packages=(api database logger models seed service testsupport)
for pkg in "${packages[@]}"; do
  go test "./internal/${pkg}" -count=1 -coverpkg=./internal/... -coverprofile="$TMP/cov_${pkg}.out" >/dev/null
done

python3 - "$TMP" <<'PY'
import collections, glob, sys
tmp = sys.argv[1]
merged = collections.defaultdict(int)
for f in glob.glob(f"{tmp}/cov_*.out"):
    for line in open(f):
        if line.startswith("mode:") or not line.strip():
            continue
        loc, stmts, cnt = line.split()[:3]
        merged[(loc, int(stmts))] += int(cnt)

out = "/tmp/ticket_booking_coverage.out"
with open(out, "w") as fh:
    fh.write("mode: set\n")
    for (loc, stmts), cnt in sorted(merged.items()):
        fh.write(f"{loc} {stmts} {1 if cnt > 0 else 0}\n")

tot, cov = collections.Counter(), collections.Counter()
for (loc, stmts), cnt in merged.items():
    pkg = "internal/" + loc.split("/internal/")[1].split("/")[0]
    tot[pkg] += stmts
    if cnt > 0:
        cov[pkg] += stmts

for pkg in sorted(tot):
    print(f"{pkg:22s} {cov[pkg]:4d}/{tot[pkg]:4d}  {100*cov[pkg]/tot[pkg]:5.1f}%")
print(f"{'TOTAL':22s} {sum(cov.values()):4d}/{sum(tot.values()):4d}  {100*sum(cov.values())/sum(tot.values()):5.1f}%")
print(f"profile: {out}")
print("html:    go tool cover -html=/tmp/ticket_booking_coverage.out")
PY
