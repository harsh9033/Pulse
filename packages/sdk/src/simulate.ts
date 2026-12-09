import 'dotenv/config';
import { PulseClient } from './index.js';

const apiUrl =
  process.env.PULSE_API_URL ||
  `http://127.0.0.1:${process.env.PORT || 4000}`;
const pulse = new PulseClient({
  endpoint: `${apiUrl.replace(/\/$/, '')}/v1/ingest`,
  apiKey:
    process.env.PULSE_API_KEY ||
    process.env.API_KEY ||
    'dev-secret-key',
  projectId: 'vyntage',
  serviceName: 'vyntage-api',
  batchSize: 20,
  flushIntervalMs: 1500,
});

const endpoints = [
  'GET /api/products',
  'GET /api/products/:id',
  'POST /api/cart',
  'POST /api/checkout',
  'GET /api/auth/me',
];

function randomLatency(endpoint: string): number {
  const base = endpoint.includes('checkout') ? 180 : 35;
  const spike = Math.random() < 0.05 ? Math.random() * 900 : 0;
  return Number((base + Math.random() * 80 + spike).toFixed(2));
}

console.log('Simulating Vyntage traffic... Press Ctrl+C to stop.');

setTimeout(() => {
  setInterval(() => {
    const endpoint = endpoints[Math.floor(Math.random() * endpoints.length)]!;
    const roll = Math.random();
    const latency_ms = randomLatency(endpoint);

    if (roll < 0.08) {
      pulse.enqueue({
        event_type: 'metric',
        level: 'error',
        endpoint,
        status_code: 500,
        latency_ms,
        message: `Internal Server Error on ${endpoint}`,
      });
      pulse.captureError(new Error(`Database connection timeout on ${endpoint}`), {
        endpoint,
        statusCode: 500,
      });
    } else if (roll < 0.15) {
      pulse.enqueue({
        event_type: 'metric',
        level: 'warn',
        endpoint,
        status_code: 404,
        latency_ms,
        message: `Resource not found on ${endpoint}`,
      });
    } else {
      pulse.enqueue({
        event_type: 'metric',
        level: 'info',
        endpoint,
        status_code: 200,
        latency_ms,
        message: `OK ${endpoint}`,
      });
    }
  }, 10000);
}, 5000);
