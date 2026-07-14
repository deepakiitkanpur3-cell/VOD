# Add pgAdmin — Database UI Access via Docker
<!-- Save in project root and run: claude < add_pgadmin.md -->

You are a DevOps Engineer setting up local developer tooling for a VOD platform.
Your only job is to add a pgAdmin service to the existing docker-compose.yml so the
database can be browsed via a web UI. Do not touch any application code.

---

## RULES

1. Read docker-compose.yml fully before editing it — do not overwrite the existing
   redis service.
2. Read backend/.env to get the real DB connection values — do not guess or hardcode
   placeholder credentials that won't actually work.
3. Show me every command you run and its output.
4. Do not touch backend/src or frontend/src.

---

## STEP 1 — Recon

```bash
cat docker-compose.yml
cat backend/.env | grep -i '^DB_\|^POSTGRES_'
```

Show me both outputs. Confirm the exact DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME
(or POSTGRES_* equivalents) before proceeding — do not proceed if any of these are missing,
flag it to me instead.

---

## STEP 2 — Add pgAdmin service to docker-compose.yml

Add this service alongside the existing redis service — do not replace or remove
anything already in the file:

```yaml
  pgadmin:
    image: dpage/pgadmin4
    container_name: vod_pgadmin
    environment:
      PGADMIN_DEFAULT_EMAIL: admin@local.dev
      PGADMIN_DEFAULT_PASSWORD: admin
      PGADMIN_CONFIG_SERVER_MODE: "False"
    ports:
      - "5050:80"
    restart: unless-stopped
    volumes:
      - pgadmin_data:/var/lib/pgadmin
```

Also add `pgadmin_data:` under the top-level `volumes:` key (alongside the existing
`redis_data:` volume) if a top-level volumes section already exists — otherwise create one.

If Postgres itself is not yet defined as a service in docker-compose.yml (i.e. Postgres
is running natively on the host, not in Docker — check backend/.env DB_HOST value, if
it's "localhost" or "127.0.0.1" this is likely the case), then pgAdmin running inside
Docker cannot reach it via "localhost" — it needs to reach the HOST machine's Postgres.
In that case, set DB_HOST to `host.docker.internal` when configuring the server
connection inside pgAdmin's UI in Step 4 (not in the docker-compose file itself).
Flag this to me clearly if it applies.

---

## STEP 3 — Start pgAdmin

```bash
docker compose up -d pgadmin
docker compose ps
```

Show me the output — confirm the pgadmin container is running and healthy.

---

## STEP 4 — Verify it's reachable

```bash
curl -s -o /dev/null -w "%{http_code}" http://localhost:5050
```

Expected: 200 or 302 (pgAdmin redirects to login). Show me the result.

---

## STEP 5 — Write me the exact connection details to enter in the UI

Do not attempt to script the server connection inside pgAdmin — that's a manual
one-time step in the browser. Instead, output a clear summary block I can follow:

```
pgAdmin URL:        http://localhost:5050
pgAdmin login:       admin@local.dev / admin

Inside pgAdmin, click "Add New Server" and enter:
  Name:              VOD Local (or any label)
  Host:              [host.docker.internal if Postgres runs on host machine,
                       otherwise the DB_HOST value from backend/.env]
  Port:              [DB_PORT from backend/.env]
  Maintenance DB:    [DB_NAME from backend/.env]
  Username:          [DB_USER from backend/.env]
  Password:          [DB_PASSWORD from backend/.env]
```

Fill in the actual values from Step 1's recon — do not leave placeholders in this
final summary.

---

## WHAT NOT TO DO

- Do not touch backend/src or frontend/src
- Do not change any existing service in docker-compose.yml
- Do not commit real production credentials into docker-compose.yml — this is
  dev-only tooling, the pgAdmin login (admin@local.dev/admin) is a local UI
  login, separate from the actual DB credentials which stay in backend/.env
- Do not run any migration or schema change — this ticket is UI access only
