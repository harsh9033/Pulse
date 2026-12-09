'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Clock,
  RefreshCw,
  Server,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

interface TimeseriesPoint {
  time: string;
  requests: number;
  p50: number;
  p95: number;
  p99: number;
  error_rate: number;
}

interface EndpointStat {
  endpoint: string;
  requests: number;
  avg_ms: number;
  p95_ms: number;
  error_pct: number;
}

interface LogRow {
  event_type: string;
  level: string;
  service_name: string;
  endpoint: string;
  status_code: number;
  latency_ms: number;
  message: string;
  time: string;
}

interface GroupedError {
  message: string;
  endpoint: string;
  occurrences: number;
  sample_stack: string;
  last_seen: string;
}

export default function Dashboard() {
  const [projectId, setProjectId] = useState('vyntage');
  const [timeseries, setTimeseries] = useState<TimeseriesPoint[]>([]);
  const [endpoints, setEndpoints] = useState<EndpointStat[]>([]);
  const [logs, setLogs] = useState<LogRow[]>([]);
  const [errors, setErrors] = useState<GroupedError[]>([]);
  const [levelFilter, setLevelFilter] = useState('');
  const [search, setSearch] = useState('');
  const [live, setLive] = useState(true);

  const fetchAll = useCallback(async () => {
    const timeParams = new URLSearchParams({ project_id: projectId, minutes: '60' });
    const logParams = new URLSearchParams({ project_id: projectId, level: levelFilter, search });

    try {
      const [tsRes, epRes, logRes, errRes] = await Promise.all([
        fetch(`${API_BASE}/v1/metrics/timeseries?${timeParams}`),
        fetch(`${API_BASE}/v1/metrics/endpoints?${timeParams}`),
        fetch(`${API_BASE}/v1/logs?${logParams}`),
        fetch(`${API_BASE}/v1/errors/grouped?${timeParams}`),
      ]);

      if (![tsRes, epRes, logRes, errRes].every((response) => response.ok)) {
        throw new Error('One or more dashboard requests failed');
      }

      setTimeseries(await tsRes.json());
      setEndpoints(await epRes.json());
      setLogs(await logRes.json());
      setErrors(await errRes.json());
    } catch (err) {
      console.error('Failed to fetch telemetry:', err);
    }
  }, [projectId, levelFilter, search]);

  useEffect(() => {
    void fetchAll();
    if (!live) return;
    const id = setInterval(() => void fetchAll(), 3000);
    return () => clearInterval(id);
  }, [fetchAll, live]);

  const totalRequests = endpoints.reduce((acc, endpoint) => acc + Number(endpoint.requests), 0);
  const latest = timeseries[timeseries.length - 1];
  const latestP95 = latest ? Number(latest.p95) : 0;
  const currentErrorRate = latest ? Number(latest.error_rate) : 0;

  return (
    <main className="min-h-screen bg-zinc-950 p-6 font-sans text-zinc-100">
      <div className="mx-auto mb-6 flex max-w-7xl flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Pulse Observability</h1>
          <p className="text-sm text-zinc-400">Real-time logs, latency percentiles &amp; error tracking</p>
        </div>
        <div className="flex items-center gap-3">
          <input
            value={projectId}
            onChange={(event) => setProjectId(event.target.value)}
            className="rounded-md border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-sm"
            placeholder="Project ID"
            aria-label="Project ID"
          />
          <button
            onClick={() => setLive((value) => !value)}
            className={`flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm font-medium ${
              live
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                : 'border-zinc-800 bg-zinc-900 text-zinc-400'
            }`}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${live ? 'animate-spin' : ''}`} />
            {live ? 'Live (3s)' : 'Paused'}
          </button>
        </div>
      </div>

      <div className="mx-auto max-w-7xl space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <KpiCard icon={<Activity className="h-4 w-4 text-blue-400" />} label="Requests (1h)" value={totalRequests.toLocaleString()} />
          <KpiCard icon={<Clock className="h-4 w-4 text-amber-400" />} label="Latest P95 Latency" value={`${latestP95} ms`} />
          <KpiCard icon={<AlertTriangle className="h-4 w-4 text-rose-400" />} label="Error Rate (5xx)" value={`${currentErrorRate}%`} />
          <KpiCard icon={<Server className="h-4 w-4 text-emerald-400" />} label="Active Endpoints" value={String(endpoints.length)} />
        </div>

        <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-5">
          <h2 className="mb-4 text-sm font-semibold text-zinc-300">Latency Percentiles (P50 / P95 / P99) — ms</h2>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={timeseries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                <XAxis dataKey="time" stroke="#71717a" fontSize={12} />
                <YAxis stroke="#71717a" fontSize={12} />
                <Tooltip contentStyle={{ backgroundColor: '#18181b', borderColor: '#27272a' }} />
                <Line type="monotone" dataKey="p50" stroke="#38bdf8" strokeWidth={2} dot={false} name="P50" />
                <Line type="monotone" dataKey="p95" stroke="#f59e0b" strokeWidth={2} dot={false} name="P95" />
                <Line type="monotone" dataKey="p99" stroke="#f43f5e" strokeWidth={2} dot={false} name="P99" />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-5">
            <h2 className="mb-3 text-sm font-semibold text-zinc-300">Endpoints (Last 60m)</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-zinc-800 text-xs text-zinc-400">
                  <tr>
                    <th className="py-2">Endpoint</th>
                    <th className="py-2 text-right">Reqs</th>
                    <th className="py-2 text-right">P95</th>
                    <th className="py-2 text-right">Err %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/60">
                  {endpoints.map((endpoint) => (
                    <tr key={endpoint.endpoint}>
                      <td className="py-2 font-mono text-xs text-zinc-200">{endpoint.endpoint}</td>
                      <td className="py-2 text-right text-zinc-300">{endpoint.requests}</td>
                      <td className="py-2 text-right text-amber-400">{endpoint.p95_ms}ms</td>
                      <td className={`py-2 text-right ${Number(endpoint.error_pct) > 5 ? 'font-semibold text-rose-400' : 'text-zinc-400'}`}>
                        {endpoint.error_pct}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-5">
            <h2 className="mb-3 text-sm font-semibold text-zinc-300">Grouped Errors</h2>
            <div className="max-h-72 space-y-3 overflow-y-auto">
              {errors.length === 0 && <p className="text-xs text-zinc-500">No errors in the last 60 minutes.</p>}
              {errors.map((error, index) => (
                <div key={`${error.message}-${error.endpoint}-${index}`} className="rounded-lg border border-rose-500/20 bg-zinc-950 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-rose-400">{error.message}</span>
                    <span className="shrink-0 rounded bg-rose-500/15 px-2 py-0.5 text-xs text-rose-300">
                      {error.occurrences}x
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-xs text-zinc-500">
                    <span className="font-mono">{error.endpoint}</span>
                    <span>Last seen {error.last_seen}</span>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>

        <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-zinc-300">Live Log Stream</h2>
            <div className="flex items-center gap-2">
              <select
                value={levelFilter}
                onChange={(event) => setLevelFilter(event.target.value)}
                className="rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-xs"
                aria-label="Filter by log level"
              >
                <option value="">All Levels</option>
                <option value="info">INFO</option>
                <option value="warn">WARN</option>
                <option value="error">ERROR</option>
              </select>
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search logs or endpoint..."
                className="w-56 rounded-md border border-zinc-800 bg-zinc-950 px-3 py-1 text-xs"
                aria-label="Search logs or endpoint"
              />
            </div>
          </div>

          <div className="max-h-96 space-y-1.5 overflow-y-auto font-mono text-xs">
            {logs.map((log, index) => (
              <div key={`${log.time}-${log.message}-${index}`} className="flex items-center gap-3 rounded border border-zinc-800/50 bg-zinc-950/70 px-2.5 py-1.5">
                <span className="shrink-0 text-zinc-500">{log.time}</span>
                <span
                  className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                    log.level === 'error'
                      ? 'bg-rose-500/20 text-rose-400'
                      : log.level === 'warn'
                        ? 'bg-amber-500/20 text-amber-400'
                        : 'bg-sky-500/20 text-sky-400'
                  }`}
                >
                  {log.level}
                </span>
                <span className="shrink-0 text-zinc-400">{log.endpoint}</span>
                <span className="flex-1 truncate text-zinc-200">{log.message}</span>
                {Number(log.latency_ms) > 0 && <span className="shrink-0 text-zinc-500">{log.latency_ms}ms</span>}
              </div>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}

function KpiCard({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-4">
      <div className="mb-2 flex items-center justify-between text-xs text-zinc-400">
        <span>{label}</span>
        {icon}
      </div>
      <div className="text-2xl font-bold tracking-tight">{value}</div>
    </div>
  );
}
