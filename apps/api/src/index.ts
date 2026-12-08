import 'dotenv/config';
import cors from '@fastify/cors';
import Fastify from 'fastify';
import Redis from 'ioredis';
import { z } from 'zod';
import { queryRoutes } from './routes/query.js';

const fastify = Fastify({ logger: true });
await fastify.register(cors, { origin: true });
await fastify.register(queryRoutes);
const redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379');

const STREAM_KEY = 'telemetry:stream';

const eventSchema = z.object({
  event_type: z.enum(['log', 'metric', 'error']),
  level: z.enum(['info', 'warn', 'error', 'fatal']).default('info'),
  service_name: z.string().min(1),
  endpoint: z.string().default(''),
  status_code: z.number().int().default(0),
  latency_ms: z.number().default(0),
  message: z.string().default(''),
  stack_trace: z.string().default(''),
  metadata: z.record(z.unknown()).default({}),
  timestamp: z.number().optional(), // Unix ms
});

const ingestBodySchema = z.object({
  project_id: z.string().min(1),
  events: z.array(eventSchema).min(1).max(500),
});

fastify.post('/v1/ingest', async (request, reply) => {
  const apiKey = request.headers['x-api-key'];
  if (apiKey !== process.env.API_KEY) {
    return reply.code(401).send({ error: 'Invalid API key' });
  }

  const parsed = ingestBodySchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: 'Invalid payload', details: parsed.error.flatten() });
  }

  const { project_id, events } = parsed.data;
  const pipeline = redis.pipeline();

  for (const ev of events) {
    const payload = JSON.stringify({
      project_id,
      ...ev,
      metadata: JSON.stringify(ev.metadata),
      timestamp: ev.timestamp ?? Date.now(),
    });
    // MAXLEN ~ 100000 prevents Redis from running out of memory if workers stop
    pipeline.xadd(STREAM_KEY, 'MAXLEN', '~', '100000', '*', 'data', payload);
  }

  await pipeline.exec();
  return reply.code(202).send({ accepted: events.length });
});

fastify.get('/health', async () => ({ status: 'ok' }));

const start = async () => {
  try {
    const port = Number(process.env.PORT) || 4000;
    await fastify.listen({ port, host: '0.0.0.0' });
    console.log(`Ingestion API running on http://localhost:${port}`);
  } catch (err) {
    fastify.log.error(err);
    process.exit(1);
  }
};

start();
