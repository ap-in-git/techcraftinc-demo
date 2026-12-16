# Backend image: builds the API, hold-reaper and seeder binaries, then runs
# them on a minimal Alpine base. Used by ../run.sh (no compose required).
FROM docker.io/library/golang:1.25-alpine AS build

WORKDIR /src
ENV CGO_ENABLED=0 GOFLAGS=-mod=readonly

# Dependency layer — cached until go.mod/go.sum change.
COPY go.mod go.sum ./
RUN go mod download

COPY . .
RUN go build -trimpath -ldflags="-s -w" -o /out/server ./cmd/server && \
    go build -trimpath -ldflags="-s -w" -o /out/reaper ./cmd/reaper && \
    go build -trimpath -ldflags="-s -w" -o /out/seed  ./cmd/seed

FROM docker.io/library/alpine:3.21

RUN apk add --no-cache ca-certificates tzdata && adduser -D -u 10001 app

WORKDIR /app
COPY --from=build /out/server /out/reaper /out/seed /app/
RUN chmod 0555 /app/server /app/reaper /app/seed && \
    mkdir -p /app/logs && chown app:app /app/logs

USER app
EXPOSE 8080

# /healthz pings the database, so this also proves the API is wired to Postgres.
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=6 \
  CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1

CMD ["/app/server"]
