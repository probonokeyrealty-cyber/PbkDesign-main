-- Private storage for licensed FSBO reads only. No approval or dispatch grants.
CREATE TABLE pbk_governance.fsbo_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace text NOT NULL CHECK (workspace = 'pbk'),
  request_id uuid NOT NULL,
  phase text NOT NULL CHECK (phase IN ('started', 'finished')),
  operator_bucket text NOT NULL CHECK (operator_bucket IN ('founder', 'team')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  previous_hash text CHECK (previous_hash ~ '^[a-f0-9]{64}$'),
  event_hash text NOT NULL CHECK (event_hash ~ '^[a-f0-9]{64}$'),
  event jsonb NOT NULL CHECK (jsonb_typeof(event) = 'object'),
  UNIQUE (request_id, phase)
);
CREATE INDEX fsbo_audit_quota_idx ON pbk_governance.fsbo_audit (workspace, created_at)
  WHERE phase = 'started';
CREATE INDEX fsbo_audit_chain_idx ON pbk_governance.fsbo_audit (workspace, id DESC);

ALTER TABLE pbk_governance.fsbo_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pbk_governance.fsbo_audit FROM PUBLIC;
DO $$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
    EXECUTE format('REVOKE ALL ON pbk_governance.fsbo_audit FROM %I', role_name);
  END LOOP;
END $$;
