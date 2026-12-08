export interface PulseConfig {
  endpoint: string;
  apiKey: string;
  projectId: string;
  serviceName: string;
  batchSize?: number;
  flushIntervalMs?: number;
}

export interface TelemetryEvent {
  event_type: 'log' | 'metric' | 'error';
  level?: 'info' | 'warn' | 'error' | 'fatal';
  service_name?: string;
  endpoint?: string;
  status_code?: number;
  latency_ms?: number;
  message?: string;
  stack_trace?: string;
  metadata?: Record<string, unknown>;
  timestamp?: number;
}

export class PulseClient {
  private buffer: TelemetryEvent[] = [];
  private timer: NodeJS.Timeout | null = null;
  private isFlushing = false;
  private readonly batchSize: number;
  private readonly flushIntervalMs: number;

  constructor(private config: PulseConfig) {
    this.batchSize = config.batchSize ?? 50;
    this.flushIntervalMs = config.flushIntervalMs ?? 2000;
    this.startTimer();
  }

  private startTimer() {
    this.timer = setInterval(() => {
      if (this.buffer.length > 0) {
        void this.flush();
      }
    }, this.flushIntervalMs);

    // Prevent this timer from keeping Node.js alive when the app wants to exit.
    this.timer.unref();
  }

  public enqueue(event: TelemetryEvent) {
    this.buffer.push({
      level: 'info',
      service_name: this.config.serviceName,
      endpoint: '',
      status_code: 0,
      latency_ms: 0,
      message: '',
      stack_trace: '',
      metadata: {},
      ...event,
      timestamp: event.timestamp ?? Date.now(),
    });

    if (this.buffer.length >= this.batchSize) {
      void this.flush();
    }
  }

  public log(
    message: string,
    level: 'info' | 'warn' | 'error' = 'info',
    metadata: Record<string, unknown> = {},
  ) {
    this.enqueue({ event_type: 'log', level, message, metadata });
  }

  public captureError(
    err: Error,
    context: { endpoint?: string; statusCode?: number; metadata?: Record<string, unknown> } = {},
  ) {
    this.enqueue({
      event_type: 'error',
      level: 'error',
      endpoint: context.endpoint ?? '',
      status_code: context.statusCode ?? 500,
      message: err.message,
      stack_trace: err.stack ?? '',
      metadata: context.metadata ?? {},
    });
  }

  public async flush(): Promise<void> {
    if (this.isFlushing || this.buffer.length === 0) return;

    this.isFlushing = true;
    const batch = this.buffer.splice(0, this.batchSize);

    try {
      const res = await fetch(this.config.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': this.config.apiKey,
        },
        body: JSON.stringify({
          project_id: this.config.projectId,
          events: batch,
        }),
      });

      if (!res.ok) {
        console.warn(`[Pulse SDK] Ingest failed with status ${res.status}`);
      }
    } catch {
      // Keep telemetry failures from affecting the host application.
    } finally {
      this.isFlushing = false;
    }
  }

  public async shutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.flush();
  }
}
