import { createHash } from 'node:crypto';

const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const byIdentity = (a, b) => compare(a.surface, b.surface) || compare(a.name, b.name);

export function canonicalRegistryJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalRegistryJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort(compare).map(
      key => `${JSON.stringify(key)}:${canonicalRegistryJson(value[key])}`
    ).join(',')}}`;
  }
  return JSON.stringify(value);
}

export const hashRegistryEvidence = value => createHash('sha256').update(canonicalRegistryJson(value)).digest('hex');

export function hashRegistryContract({ rows, aliases }) {
  // Only the inventory collections are sets. Schema arrays can be positional.
  return hashRegistryEvidence({ rows: [...rows].sort(byIdentity), aliases: [...aliases].sort(byIdentity) });
}

export function publicExclusions({ rows, aliases }) {
  const bridgeAliases = new Map(aliases.filter(row => row.surface === 'bridge').map(row => [row.name, row.canonical_name]));
  return rows.filter(row => row.surface === 'bridge' && !row.advertised).sort(byIdentity).map(row => ({
    name: row.name, reason: 'not_advertised', tier: row.tier, aliasOf: bridgeAliases.get(row.name) ?? null,
  }));
}

export function renderRegistryContract({ rows, aliases }) {
  const collection = entries => [ '[', entries.map(row => `    ${canonicalRegistryJson(row)}`).join(',\n'), '  ]' ].join('\n');
  return '{\n' +
    '  "version": 1,\n' +
    `  "rows": ${collection([...rows].sort(byIdentity))},\n` +
    `  "aliases": ${collection([...aliases].sort(byIdentity))},\n` +
    `  "excluded": ${collection(publicExclusions({ rows, aliases }))}\n` +
    '}\n';
}
