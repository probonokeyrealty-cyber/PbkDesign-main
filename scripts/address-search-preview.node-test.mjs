import assert from 'node:assert/strict';
import test from 'node:test';
import { createCommandCenterPreview } from './fixtures/command-center-polish-preview.mjs';

test('sample Google reads are opt-in and cannot enable business writes or real providers', async () => {
  for (const enabled of [false, true]) {
    const { server, origin } = await createCommandCenterPreview({ sampleAddressSearch: enabled });
    try {
      const before = await (await fetch(origin + '/state')).text();
      const response = await fetch(origin + '/api/property-data/address-suggestions', {
        method: 'POST', body: JSON.stringify({ query: 'Sample only' }),
      });
      assert.equal(response.status, enabled ? 200 : 403);
      if (enabled) {
        const result = await response.json();
        assert.equal(result.suggestions[0].id, 'sample-place');
        const selected = await (await fetch(origin + '/api/property-data/address-suggestions', {
          method: 'POST', body: JSON.stringify({ placeId: 'sample-place' }),
        })).json();
        assert.equal(selected.address.city, 'Example City');
      }
      for (const path of ['/api/leads', '/api/messages/send', '/api/property-data/enrich', '/invoke']) {
        assert.equal((await fetch(origin + path, { method: 'POST', body: '{}' })).status, 403);
      }
      assert.equal(await (await fetch(origin + '/state')).text(), before);
    } finally { await server.close(); }
  }
});
