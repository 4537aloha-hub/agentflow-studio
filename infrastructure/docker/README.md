# Local infrastructure

Compose definition: `compose.yaml` (repository root is the working directory).

Copy `.env.example` to `.env`, replace the local-only placeholder passwords, then run `pnpm infra:config` and `pnpm infra:up`. Ports default to `127.0.0.1:5432` and `127.0.0.1:6379`; override `POSTGRES_PORT` or `REDIS_PORT` if needed.

PostgreSQL 18 persists to the project-scoped named volume and mounts `/var/lib/postgresql`; `PGDATA` is `/var/lib/postgresql/18/docker`. Redis enables AOF and `noeviction`, with a separate named volume at `/data`.

Use `pnpm infra:down` for a normal stop. It intentionally does not remove volumes. Never use `docker compose down -v` for routine cleanup. `pnpm infra:status` and `pnpm infra:logs` inspect the services.

Images are pinned to `pgvector/pgvector:0.8.7-pg18` and `redis:8.10.1-alpine`. The compose project is named `agentflow-studio-local`; no fixed `container_name` is used so Compose can namespace resources. Review `docker compose config` before changing the project name or volume declarations.
