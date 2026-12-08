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
