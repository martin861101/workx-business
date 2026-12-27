# Installing and operating Workx

[Workx Business](../README.md) · [Architecture](ARCHITECTURE.md) · [Integrations](INTEGRATIONS.md)

## Prepare a fresh installation

Use Bash on a host with Git, OpenSSL, curl and Docker Compose v2 with support for `--wait`. Run commands from the checkout root. If you already copied the two environment templates in the README, skip the copy commands.

```bash
umask 077
cp -n .env.example .env
cp -n colab/.env.example colab/.env
mkdir -p secrets
( set -C; openssl rand -hex 32 > secrets/master_key )
```

The last command refuses to overwrite an existing key. For a restore, supply the original key instead. Both applications read it from the same Docker secret. Store a separate protected copy with your recovery material.

Generate a different value with `openssl rand -hex 32` for each password and signing secret below. Edit the private files locally. Keep them out of commits and issue reports.

| File | Variables | Configuration |
| --- | --- | --- |
| `.env` | `POSTGRES_PASSWORD`, `DATABASE_URL` | Replace the sample password in both places. The default connection uses user and database `cashtrack` on `db:5432`. |
| `.env` | `JWT_SECRET`, `CRON_JOB_AUTH_TOKEN`, `COLAB_DB_PASSWORD`, `COLAB_SESSION_SECRET` | Use four independent values. The Colab database password goes into a URL, so hexadecimal works well. |
| `.env` | `APP_URL`, `COLAB_PUBLIC_URL` | For local access use `http://localhost:8086` and `http://localhost:3080`. Use the actual HTTPS origins for a public deployment. |
| `.env` | `COLAB_COMPANY_ID` | Use `1` only for a fresh database whose first company will receive ID 1. Verify the ID before linking Colab. For existing data use the confirmed owning company. |
| `.env` | `APP_NAME`, `MAIL_FROM_NAME`, `MAIL_FROM_ADDRESS` | Choose the display name and a sender address you control. Some internal names retain the Cash-Track prefix. |
| `colab/.env` | `OWNER_PASSWORD`, `EDITOR_PASSWORD` | Set both bootstrap passwords to separate values of at least 12 characters. Store them for the Colab accounts `owner` and `editor`. |

## Start the services

Compose expects an external network. With the default `NPM_NETWORK`, create it once if missing. If you set another name, use that name in both commands.

```bash
docker network inspect nginx-proxy-manager >/dev/null 2>&1 || docker network create nginx-proxy-manager
docker compose config --quiet
docker compose up -d --build --wait
docker compose ps
curl -fsS http://127.0.0.1:8086/api/ping
curl -fsS http://127.0.0.1:3080/api/v1/health
```

The default host bindings are loopback only. For remote access, route the Workx hostname to the web service on port 80 and the Colab hostname to Colab on port 3080 through a reverse proxy on the external network. Terminate HTTPS there. Keep PostgreSQL private.

## Create the first company and administrator

Run once on a newly initialised Workx database. The following Bash example uses the database container's configured user and database, prompts for the password without echoing it and creates the user, company and membership in a single SQL statement. Use a unique lowercase slug such as `demo-studio`.

```bash
(
  set -eu
  read -rp "Administrator name: " admin_name
  read -rp "Administrator email: " admin_email
  read -rp "Company name: " company_name
  read -rp "Company slug: " company_slug
  read -rsp "Administrator password: " password
  echo
  : "${password:?A password is required}"
  hash=$(printf '%s' "$password" | docker compose exec -T api node -e \
    "console.log(require('bcryptjs').hashSync(require('fs').readFileSync(0,'utf8'), 10))")
  unset password
  docker compose exec -T db sh -c 'exec psql -X -U "$POSTGRES_USER" -d "$POSTGRES_DB" "$@"' sh \
    -v ON_ERROR_STOP=1 -v admin_name="$admin_name" -v admin_email="$admin_email" \
    -v admin_hash="$hash" -v comp_name="$company_name" -v comp_slug="$company_slug" \
    -v comp_hash="$(openssl rand -hex 12)" <<'SQL'
WITH new_user AS (
  INSERT INTO users (name, email, password, role, created_at, updated_at)
  VALUES (:'admin_name', :'admin_email', :'admin_hash', 'super admin', NOW(), NOW())
  RETURNING id
), new_company AS (
  INSERT INTO companies (name, slug, unique_hash, owner_id, created_at, updated_at)
  SELECT :'comp_name', :'comp_slug', :'comp_hash', id, NOW(), NOW() FROM new_user
  RETURNING id, owner_id
)
INSERT INTO user_company (user_id, company_id, created_at, updated_at)
SELECT owner_id, id, NOW(), NOW() FROM new_company
RETURNING company_id;
SQL
)
```

Compare the returned ID with `COLAB_COMPANY_ID`. If you correct the mapping, run `docker compose up -d --wait colab` before adding project data. Sign in at [the local login page](http://localhost:8086/login), verify the company under **Settings → Company Info**, then [connect Colab](INTEGRATIONS.md#colab).

## Maintenance and recovery

- **Startup failure** — Run `docker compose logs --tail=80 api colab`. Check the external network, both environment files and the mounted key. If a database already has a volume, changing the initial password variable alone will leave its stored login unchanged.
- **Backup** — Take consistent backups of both PostgreSQL databases and the directories `storage/`, `colab/clients/`, `colab/uploads/` and `colab/project-files/`. Preserve private configuration, the master key and Colab session secret separately. Include external object storage if configured.
- **Restore** — Restore both databases and matching files to an isolated deployment with the original key and company mapping. Verify login, an encrypted integration and a file download before switching traffic.
- **Upgrade** — Back up first. Keep the Compose project name stable so Docker reuses the database volumes. Review changes to both environment templates, then repeat the startup and health checks. Use `docker compose stop` to pause services while retaining data.
