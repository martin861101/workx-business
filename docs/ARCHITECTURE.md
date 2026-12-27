# Architecture and API

[Workx Business](../README.md) · [Deployment](DEPLOYMENT.md) · [Integrations](INTEGRATIONS.md)

## Services

```mermaid
flowchart LR
    Browser --> Web["Nginx + React"]
    Web --> API["Workx API"]
    API --> DB[(Workx PostgreSQL)]
    API --> Colab["Colab API + UI"]
    Browser --> Colab
    Colab --> Projects[(Colab PostgreSQL)]
```

| Compose service | Role | Implementation |
| --- | --- | --- |
| `web` | Serves the single-page app, forwards API calls and routes document links | [React routes](../frontend/src/App.tsx), [Nginx configuration](../nginx/default.conf) |
| `api` | Express 5 on Node 22 handles billing, company permissions, document generation and background jobs | [API entry point](../backend/src/index.ts), [route handlers](../backend/src/routes) |
| `db` | PostgreSQL 16 stores Workx business records and company settings | [Schema](../backend/src/db/schema.sql), [migrations](../backend/src/db/migrations) |
| `colab` | Node 24 serves the project UI and workspace API. Workx connects internally at `http://colab:3080/api/v1` | [Server](../colab/server/index.mjs), [UI](../colab/src) |
| `colab-db` | PostgreSQL 16 stores workspace data independently of billing records | [Colab initialisation](../colab/server/migrate.mjs) |

The browser loads Workx from the web origin. [Nginx](../nginx/default.conf) forwards `/api` and document requests to the API. Client portal routes include the company slug. Colab has a separate public origin for browser access. The [Compose file](../docker-compose.yml) defines the internal networks, file mounts and health checks.

## Inspect the API

With the default local stack running, open [Swagger UI](http://localhost:8086/api/docs/) or download the [OpenAPI JSON](http://localhost:8086/api/openapi.json). Both come from the [OpenAPI router](../backend/src/routes/openapi.ts).

```bash
curl -fsS http://localhost:8086/api/ping
curl -fsS http://localhost:8086/api/v1/app/version
curl -fsS http://localhost:8086/api/openapi.json -o /tmp/workx-openapi.json
```

For authenticated calls, check the operation's security requirements and company context in Swagger UI. The [staff login handler](../backend/src/routes/auth.ts) and the [client portal](../frontend/src/App.tsx) use separate sign-in flows. To exercise the portal, open `/<company-slug>/customer/login` with a customer account that has portal access.

## Build individual packages

Use Node 22 for the frontend and backend and Node 24 for Colab, matching their Dockerfiles. From the repository root, run the relevant command in a clean checkout with development dependencies enabled.

```bash
(cd frontend && npm install && npm run build)
(cd backend && npm install && npm run build)
(cd colab && npm ci && npm run build)
```

The frontend build runs TypeScript and Vite. The backend compiles TypeScript and copies its SQL files. Colab builds the browser bundle with Vite. For an end-to-end check, start the [Compose stack](DEPLOYMENT.md#start-the-services) and verify both health endpoints.
