import assert from 'node:assert/strict';
import { test } from 'node:test';

test('registry hashes ignore record and object key order, not ordered schema arrays or metadata changes', async () => {
  const { hashRegistryContract, publicExclusions } = await import('./tool-registry-contract.mjs');
  const data = {
    rows: [
      { surface: 'bridge', name: 'alias', advertised: false, tier: 'C', schema: null },
      { surface: 'bridge', name: 'canonical', advertised: true, schema: { type: 'array', prefixItems: ['string', 'integer'] } },
    ],
    aliases: [{ surface: 'bridge', name: 'alias', canonical_name: 'canonical' }],
  };
  const equivalent = structuredClone(data);
  equivalent.rows.reverse();
  equivalent.rows[0].schema = { prefixItems: ['string', 'integer'], type: 'array' };
  assert.equal(hashRegistryContract(data), hashRegistryContract(equivalent));
  equivalent.rows[0].schema.prefixItems.reverse();
  assert.notEqual(hashRegistryContract(data), hashRegistryContract(equivalent));
  equivalent.rows[0].schema.prefixItems.reverse();
  equivalent.rows[1].tier = 'B';
  assert.notEqual(hashRegistryContract(data), hashRegistryContract(equivalent));
  assert.deepEqual(publicExclusions(data), [
    { name: 'alias', reason: 'not_advertised', tier: 'C', aliasOf: 'canonical' },
  ]);
});
