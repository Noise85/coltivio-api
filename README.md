# coltivio-api

Backend API for [Coltivio](https://github.com/agricoltivio) — an open-source farm management platform.

Built with Express, Drizzle ORM, Zod validation, and Supabase (GoTrue auth + Postgres with RLS).

## License

Licensed under [AGPL-3.0](https://www.gnu.org/licenses/agpl-3.0.html) with the [Commons Clause](https://commonsclause.com/) — you may use, modify, and distribute freely, but **not sell** the software or services based on it. See [LICENSE](LICENSE) for details.

## Prerequisites

- Node.js 20+
- Yarn
- Docker with Docker Compose v2
- [Supabase CLI](https://supabase.com/docs/guides/local-development) only if you choose the full Supabase CLI workflow below
- GDAL (`brew install gdal` on macOS) — only for importing shapefiles

## Getting started

```bash
git clone https://github.com/agricoltivio/coltivio-api.git
cd coltivio-api
yarn install
```

## Local development with Docker Compose

This one-shot Compose setup runs the backend against the repository's local Supabase Postgres image and GoTrue Auth. It does not require the Supabase CLI. It starts Postgres, GoTrue, an `/auth/v1` compatibility proxy, applies project database setup and Drizzle migrations, creates the seed login and sample farm, then starts the API. Swagger is served by the API.

The Compose stack builds the API/bootstrap image and installs dependencies inside it, so host Node/Yarn are not needed for this Docker-only workflow. Node.js 20+ and Yarn are prerequisites if you also want to run the API or database commands directly on the host. Docker Compose v2 is required.

### Start the stack

From the repository root:

```bash
docker compose -f docker-compose.local.yml up --build
```

Keep this terminal open to see container logs. To start detached instead:

```bash
docker compose -f docker-compose.local.yml up --build -d
docker compose -f docker-compose.local.yml logs -f api
```

On first startup, Compose waits for Postgres and GoTrue health checks, then its one-shot `bootstrap` container:

1. Creates the app/RLS roles, PostGIS extensions, federal plots table, farm ID function, and auth triggers using `scripts/setup-test-db.sql`.
2. Applies checked-in Drizzle migrations.
3. Grants authenticated access to migrated tables and installs the profile trigger.
4. Generates local Supabase `anon` and `service_role` JWT API keys using the configured local JWT secret.
5. Creates the confirmed `farmA@test.ch` GoTrue user if it does not exist and loads the sample farm/domain seed if absent.
6. Enables the API container after bootstrap succeeds.

The Postgres and generated API-key configuration live in named Docker volumes. Normal `down`/`up` preserves the database. Bootstrap is designed to keep an existing seeded user and farm data rather than recreate them.

### Services and default URLs

| Service | Address / connection |
| --- | --- |
| API | <http://localhost:8000> |
| Swagger UI | <http://localhost:8000/docs> |
| GoTrue through Supabase-compatible Auth proxy | <http://localhost:54321/auth/v1> |
| Direct GoTrue service (root routes, for debugging) | <http://localhost:9999> |
| Postgres | `postgresql://postgres:postgres@localhost:54322/postgres` |

Default ports can be overridden with Compose interpolation variables: `LOCAL_API_PORT`, `LOCAL_AUTH_PORT`, `LOCAL_GOTRUE_PORT`, and `LOCAL_DB_PORT`. For example, set them in the root `.env` file or in the shell before running Compose. The API-to-service URLs inside the Compose network remain unchanged.

```dotenv
LOCAL_API_PORT=8000
LOCAL_AUTH_PORT=54321
LOCAL_GOTRUE_PORT=9999
LOCAL_DB_PORT=54322
```

Change a value if that host port is already in use. These are Docker Compose variables, not API secrets.

### Local configuration and environment variables

The Compose file supplies the local database URLs, Auth URLs, JWT signing secret, and API port directly to containers. You do not need to copy `.env.example` for this Compose-only path. `.env.example` is for the regular host/Supabase CLI setup and contains integration settings such as Brevo, SMTP, Sentry, and Stripe; those external integrations are not needed to boot the local Compose stack.

The local JWT secret in `docker-compose.local.yml` is a public development-only fixed value. It is intentionally not safe for production or shared environments. If you change `GOTRUE_JWT_SECRET`, use the same value for `JWT_SECRET` in the `bootstrap` service, remove the generated local config volume, and recreate the stack so GoTrue and both generated keys agree. Do not reuse the development secret in any hosted environment.

The Compose stack contains Postgres and GoTrue/Auth, not Supabase Studio or Storage. Routes that use Supabase Storage (for example signed image uploads) need the full Supabase CLI stack described below.

### Login, API keys, JWTs, and Swagger

There are two different token types involved; do not confuse them:

- **Supabase API key (`apikey` header):** For this local GoTrue configuration, the bootstrap container generates an `anon` role JWT. It is printed in the `bootstrap` logs. This key identifies the local Supabase project/API role; it is not a user login token.
- **User access token (`Authorization: Bearer ...`):** GoTrue issues this JWT after successful password login. It identifies the authenticated user and is what protected Coltivio API endpoints require.
- **Service-role API key:** Bootstrap also generates a JWT with the `service_role` claim and stores it in the named `local-api-config` volume. The API reads it internally for Supabase admin/storage operations. Do not use it as a user bearer token, paste it into Swagger, or expose it to client-side code.

The local development account is:

| Email | Password | Seed farm |
| --- | --- | --- |
| `farmA@test.ch` | `123456` | Miadi |

To obtain the local anon API key, inspect bootstrap logs:

```bash
docker compose -f docker-compose.local.yml logs bootstrap
```

Copy the value after `Local Supabase anon key (for password login):`. Bootstrap-generated local keys are deterministic for the configured JWT secret and contain the `anon` or `service_role` claim respectively. They are signed using HS256 and the `GOTRUE_JWT_SECRET`; signing a new JWT with a different secret does not create a key GoTrue or the API will accept. Do not use a production Supabase project's anon/service-role keys with this local stack.

Request a user access token through the local `/auth/v1` proxy. Replace `<LOCAL_ANON_KEY>` with the anon JWT from the logs:

```bash
curl -X POST 'http://localhost:54321/auth/v1/token?grant_type=password' \
  -H 'apikey: <LOCAL_ANON_KEY>' \
  -H 'Content-Type: application/json' \
  -d '{"email":"farmA@test.ch","password":"123456"}'
```

The response JSON contains `access_token`, `refresh_token`, and user/session data. Use the `access_token` as the user credential. It expires according to the local GoTrue setting (`GOTRUE_JWT_EXP`, currently one hour); obtain a new one by repeating password login or use the returned refresh token with GoTrue's refresh endpoint.

Test the API directly with the access token:

```bash
curl 'http://localhost:8000/v1/farms' \
  -H 'Authorization: Bearer <ACCESS_TOKEN>'
```

Open <http://localhost:8000/docs> to explore the OpenAPI docs. If Swagger UI presents an **Authorize** control, enter the access token there (usually without the `Bearer ` prefix; Swagger adds the scheme). If there is no authorization control in the rendered spec, use the curl example or another API client and set `Authorization: Bearer <ACCESS_TOKEN>` manually. The API key belongs in the `apikey` header when calling Supabase Auth; the Coltivio API's authenticated routes need the user access token in the `Authorization` header.

#### Generating keys safely

For this Compose stack, let the bootstrap container generate keys; it uses the same secret as GoTrue, sets valid JWT claims, and writes the service-role key into the private Docker volume. To rotate/reset these development keys:

1. Stop the local stack and remove its named volumes (this also deletes all local DB and seed data):

   ```bash
   docker compose -f docker-compose.local.yml down -v
   ```
2. If you changed the local JWT secret, keep the same value for GoTrue's `GOTRUE_JWT_SECRET` and bootstrap's `JWT_SECRET` in `docker-compose.local.yml`.
3. Start again with `docker compose -f docker-compose.local.yml up --build`.

For a real Supabase project, retrieve the project's publishable/anon and secret/service-role keys from its Supabase dashboard or CLI output. Never mint an unrelated JWT and call it a Supabase key: the receiving Supabase Auth/PostgREST services must be configured with the matching signing secret and expected role claims. Treat secret/service-role keys as server-only credentials. The local Compose JWT secret and generated long-lived service-role key are exclusively for isolated development.

### Stop, restart, and reset

Stop the containers but keep local Postgres and generated configuration volumes:

```bash
docker compose -f docker-compose.local.yml down
```

Restart without rebuilding:

```bash
docker compose -f docker-compose.local.yml up -d
docker compose -f docker-compose.local.yml logs -f api
```

To reset all local database and generated key configuration data (**destructive**):

```bash
docker compose -f docker-compose.local.yml down -v
docker compose -f docker-compose.local.yml up --build
```

### Optional federal plots dataset

The seed includes sample farm plots. To import the full federal dataset, use GDAL/`ogr2ogr` and connect to the mapped local Postgres port:

```bash
PGPASSWORD='postgres' ogr2ogr -f "PostgreSQL" \
  PG:"dbname=postgres user=postgres host=127.0.0.1 port=54322" \
  farm_plots.shp \
  -nln 'federal_farm_plots' -nlt PROMOTE_TO_MULTI \
  -lco GEOMETRY_NAME=geometry -lco FID=id \
  -progress -overwrite
```

If `LOCAL_DB_PORT` is overridden, use that port instead of `54322`.

## Local development with Supabase CLI

Use this path when you need the full local Supabase services, including Studio and Storage.

```bash
supabase start
cp .env.example .env
```

Fill in the local database URLs and keys from `supabase status`, then reset and seed:

```bash
yarn db:reset
```

This runs `supabase db reset` → `setup-test-db.sql` (roles, functions, triggers) → Drizzle migrations → auth user creation → seed data. A test account is created: `farmA@test.ch` / `123456` (farm: Miadi).

When switching to a branch with a different schema, reset the local Supabase database again:

```bash
git checkout <branch>
yarn db:reset
```

Start the API on the host:

```bash
yarn start
```

API docs are at <http://localhost:8000/docs>.

## Stripe (local webhooks)

Membership billing uses Stripe. To receive webhook events locally you need the [Stripe CLI](https://stripe.com/docs/stripe-cli) forwarding events to your running server.

1. Install the CLI: `brew install stripe/stripe-cli/stripe`
2. Make sure `STRIPE_SECRET_KEY` in `.env` is a **test-mode** key (`sk_test_...`), and `STRIPE_MEMBERSHIP_PRICE_ID_YEARLY`/`STRIPE_MEMBERSHIP_PRICE_ID_MANUAL` point to test-mode prices.
3. Start the server (`yarn start`), then in a separate terminal:

   ```bash
   stripe listen --forward-to localhost:8000/v1/webhooks/stripe
   ```

4. Copy the `whsec_...` secret it prints into `STRIPE_WEBHOOK_SECRET` in `.env` and restart the server. This secret changes every time you restart `stripe listen`.
5. Trigger test events, e.g.:

   ```bash
   stripe trigger checkout.session.completed
   ```

   Events are routed through `POST /v1/webhooks/stripe` to `membership.handleWebhookEvent()`.

## Testing

Tests use Docker testcontainers (Postgres + GoTrue) — no local Supabase required.

```bash
yarn test                                     # all tests
npx jest -i src/test/security.integration.test.ts  # security suite only
```

## CI

Every push and pull request runs the full test suite on GitHub Actions (Ubuntu + Docker). The workflow also enforces typechecking (`tsc --noEmit`), formatting (`prettier --check`), and linting.

To run the same checks locally:

```bash
npx tsc --noEmit          # typecheck
npx prettier --check "src/**/*.ts"  # formatting
yarn lint                 # lint (--fix applies fixes)
yarn format               # auto-format all source files
yarn test                 # all tests
```

## Permissions

See [docs/permissions.md](docs/permissions.md) for the full permission model — which features require membership, what's implicitly covered by each permission, and the testphase override.

## Project structure

```
src/
  api/            # session API factory (binds services to RLS DB)
  db/             # Drizzle schema, migrations, RLS-aware DB connection
  middlewares/    # auth, user middleware
  farm/           # farm CRUD endpoints + service
  plots/          # plot endpoints + service
  crops/           # crop endpoints + service
  animals/         # animal endpoints + service
  ...             # other domain modules follow the same pattern
  test/            # test helpers, global setup/teardown
scripts/            # DB setup scripts
drizzle/            # migration files
```
