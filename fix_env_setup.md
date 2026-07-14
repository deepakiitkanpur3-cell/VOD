# Environment Fix — Port + Redis Setup
<!-- Save in project root and run: claude < fix_env_setup.md -->

You are a Senior DevOps Engineer on this project.
Your only job right now is to fix two environment issues so the full smoke test
suite can run locally. Do not touch any application code.

---

## RULES

1. Read before you change. Show me the current content of every file before editing it.
2. After every change, verify it worked — do not assume.
3. Do not touch backend/src/ or frontend/src/ at all.
4. Do not change package.json scripts unless explicitly told to.
5. Show me every command you run and its full output.

---

## ISSUE 1 — Port mismatch in documentation and test configs

**Problem:** The server runs on port 4000 but the Phase 2 prompt assumed 3001.
Any hardcoded 3001 in test configs, .env files, or README must be corrected to 4000.

**What to do:**

1. Check what port is actually configured:
```bash
grep -rn '3001\|4000\|PORT' backend/.env backend/src/config.ts backend/src/app.ts 2>/dev/null
```

2. Check if any test file hardcodes a port:
```bash
grep -rn '3001\|4000\|localhost' backend/src/__tests__ --include="*.ts" 2>/dev/null
grep -rn '3001\|4000\|localhost' backend/src/routes --include="*.test.ts" 2>/dev/null
```

3. Check frontend .env for API base URL:
```bash
grep -rn '3001\|4000\|API_URL\|BACKEND' frontend/.env* 2>/dev/null
```

4. If any file hardcodes 3001 (not reading from env), fix it to read from
   process.env.PORT with 4000 as the default:
```ts
const PORT = parseInt(process.env.PORT ?? '4000', 10);
```

5. If frontend .env has a hardcoded port in NEXT_PUBLIC_API_URL, update it to 4000.

6. Run the backend test suite to confirm nothing broke:
```bash
cd backend && npm test -- --watchAll=false 2>&1
```

Show me the result.

---

## ISSUE 2 — Redis not installed locally

**Problem:** Redis is not installed on this machine. The auth service now depends
on Redis for refresh token storage. Without it:
- The server cannot start in a state where login works
- Smoke tests that require a real session cannot run
- Any manual curl testing of protected routes is impossible

We need Redis running locally. The cleanest approach for a dev machine is Docker.

**What to do:**

### Step 1 — Check what is already available
```bash
# Check if Docker is installed
docker --version 2>/dev/null || echo "Docker not found"

# Check if Redis is installed natively
redis-cli --version 2>/dev/null || echo "Redis CLI not found"

# Check if anything is already running on port 6379
lsof -i :6379 2>/dev/null || echo "Nothing on port 6379"

# Check if a docker-compose.yml already exists
ls -la docker-compose* 2>/dev/null || echo "No docker-compose file found"
```

Show me the output before doing anything else.

### Step 2 — Based on what you find, take one of these paths:

**Path A — Docker is available (preferred):**
Create a `docker-compose.yml` in the project root if one does not exist:
```yaml
version: '3.8'

services:
  redis:
    image: redis:7-alpine
    container_name: vod_redis
    ports:
      - "6379:6379"
    volumes:
      - redis_data:/data
    command: redis-server --appendonly yes
    restart: unless-stopped

volumes:
  redis_data:
```

If a docker-compose.yml already exists, add the redis service to it — do not
overwrite the whole file. Read it first.

Then start Redis:
```bash
docker compose up -d redis
```

Verify it is running:
```bash
docker compose ps
redis-cli ping
```

Expected output from redis-cli: `PONG`

**Path B — Docker is NOT available:**
Report this to me and suggest two alternatives:
1. Install Redis natively on Ubuntu: `sudo apt-get install redis-server`
2. Use a free Redis cloud instance (Upstash free tier) and update REDIS_URL in .env

Do not proceed past Step 1 if Docker is not available — wait for my decision.

### Step 3 — Update .env if needed

Check current REDIS_URL in backend/.env:
```bash
grep REDIS_URL backend/.env
```

If REDIS_URL is missing or wrong, set it:
```
REDIS_URL=redis://localhost:6379
```

Do not change any other .env values.

### Step 4 — Verify the backend starts cleanly with Redis running

```bash
cd backend && npm run dev &
sleep 3
curl -s http://localhost:4000/health | jq . 2>/dev/null || \
curl -s http://localhost:4000/ | jq . 2>/dev/null || \
echo "No health endpoint — check server logs above"
```

If the server fails to start, show me the full error output.

### Step 5 — Run a full smoke test once Redis is up

```bash
# Login
curl -s -c /tmp/vod_cookies.txt -X POST http://localhost:4000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@iitk.ac.in","password":"iitk@vod2026"}' | jq .

# List videos (authenticated)
curl -s -b /tmp/vod_cookies.txt http://localhost:4000/api/videos | jq .

# Create a video record
curl -s -b /tmp/vod_cookies.txt -X POST http://localhost:4000/api/videos \
  -H "Content-Type: application/json" \
  -d '{"title":"Test Lecture","course":"CS101","department":"CSE","language":"English"}' | jq .

# Try XSS — must be rejected
curl -s -b /tmp/vod_cookies.txt -X POST http://localhost:4000/api/videos \
  -H "Content-Type: application/json" \
  -d '{"title":"<script>alert(1)</script>","course":"CS101","department":"CSE","language":"English"}' | jq .

# Try invalid UUID — must return 400 not Postgres error
curl -s -b /tmp/vod_cookies.txt \
  http://localhost:4000/api/videos/not-a-uuid | jq .

# Logout
curl -s -b /tmp/vod_cookies.txt -c /tmp/vod_cookies.txt \
  -X POST http://localhost:4000/api/auth/logout | jq .
```

Show me the full output of every curl. Clean up:
```bash
kill %1 2>/dev/null
rm -f /tmp/vod_cookies.txt
```

---

## FINAL REPORT

```
ISSUE 1 — Port mismatch fixed:     DONE / NOT NEEDED (was already 4000 everywhere)
ISSUE 2 — Redis running locally:   DONE via Docker / DONE via native / BLOCKED

Redis ping:        PONG / FAILED
Server starts:     YES / NO
Smoke test login:  200 / FAILED
XSS rejected:      400 / FAILED
UUID rejected:     400 / FAILED

Tests still passing: XX/91
```
