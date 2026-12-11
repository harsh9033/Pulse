# Pulse

Pulse is a multi-tenant observability and telemetry analytics platform built for tracking live HTTP latency, application logs, and 5xx error rates across distributed services. It decouples high-throughput event ingestion from analytical queries by buffering incoming SDK batches through Redis Streams before writing to ClickHouse.

- `apps/api`: Fastify server handling `x-api-key` event ingestion (`POST /v1/ingest`), analytical ClickHouse read routes, and the combined production runner (`src/all.ts`).
- `apps/worker`: Background stream consumer reading batches from `telemetry:stream`, bulk-inserting rows into ClickHouse, and dispatching Discord webhook alerts.
- `apps/web`: Next.js App Router dashboard (`src/app/page.tsx`) polling live metrics, latency percentiles, grouped errors, and log streams every 3 seconds.
- `packages/sdk`: TypeScript client (`PulseClient`) with in-memory batching and a throttled synthetic traffic simulator (`src/simulate.ts`).

Live deployments:
- Dashboard (Vercel): `https://pulse01-nine.vercel.app`
- Ingestion and Query API (Render): `https://pulse-ezaw.onrender.com`

## What Pulse does

1. A monitored service (such as `vyntage` or `specdeck`) initializes `PulseClient` from `packages/sdk` with a `projectId`, `serviceName`, ingest `endpoint`, and `apiKey`.
2. As the service handles traffic, the SDK queues `metric`, `log`, and `error` events in memory and flushes batches asynchronously over HTTPS to `POST /v1/ingest` without blocking user-facing responses.
3. The Fastify ingestion endpoint validates the `x-api-key` header and payload shape, then appends the batch to an Upstash Redis Stream (`telemetry:stream`).
4. The background worker consumes pending stream entries in batches, formats timestamps and metadata, and executes bulk inserts into the `pulse.telemetry_events` ClickHouse table.
5. When incoming events contain 5xx errors or exceed failure thresholds, the worker dispatches an alert payload to `DISCORD_WEBHOOK_URL`.
6. The Next.js dashboard polls `/v1/metrics/timeseries`, `/v1/metrics/endpoints`, `/v1/logs`, and `/v1/errors/grouped` every 3 seconds, allowing engineers to switch `project_id`, filter log severity, and inspect P50/P95/P99 latency curves in real time.

## Technical flow

```text
+-----------------------------------+
|  Instrumented Services / SDK      |  (Vyntage, SpecDeck, simulate.ts)
|  In-memory Batch Queue            |
+-----------------+-----------------+
                  | HTTPS POST /v1/ingest (x-api-key)
                  v
+-----------------+-----------------+
|  Fastify Ingestion API (apps/api) |  Port 4000 (local) / $PORT (Render)
+-----------------+-----------------+
                  | XADD telemetry:stream
                  v
+-----------------+-----------------+
|  Upstash Redis Streams            |  TLS rediss:// decoupled buffer
+-----------------+-----------------+
                  | XREADGROUP (batch consumer)
                  v
+-----------------+-----------------+      +---------------------------+
|  Stream Worker (apps/worker)      |----->|  Discord Webhook Alerts   |
+-----------------+-----------------+      +---------------------------+
                  | Bulk INSERT
                  v
+-----------------+-----------------+
|  ClickHouse Cloud (OLAP)          |  pulse.telemetry_events (MergeTree)
+-----------------^-----------------+
                  | quantileTDigest & GROUP BY aggregations
+-----------------+-----------------+
|  Fastify Query API (apps/api)     |  /v1/metrics/*, /v1/logs, /v1/errors/*
+-----------------^-----------------+
                  | 3s polling (CORS-enabled REST)
+-----------------+-----------------+
|  Next.js Dashboard (apps/web)     |  Port 3000 (local) / Vercel
+-----------------------------------+
```

Telemetry events travel along two separate paths so ingestion latency stays independent of dashboard query load. On the write path, `POST /v1/ingest` acknowledges events as soon as they land in Redis Streams, while `apps/worker` drains the stream in batches into ClickHouse to prevent small-part merge fragmentation. On the read path, `apps/web` polls Fastify's analytical `GET` endpoints every 3 seconds, executing columnar aggregations directly against ClickHouse.

## Why it is built this way

- **Synchronous database writes on ingest:** Writing every telemetry event directly to an analytical database from the request handler couples application latency to database availability and causes ClickHouse `Too many parts` errors under bursty traffic.
- **Heavyweight enterprise APM suites:** Full-featured observability vendors require complex agent daemons, rigid pricing tiers, and multi-service infrastructure that are impractical to self-host on free-tier cloud runtimes.

Pulse sits between these extremes by placing a lightweight Redis Stream buffer in front of a single ClickHouse `MergeTree` table and packaging the API, stream consumer, and demo simulator into a unified process (`apps/api/src/all.ts`) deployable on free-tier Render and Vercel instances.

## Main features

### Decoupled Stream Ingestion
`POST /v1/ingest` authenticates callers via `x-api-key` and pushes validated event arrays onto `telemetry:stream`. Buffering in Redis absorbs traffic bursts and isolates instrumented applications from downstream OLAP latency.

### Columnar OLAP Storage & Percentile Queries
Telemetry is stored in `pulse.telemetry_events` using ClickHouse's `MergeTree` engine, partitioned monthly (`PARTITION BY toYYYYMM(timestamp)`) and ordered by `(project_id, event_type, timestamp)`. High-repetition columns (`event_type`, `level`, `service_name`) use `LowCardinality(String)` dictionary encoding to accelerate P50, P95, and P99 latency percentile calculations.

### Fault-Isolated TypeScript SDK
`PulseClient` in `packages/sdk` batches events in memory and flushes on a configurable interval with network timeout guards. For Next.js App Router services, telemetry flushes inside `after()` callbacks so API routes incur zero added response latency even if the ingestion server is unreachable.

### Real-Time Multi-Tenant Dashboard
`apps/web/src/app/page.tsx` provides a live operational view scoped by `project_id` with a 3-second polling loop (`Live (3s)`). It renders summary KPI cards (1-hour request volume, latest P95 latency, 5xx error rate, active endpoints), P50/P95/P99 time-series charts, per-endpoint breakdown tables, grouped 5xx exceptions, and a searchable log stream.

### Single-Process Production Orchestration
`apps/api/src/all.ts` boots the Fastify HTTP server, the Redis Stream consumer, and a throttled traffic simulator (10-second interval after a 5-second startup delay) inside one Node.js runtime to stay within single-container PaaS constraints.

## Repository layout

```text
pulse/
├── apps/
│   ├── api/                 # Fastify ingestion & query API + combined runner
│   │   └── src/
│   │       ├── index.ts     # REST routes (/v1/ingest, /v1/metrics/*, /v1/logs, /v1/errors/grouped)
│   │       └── all.ts       # Combined entrypoint running API, worker, and simulator
│   ├── worker/              # Redis Stream consumer, ClickHouse batch writer, Discord alerter
│   │   └── src/
│   │       └── index.ts     # XREADGROUP loop and bulk INSERT handler
│   └── web/                 # Next.js App Router observability dashboard
│       └── src/
│           └── app/
│               └── page.tsx # Live 3s polling UI, charts, endpoint table, and log viewer
├── packages/
│   └── sdk/                 # Reusable client SDK and traffic simulator
│       └── src/
│           ├── client.ts    # PulseClient batch queue and HTTP transport
│           └── simulate.ts  # Synthetic traffic generator for demo telemetry
├── package.json             # Monorepo scripts and workspace configuration
└── .env.example             # Environment variable template (create if absent)
```

## Local development

### Prerequisites

- Node.js 20+ and npm
- ClickHouse instance (local Docker or ClickHouse Cloud)
- Redis instance (local Redis or Upstash Redis)

### 1. Install dependencies

```bash
npm install
```

### 2. Initialize the ClickHouse database and table

Run the following statements in your ClickHouse SQL console or client:

```sql
CREATE DATABASE IF NOT EXISTS pulse;

CREATE TABLE IF NOT EXISTS pulse.telemetry_events (
    project_id String,
    event_type LowCardinality(String),
    level LowCardinality(String),
    service_name LowCardinality(String),
    endpoint String,
    status_code UInt16,
    latency_ms Float32,
    message String,
    stack_trace String,
    metadata String,
    timestamp DateTime64(3)
) ENGINE = MergeTree()
PARTITION BY toYYYYMM(timestamp)
ORDER BY (project_id, event_type, timestamp);
```

### 3. Start the API, worker, and dashboard

Start the backend API and stream worker (listens on port `4000` by default):

```bash
npm run start:all
```

In a separate terminal, start the Next.js frontend (listens on port `3000` by default):

```bash
cd apps/web && npm run dev
```

### 4. Send test telemetry (optional)

If running the API and worker separately without `all.ts`, trigger the simulator directly:

```bash
PULSE_API_URL=[http://127.0.0.1:4000](http://127.0.0.1:4000) PULSE_API_KEY=dev-secret-key npm run simulate
```

## Environment configuration

Copy the example environment files before starting local services:

```bash
cp .env.example .env
cp apps/web/.env.example apps/web/.env.local
```

Configure the variables below across your backend (`.env` / Render) and frontend (`apps/web/.env.local` / Vercel):

```env
# database (ClickHouse):
CLICKHOUSE_URL=[https://your-instance.clickhouse.cloud:8443](https://your-instance.clickhouse.cloud:8443)
CLICKHOUSE_USER=default
CLICKHOUSE_PASSWORD=your_clickhouse_password
CLICKHOUSE_DATABASE=pulse

# cache / stream (Upstash or local Redis):
REDIS_URL=rediss://default:your_token@your-endpoint.upstash.io:6379

# auth & server (apps/api & apps/worker):
PORT=4000
API_KEY=dev-secret-key
CORS_ORIGIN=http://localhost:3000

# alerts:
DISCORD_WEBHOOK_URL=[https://discord.com/api/webhooks/your_webhook_id/your_token](https://discord.com/api/webhooks/your_webhook_id/your_token)

# simulator (packages/sdk/src/simulate.ts):
PULSE_API_URL=[http://127.0.0.1:4000](http://127.0.0.1:4000)
PULSE_API_KEY=dev-secret-key

# frontend (apps/web):
NEXT_PUBLIC_API_URL=http://localhost:4000
```

## Backend API map

- `POST /v1/ingest` — Authenticates `x-api-key` and appends batched `metric`, `log`, and `error` events to Redis `telemetry:stream`.
- `GET /v1/metrics/timeseries` — Returns time-bucketed P50, P95, and P99 latency percentiles filtered by `project_id` and `minutes`.
- `GET /v1/metrics/endpoints` — Aggregates total request count, P95 latency, and 5xx error percentage per endpoint for a given `project_id` and time window.
- `GET /v1/logs` — Queries recent log events filtered by `project_id`, `level` (`info`, `warn`, `error`, `fatal`), and substring `search`.
- `GET /v1/errors/grouped` — Groups 5xx failures and exceptions by route and message with occurrence counts over the requested `minutes` window.

## Common checks

Build the Next.js frontend to verify production compilation:

```bash
cd apps/web && npm run build
```

Verify ClickHouse row ingestion directly via SQL:

```sql
SELECT project_id, event_type, count()
FROM pulse.telemetry_events
GROUP BY project_id, event_type;
```

Test event ingestion and query endpoints with `curl`:

```bash
curl -X POST http://localhost:4000/v1/ingest \
  -H "Content-Type: application/json" \
  -H "x-api-key: dev-secret-key" \
  -d '{
    "events": [
      {
        "projectId": "vyntage",
        "eventType": "metric",
        "serviceName": "vyntage-api",
        "endpoint": "/api/health",
        "statusCode": 200,
        "latencyMs": 42,
        "timestamp": "2026-12-10T09:00:00.000Z"
      }
    ]
  }'

curl "http://localhost:4000/v1/metrics/timeseries?project_id=vyntage&minutes=60"
```

## Notes for contributors

- **Keep SDK and ClickHouse schemas aligned:** Any new field added to `PulseClient` payloads in `packages/sdk/src/client.ts` must also be mapped in `apps/worker/src/index.ts` and present in `pulse.telemetry_events`.
- **Protect free-tier command quotas:** Keep the simulator interval in `packages/sdk/src/simulate.ts` at `10000` ms or higher when running inside Render so Upstash Redis stays within monthly free-tier limits.
- **Avoid hardcoding localhost URLs:** Always read `process.env.NEXT_PUBLIC_API_URL` in `apps/web` and `process.env.PORT` in `apps/api` and `packages/sdk/src/simulate.ts`.
- **Verify builds before pushing:** Run `npm run build` inside `apps/web` before pushing to `main` so Vercel deployments do not fall back to stale preview builds.
