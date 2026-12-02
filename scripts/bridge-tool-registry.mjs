const unavailable = Object.freeze({ mode: 'advisory', status: 'unavailable' });

export async function readToolRegistryParity(pool, advertisedTools) {
  if (!pool) return unavailable;

  let rows;
  try {
    ({ rows } = await pool.query(
      "SELECT name, implemented FROM pbk_governance.tool_registry WHERE surface = 'bridge' AND advertised"
    ));
  } catch {
    // A missing schema, denied read, or unavailable database is not a catalog mismatch.
    return unavailable;
  }

  const runtime = new Set(advertisedTools);
  const registry = new Set(rows.map(row => row.name));
  const onlyInRuntime = [...runtime].filter(name => !registry.has(name)).sort();
  const onlyInRegistry = [...registry].filter(name => !runtime.has(name)).sort();
  const unimplementedInRegistry = rows.filter(row => !row.implemented).map(row => row.name).sort();
  return {
    mode: 'advisory',
    status: onlyInRuntime.length || onlyInRegistry.length || unimplementedInRegistry.length ? 'drift' : 'match',
    runtimeCount: runtime.size,
    registryCount: registry.size,
    onlyInRuntime,
    onlyInRegistry,
    unimplementedInRegistry,
  };
}
