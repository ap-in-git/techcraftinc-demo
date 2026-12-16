.PHONY: db-up seed run reaper build test test-race coverage stress reset-dev

db-up:
	./scripts/db-up.sh

seed:
	go run ./cmd/seed

run:
	go run ./cmd/server

reaper:
	go run ./cmd/reaper

build:
	go build -o bin/server ./cmd/server
	go build -o bin/reaper ./cmd/reaper

test:
	go test ./... -count=1

test-race:
	go test -race ./... -count=1

coverage:
	./scripts/coverage.sh

stress:
	./scripts/stress.sh

reset-dev:
	go run ./cmd/seed -reset
