import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const attributes = node => new Map(node.attributes.properties.filter(ts.isJsxAttribute)
  .map(attribute => [attribute.name.getText(), attribute.initializer?.getText() || 'true']));
function pickers(path) {
  const ast = ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const rows = [];
  function visit(node) {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(ast) === 'AddressSearchField') rows.push(attributes(node));
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return rows;
}

test('Analyzer uses the shared picker even in explicit-facts mode and fills selected ZIP', () => {
  const source = read('src/app/components/AnalyzerAddressField.tsx');
  const [field] = pickers('src/app/components/AnalyzerAddressField.tsx');
  assert.equal(field.get('value'), '{deal.address}');
  assert.equal(field.get('onSelect'), '{select}');
  assert.ok(source.includes('zipCode: address.zip'));
  assert.ok(source.includes('if (!automaticLookup)'));
  assert.ok(!source.includes('fetchAddressSuggestions'));
});

test('all three comp slots use address search and retain their existing manual-edit path', () => {
  const source = read('src/app/components/AnalyzerTab.tsx');
  const [field] = pickers('src/app/components/AnalyzerTab.tsx');
  assert.equal(field.get('value'), '{deal.comps[comp].address}');
  assert.ok(field.get('onChange').includes("handleCompChange(comp, 'address', value)"));
  assert.ok(source.includes("(['A', 'B', 'C'] as const).map"));
  assert.equal(field.has('onSelect'), false);
  assert.ok(field.get('key')?.includes('deal.address'), 'A different subject must discard pending comp suggestions');
});

test('quick edit scopes pending address details to its selected lead', () => {
  const field = pickers('src/app/routes/Leads.tsx').find(row => row.get('value') === '{editForm.address}');
  assert.equal(field.get('key'), '{selectedLeadId}');
});

test('parcel lookup offers suggestions only in address mode and does not run Find on selection', () => {
  const source = read('src/app/routes/ParcelDialer.tsx');
  const [field] = pickers('src/app/routes/ParcelDialer.tsx');
  assert.equal(field.get('value'), '{lookup.value}');
  assert.equal(field.get('disabled'), '{Boolean(busy)}');
  assert.ok(field.get('onChange').includes('setLookup'));
  assert.ok(!field.get('onChange').includes('choose('));
  assert.equal(field.has('onSelect'), false);
  assert.ok(source.includes("lookup.mode === 'address' ? ("));
  assert.ok(source.includes('value={lookup.value}') && source.includes("lookup.mode === 'parcel'"));
});

test('address reads keep the existing authenticated bridge seam and forward cancellation', () => {
  const source = read('src/app/utils/runtimeBridge.ts');
  const start = source.indexOf('export function fetchAddressSuggestions(');
  const helper = source.slice(start, source.indexOf('export type RecentSalesResult', start));
  assert.ok(helper.includes('signal?: AbortSignal'));
  assert.ok(helper.includes('bridgeRequest<AddressSuggestionResult>'));
  assert.ok(helper.includes("path: '/api/property-data/address-suggestions'"));
  assert.ok(helper.includes('keepalive: false'));
  assert.ok(/\bsignal,/.test(helper));
});

test('picker has no persistence, business-write or automatic fact-enrichment lane', () => {
  const source = read('src/app/components/AddressSearchField.tsx');
  for (const forbidden of ['localStorage', 'sessionStorage', 'console.log', 'createLeadRequest',
    'patchLeadRequest', 'fetchAttom', 'apiKey', 'places.googleapis.com']) {
    assert.ok(!source.includes(forbidden), `Picker must not introduce ${forbidden}`);
  }
  assert.ok(source.includes('Popover.Portal'));
  assert.ok(source.includes('Google Maps'));
});
