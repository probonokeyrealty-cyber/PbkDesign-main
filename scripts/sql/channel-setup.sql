-- Prepare/review locally. Apply only through PBK's approved schema/deployment lane.
BEGIN;
CREATE TABLE IF NOT EXISTS public.pbk_channel_setup_jobs (
 id UUID PRIMARY KEY,
 workspace_id TEXT NOT NULL CHECK(workspace_id='pbk'),
 resource_key TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('draft','blocked','quote_ready','expired','approval_creating','awaiting_approval','dispatching','verifying','verification_pending','reconciliation_required','complete','cancelled','failed')),
 version INTEGER NOT NULL CHECK(version>0),
 job JSONB NOT NULL,
 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS pbk_channel_setup_active_resource
 ON public.pbk_channel_setup_jobs(workspace_id,resource_key)
 WHERE status NOT IN ('complete','cancelled','failed');
ALTER TABLE public.pbk_channel_setup_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pbk_channel_setup_jobs FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON public.pbk_channel_setup_jobs FROM anon; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON public.pbk_channel_setup_jobs FROM authenticated; END IF;
END $$;
COMMIT;
