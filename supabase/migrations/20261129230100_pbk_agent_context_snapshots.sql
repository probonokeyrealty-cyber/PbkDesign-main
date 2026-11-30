CREATE TABLE IF NOT EXISTS public.pbk_agent_context_snapshots (
  id UUID PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  lead_id TEXT NOT NULL,
  surface TEXT NOT NULL CHECK (surface = 'analyzer'),
  schema_version TEXT NOT NULL,
  resolved_by TEXT NOT NULL,
  as_of TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ready', 'partial')),
  manifest JSONB NOT NULL CHECK (jsonb_typeof(manifest) = 'array'),
  gaps JSONB NOT NULL CHECK (jsonb_typeof(gaps) = 'array'),
  context_hash TEXT NOT NULL CHECK (context_hash ~ '^[a-f0-9]{64}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pbk_agent_context_snapshots_lead_idx
  ON public.pbk_agent_context_snapshots (workspace_id, lead_id, created_at DESC);

ALTER TABLE public.pbk_agent_context_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pbk_agent_context_snapshots FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.pbk_agent_context_snapshots FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON public.pbk_agent_context_snapshots FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    REVOKE ALL ON public.pbk_agent_context_snapshots FROM service_role;
  END IF;
END $$;
