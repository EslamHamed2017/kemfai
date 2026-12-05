# Consolidated local staging deployment

- Base remote `main`: `f1ce348782af57a6731d0b0f3299a6dd10807d4d`.
- Compose project identity: `docker`.
- Existing PostgreSQL, Odoo, MinIO, and Redis volume identities are preserved.
- PostgreSQL healthcheck includes host and database.
- Runtime secrets are supplied only by an external mode-0600 env file; no secrets belong in this repository.
- Never run `docker compose down -v` or `--renew-anon-volumes`.
