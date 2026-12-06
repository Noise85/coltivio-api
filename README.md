## Local development with Docker Compose

The API can run against the local Postgres + GoTrue stack without installing the Supabase CLI. Requirements: Docker Compose v2, Node.js 20+ and Yarn for normal host-side development (the Compose stack builds the API image and installs Yarn dependencies itself).

From the repository root, start the complete backend stack:

```bash
docker compose -f docker-compose.local.yml up --build
```

On the first run Compose builds the API image, starts Supabase Postgres and GoTrue, applies the project database setup and Drizzle migrations, creates the local login, loads sample data, then starts the API. Subsequent runs reuse the named volumes and keep existing local database data. Startup is idempotent for the seeded user and sample farm.

Services and default URLs:

| Service | URL |
| --- | --- |
| API | http://localhost:8000 |
| Swagger UI | http://localhost:8000/docs |
| Supabase Auth proxy (`/auth/v1`) | http://localhost:54321 |
| Direct GoTrue endpoint | http://localhost:9999 |
| PostgreSQL | `postgresql://postgres:postgres@localhost:54322/postgres` |

You may override the host ports by setting `LOCAL_API_PORT`, `LOCAL_AUTH_PORT`, `LOCAL_GOTRUE_PORT`, or `LOCAL_DB_PORT` before running Compose. The API container uses internal service names and ports, so its connections are independent of these host mappings.

### Login and Swagger

The startup container prints a local anon JWT for password login. Get it from the startup logs:

```bash
docker compose -f docker-compose.local.yml logs bootstrap
```

Use the printed value as `<LOCAL_ANON_KEY>` to sign in:

```bash
curl -X POST 'http://localhost:54321/auth/v1/token?grant_type=password' \
  -H 'apikey: <LOCAL_ANON_KEY>' \
  -H 'Content-Type: application/json' \
  -d '{"email":"farmA@test.ch","password":"123456"}'
```

Copy `access_token` from the response. In Swagger, use its bearer authorization control if available; otherwise make an authenticated request directly:

```bash
curl 'http://localhost:8000/v1/farms' \
  -H 'Authorization: Bearer <ACCESS_TOKEN>'
```

The local credentials are `farmA@test.ch` / `123456`. They are for development only.

### Stop, restart and reset

Stop the containers but keep the database and seed data:

```bash
docker compose -f docker-compose.local.yml down
```

To delete all local database and generated config data and start over (destructive):

```bash
docker compose -f docker-compose.local.yml down -v
docker compose -f docker-compose.local.yml up --build
```

This Compose stack intentionally provides Postgres and GoTrue/Auth, not Supabase Studio or Storage. Features that upload images to Supabase Storage need the full Supabase CLI stack. The existing `docker-compose.test.yml` remains dedicated to integration tests and is unchanged.

## Existing Supabase CLI setup

The Supabase CLI workflow below is also supported for developers who need the full local Supabase services, including Studio and Storage.

