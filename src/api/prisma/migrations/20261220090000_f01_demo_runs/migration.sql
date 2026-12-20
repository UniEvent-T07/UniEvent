CREATE TABLE demo_runs (
    id TEXT PRIMARY KEY CHECK (id ~ '^[a-f0-9]{32}$'),
    schema_name TEXT NOT NULL UNIQUE CHECK (schema_name = 'unievent_demo_' || id),
    active BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX demo_runs_one_active ON demo_runs (active) WHERE active;
ALTER TABLE demo_runs ENABLE ROW LEVEL SECURITY;
