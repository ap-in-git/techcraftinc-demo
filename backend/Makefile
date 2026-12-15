.PHONY: db-up seed run build test test-race coverage reset-dev

db-up:
	./scripts/db-up.sh

seed:
	go run ./cmd/seed

run:
	go run ./cmd/server

build:
	go build -o bin/server ./cmd/server

test:
	go test ./... -count=1

test-race:
	go test -race ./... -count=1

coverage:
	./scripts/coverage.sh

reset-dev:
	go run ./cmd/seed -reset
