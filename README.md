# Techcraft — Concert Ticket Booking

A concert ticket booking demo. React + Three.js frontend, Go + Gin + PostgreSQL backend, orchestrated with Docker/Podman Compose.

## Run the stack

```bash
podman compose up -d --build   # first run — builds images and starts everything
podman compose up -d           # subsequent runs
podman compose down            # stop (data kept)
podman compose down -v         # stop and wipe the database
```

`docker compose` works in place of `podman compose`.

| Service | URL |
|---|---|
| Web UI | http://localhost:5173 |
| API | http://localhost:8080/api |

## Override ports

Copy `.env.example` to `.env` and edit as needed:

```bash
cp .env.example .env
```

## Useful one-liners

```bash
# Follow logs for a service
podman compose logs -f web

# Re-run the database seeder
podman compose run --rm seed

# Open a psql shell
podman compose exec db psql -U ticket -d ticket_booking
```

## Docs

| File | Contents |
|---|---|
| `backend/API.md` | REST endpoints, request/response shapes |
| `backend/README.md` | Backend architecture, stack, local dev setup |
| `backend/LOGGING.md` | Structured logging configuration |
| `frontend/README.md` | Frontend architecture and local dev setup |
| `compose.yaml` | All service definitions, ports, volumes, health checks |
