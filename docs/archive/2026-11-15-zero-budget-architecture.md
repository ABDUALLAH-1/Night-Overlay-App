# Zero-Budget Production Stack Optimization Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement zero-cost, self-hostable infrastructure components (dual-mode Redis/in-memory cache, automated MongoDB indexing, and a complete Docker Compose stack for 100% free self-hosted LiveKit + Redis + Backend) to upgrade the NightOS Overlay ecosystem without any recurring cloud budget.

**Architecture:** Build a resilient dual-layer cache service (`cacheService.js`) with Redis and zero-config in-memory fallback, integrate it into `erlcService`, automate database indexing in `db.js` for MongoDB free tier efficiency, and provide a single-command `docker-compose.yml` + `livekit.yaml` enabling 100% free local or self-hosted deployment.

**Tech Stack:** Node.js (Express), ioredis, MongoDB, Docker, Docker Compose, LiveKit Server (Open Source).

## Global Constraints
- **Zero Financial Cost:** Must work 100% free without requiring paid subscriptions, cloud billing, or external paid APIs.
- **Graceful Fallback:** If Redis or Docker is not installed on the host machine, the system must fallback to in-memory caching without throwing unhandled exceptions.
- **Backward Compatibility:** Existing API endpoints, frontend routes, and unit tests must continue to pass seamlessly.
- **Safe Secrets:** No secrets, credentials, or keys logged or committed.

## Review Focus
- **Redis Connection Outage:** If Redis disconnects mid-session or is unreachable at startup, `cacheService` must immediately fallback to in-memory storage without dropping requests or crashing the server.
- **Cache Invalidation & TTL:** SWR caching for ER:LC API data must respect TTL so player coordinates and logs remain fresh (< 4-5s).
- **Docker Port Clashes:** LiveKit and Backend ports in `docker-compose.yml` must match project conventions (7880 for LiveKit, 20025 for Backend, 6379 for Redis).
- **Index Duplication:** MongoDB `ensureIndexes` calls must be idempotent and catch background creation errors gracefully.

---

### Task 1: Dual-Layer Cache Service (`cacheService.js`)

**Files:**
- Create: `backend-standalone/src/services/cacheService.js`
- Create: `backend-standalone/test/cache.test.js`
- Modify: `backend-standalone/src/config.js`
- Modify: `backend-standalone/package.json`

- [x] **Step 1:** Add `ioredis` to `backend-standalone/package.json` dependencies.
- [x] **Step 2:** Write `backend-standalone/test/cache.test.js` testing get, set, delete, and TTL fallback logic.
- [x] **Step 3:** Implement `cacheService.js` supporting Redis connection with automatic in-memory fallback when disconnected or unconfigured.
- [x] **Step 4:** Update `backend-standalone/src/config.js` to parse optional `REDIS_URL` or `REDIS_HOST`/`REDIS_PORT` and sanitize them.
- [x] **Step 5:** Run tests via `npm test` and verify cache tests pass.

---

### Task 2: Integrate Cache Service into ER:LC Data Ingestion

**Files:**
- Modify: `backend-standalone/src/services/erlcService.js`
- Test: `backend-standalone/test/erlcEngines.test.js`

- [x] **Step 1:** Update `erlcService.js` to utilize `cacheService` for SWR caching instead of raw variable `liveServerCache`.
- [x] **Step 2:** Ensure cache keys are namespaced (e.g., `erlc:server:live`) with appropriate TTL (4s stale, 30s hard expire).
- [x] **Step 3:** Run backend tests to verify no regressions in ER:LC server data fetching.

---

### Task 3: Comprehensive Database Indexing (`db.js`)

**Files:**
- Modify: `backend-standalone/src/db.js`

- [x] **Step 1:** Audit all active collections and add missing indexes for `mdt_warrants`, `mdt_bolos`, `avatar_baselines`, and `erlc_events` in `ensureIndexes()`.
- [x] **Step 2:** Ensure indexes run with `{ background: true }` so MongoDB Atlas free-tier M0 clusters never lock up.
- [x] **Step 3:** Verify database connection logic handles index creation safely on startup.

---

### Task 4: Self-Hosted Docker Compose & LiveKit Configuration

**Files:**
- Create: `docker-compose.yml`
- Create: `livekit.yaml`
- Create: `backend-standalone/Dockerfile`
- Modify: `backend-standalone/.env.example`

- [x] **Step 1:** Create `livekit.yaml` configuring LiveKit Server open-source with development API keys, WebRTC ports, and RTC turn settings.
- [x] **Step 2:** Create `backend-standalone/Dockerfile` packaging the Express backend with node:20-alpine.
- [x] **Step 3:** Create root `docker-compose.yml` defining `livekit`, `redis`, and `backend` services on a shared internal network.
- [x] **Step 4:** Update `.env.example` with self-hosted instructions (how to point to `localhost:7880` or VPS).

---

### Task 5: End-to-End Verification & Health Check

**Files:**
- Modify: `backend-standalone/src/routes/health.js`
- Test: Full backend test suite

- [x] **Step 1:** Update `health.js` to report cache status (`redis` vs `in-memory`) and database connectivity.
- [x] **Step 2:** Run the entire test suite `npm test` inside `backend-standalone`.
- [x] **Step 3:** Confirm zero budget requirements: the entire system runs locally or in cloud without any paid license or paid tier.
