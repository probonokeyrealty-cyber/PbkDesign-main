-- Advisory inventory only. No runtime grants, policies, or approval wiring.
CREATE SCHEMA pbk_governance;

CREATE TABLE pbk_governance.tool_registry (
  surface text NOT NULL CHECK (surface IN ('bridge', 'mcp')),
  name text NOT NULL CHECK (name ~ '^[A-Za-z0-9_][A-Za-z0-9_.:-]*$'),
  advertised boolean NOT NULL,
  implemented boolean NOT NULL,
  owner text NOT NULL CHECK (btrim(owner) <> ''),
  source_ref text NOT NULL CHECK (btrim(source_ref) <> ''),
  tier char(1),
  side_effect_class text NOT NULL CHECK (side_effect_class IN ('unknown', 'read_only', 'provider_write', 'operator_control')),
  requires_approval boolean,
  declared_risk text,
  declared_approval_required boolean,
  schema jsonb CHECK (schema IS NULL OR jsonb_typeof(schema) = 'object'),
  PRIMARY KEY (surface, name),
  CHECK (implemented OR (tier IS NULL AND schema IS NULL)),
  CHECK (CASE
    WHEN tier IS NULL THEN side_effect_class = 'unknown' AND requires_approval IS NULL
    WHEN tier = 'A' THEN side_effect_class = 'read_only' AND requires_approval IS FALSE
    WHEN tier = 'B' THEN side_effect_class = 'provider_write' AND requires_approval IS TRUE
    WHEN tier = 'C' THEN side_effect_class = 'operator_control' AND requires_approval IS TRUE
    ELSE false
  END)
);

CREATE TABLE pbk_governance.tool_aliases (
  surface text NOT NULL,
  name text NOT NULL,
  canonical_name text NOT NULL,
  PRIMARY KEY (surface, name),
  FOREIGN KEY (surface, name) REFERENCES pbk_governance.tool_registry (surface, name),
  FOREIGN KEY (surface, canonical_name) REFERENCES pbk_governance.tool_registry (surface, name),
  CHECK (name <> canonical_name)
);

ALTER TABLE pbk_governance.tool_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE pbk_governance.tool_aliases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON SCHEMA pbk_governance FROM PUBLIC;
REVOKE ALL ON pbk_governance.tool_registry, pbk_governance.tool_aliases FROM PUBLIC;

DO $$
DECLARE role_name text;
BEGIN
  FOR role_name IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') LOOP
    EXECUTE format('REVOKE ALL ON SCHEMA pbk_governance FROM %I', role_name);
    EXECUTE format('REVOKE ALL ON pbk_governance.tool_registry, pbk_governance.tool_aliases FROM %I', role_name);
  END LOOP;
END $$;

COMMENT ON TABLE pbk_governance.tool_registry IS 'Advisory source inventory. An unclassified row has no tier or approval decision. Do not authorize tools from this table.';
COMMENT ON COLUMN pbk_governance.tool_registry.requires_approval IS 'Proposed governance metadata only; Tier C is reserved and is not enabled by an approval.';
COMMENT ON COLUMN pbk_governance.tool_registry.schema IS 'MCP source references only, not executable validators. NULL means no schema is represented by this seed.';
