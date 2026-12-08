import 'dotenv/config';
import Redis from 'ioredis';
import { createClient } from '@clickhouse/client';

const redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379');
const clickhouse = createClient({
  url: process.env.CLICKHOUSE_URL || 'http://localhost:8123',
  username: process.env.CLICKHOUSE_USER || 'default',
  password: process.env.CLICKHOUSE_PASSWORD || 'pulse_password',
  database: process.env.CLICKHOUSE_DB || 'pulse',
});

const STREAM_KEY = 'telemetry:stream';
const GROUP_NAME = 'clickhouse-ingestors';
const CONSUMER_NAME = `worker-${process.pid}`;

async function setupConsumerGroup() {
  try {
    await redis.xgroup('CREATE', STREAM_KEY, GROUP_NAME, '0', 'MKSTREAM');
    console.log(`Created consumer group: ${GROUP_NAME}`);
  } catch (err: any) {
    if (!err.message.includes('BUSYGROUP')) {
      throw err;
    }
  }
}

async function processBatch() {
  const response = await redis.xreadgroup(
    'GROUP',
    GROUP_NAME,
    CONSUMER_NAME,
    'COUNT',
    100,
    'BLOCK',
    2000,
    'STREAMS',
    STREAM_KEY,
    '>'
  ) as [string, [string, string[]][]][] | null;

  if (!response) return;

  const [, messages] = response[0];
  if (messages.length === 0) return;

  const rows: Record<string, unknown>[] = [];
  const messageIds: string[] = [];

  for (const [id, fields] of messages) {
    messageIds.push(id);
    const dataIndex = fields.indexOf('data');
    if (dataIndex !== -1 && fields[dataIndex + 1]) {
      const parsed = JSON.parse(fields[dataIndex + 1]);
      // Format Unix ms to ClickHouse DateTime64(3) string: YYYY-MM-DD HH:MM:SS.mmm
      const iso = new Date(parsed.timestamp).toISOString();
      parsed.timestamp = iso.replace('T', ' ').replace('Z', '');
      rows.push(parsed);
    }
  }

  if (rows.length > 0) {
    await clickhouse.insert({
      table: 'telemetry_events',
      values: rows,
      format: 'JSONEachRow',
    });

    await redis.xack(STREAM_KEY, GROUP_NAME, ...messageIds);
    console.log(`Inserted ${rows.length} events into ClickHouse`);
  }
}

async function run() {
  await setupConsumerGroup();
  console.log(`Worker ${CONSUMER_NAME} listening on ${STREAM_KEY}...`);

  while (true) {
    try {
      await processBatch();
    } catch (err) {
      console.error('Worker batch error:', err);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

run();