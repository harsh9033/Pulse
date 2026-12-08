import { createClient } from '@clickhouse/client';
import type { FastifyInstance } from 'fastify';

const clickhouse = createClient({
  url: process.env.CLICKHOUSE_URL || 'http://localhost:8123',
  username: process.env.CLICKHOUSE_USER || 'default',
  password: process.env.CLICKHOUSE_PASSWORD || 'pulse_password',
  database: process.env.CLICKHOUSE_DB || 'pulse',
});

function getProjectAndMinutes(query: Record<string, string>) {
  const project_id = query.project_id || 'vyntage';
  const mins = Math.min(Math.max(Number(query.minutes) || 60, 5), 1440);
  return { project_id, mins };
}

export async function queryRoutes(fastify: FastifyInstance) {
  fastify.get('/v1/metrics/timeseries', async (request) => {
    const { project_id, mins } = getProjectAndMinutes(request.query as Record<string, string>);

    const result = await clickhouse.query({
      query: `
        SELECT
          formatDateTime(toStartOfMinute(timestamp), '%H:%i') AS time,
          count() AS requests,
          round(quantile(0.50)(latency_ms), 1) AS p50,
          round(quantile(0.95)(latency_ms), 1) AS p95,
          round(quantile(0.99)(latency_ms), 1) AS p99,
          round(countIf(status_code >= 500) * 100.0 / count(), 2) AS error_rate
        FROM telemetry_events
        WHERE project_id = {project_id:String}
          AND event_type = 'metric'
          AND timestamp >= now() - INTERVAL {mins:UInt32} MINUTE
        GROUP BY toStartOfMinute(timestamp)
        ORDER BY toStartOfMinute(timestamp) ASC
      `,
      query_params: { project_id, mins },
      format: 'JSONEachRow',
    });

    return result.json();
  });

  fastify.get('/v1/metrics/endpoints', async (request) => {
    const { project_id, mins } = getProjectAndMinutes(request.query as Record<string, string>);

    const result = await clickhouse.query({
      query: `
        SELECT
          endpoint,
          count() AS requests,
          round(avg(latency_ms), 1) AS avg_ms,
          round(quantile(0.95)(latency_ms), 1) AS p95_ms,
          round(countIf(status_code >= 500) * 100.0 / count(), 2) AS error_pct
        FROM telemetry_events
        WHERE project_id = {project_id:String}
          AND event_type = 'metric'
          AND timestamp >= now() - INTERVAL {mins:UInt32} MINUTE
        GROUP BY endpoint
        ORDER BY requests DESC
        LIMIT 20
      `,
      query_params: { project_id, mins },
      format: 'JSONEachRow',
    });

    return result.json();
  });

  fastify.get('/v1/logs', async (request) => {
    const { project_id = 'vyntage', level = '', search = '' } = request.query as Record<string, string>;
    const conditions = ['project_id = {project_id:String}'];
    if (level) conditions.push('level = {level:String}');
    if (search) {
      conditions.push(
        '(positionCaseInsensitive(message, {search:String}) > 0 OR positionCaseInsensitive(endpoint, {search:String}) > 0)',
      );
    }

    const result = await clickhouse.query({
      query: `
        SELECT
          event_type, level, service_name, endpoint, status_code, latency_ms, message, stack_trace,
          formatDateTime(timestamp, '%H:%i:%S') AS time
        FROM telemetry_events
        WHERE ${conditions.join(' AND ')}
        ORDER BY timestamp DESC
        LIMIT 50
      `,
      query_params: { project_id, level, search },
      format: 'JSONEachRow',
    });

    return result.json();
  });

  fastify.get('/v1/errors/grouped', async (request) => {
    const { project_id, mins } = getProjectAndMinutes(request.query as Record<string, string>);

    const result = await clickhouse.query({
      query: `
        SELECT
          message,
          endpoint,
          count() AS occurrences,
          any(stack_trace) AS sample_stack,
          formatDateTime(max(timestamp), '%H:%i:%S') AS last_seen
        FROM telemetry_events
        WHERE project_id = {project_id:String}
          AND event_type = 'error'
          AND timestamp >= now() - INTERVAL {mins:UInt32} MINUTE
        GROUP BY message, endpoint
        ORDER BY occurrences DESC
        LIMIT 20
      `,
      query_params: { project_id, mins },
      format: 'JSONEachRow',
    });

    return result.json();
  });
}
