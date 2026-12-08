import type { PulseClient } from './client.js';

// Minimal types keep Express out of the SDK's runtime dependencies.
interface ReqLike {
  method: string;
  originalUrl?: string;
  url: string;
  route?: { path?: string };
}

interface ResLike {
  statusCode: number;
  on(event: 'finish', listener: () => void): void;
}

type NextFn = (err?: unknown) => void;

export function pulseRequestMiddleware(pulse: PulseClient) {
  return (req: ReqLike, res: ResLike, next: NextFn) => {
    const start = performance.now();

    res.on('finish', () => {
      const latencyMs = Number((performance.now() - start).toFixed(2));
      const endpoint = `${req.method} ${req.route?.path || req.originalUrl || req.url}`;
      const status = res.statusCode;

      pulse.enqueue({
        event_type: 'metric',
        level: status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info',
        endpoint,
        status_code: status,
        latency_ms: latencyMs,
        message: `${endpoint} -> ${status} (${latencyMs}ms)`,
      });
    });

    next();
  };
}

export function pulseErrorMiddleware(pulse: PulseClient) {
  return (err: Error, req: ReqLike, _res: ResLike, next: NextFn) => {
    pulse.captureError(err, {
      endpoint: `${req.method} ${req.originalUrl || req.url}`,
      statusCode: 500,
    });
    next(err);
  };
}
