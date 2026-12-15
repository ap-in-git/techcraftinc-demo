#!/usr/bin/env bash
# Starts the local Postgres container in podman and ensures the test databases exist.
set -euo pipefail

CONTAINER="${PG_CONTAINER:-techcraft-postgres}"
PORT="${PG_PORT:-5433}"
IMAGE="${PG_IMAGE:-docker.io/library/postgres:16-alpine}"

if ! podman container exists "$CONTAINER" >/dev/null 2>&1; then
  podman volume create techcraft_pgdata >/dev/null 2>&1 || true
  podman run -d --name "$CONTAINER" \
    -e POSTGRES_USER=ticket \
    -e POSTGRES_PASSWORD=ticket_secret \
    -e POSTGRES_DB=ticket_booking \
    -p "${PORT}:5432" \
    -v techcraft_pgdata:/var/lib/postgresql/data \
    "$IMAGE" >/dev/null
else
  podman start "$CONTAINER" >/dev/null 2>&1 || true
fi

echo "Waiting for Postgres on port ${PORT}..."
for _ in $(seq 1 30); do
  if podman exec "$CONTAINER" pg_isready -U ticket -d ticket_booking >/dev/null 2>&1; then
    break
  fi
  sleep 1
done
podman exec "$CONTAINER" pg_isready -U ticket -d ticket_booking >/dev/null

for db in ticket_test ticket_test_api ticket_test_service ticket_test_seed ticket_test_db; do
  if ! podman exec "$CONTAINER" psql -U ticket -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='${db}'" | grep -q 1; then
    podman exec "$CONTAINER" createdb -U ticket "$db"
  fi
done

echo "Postgres ready at localhost:${PORT} (user=ticket, password=ticket_secret)"
echo "Databases: ticket_booking, ticket_test, ticket_test_api, ticket_test_service, ticket_test_seed, ticket_test_db"
