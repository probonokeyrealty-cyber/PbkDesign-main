import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const bundle = await build({ stdin: { contents: `export { SenderIdentitySelect } from './src/app/components/inbox/SenderIdentitySelect.tsx';`,
  resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic' });
const module = { exports: {} };
new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports);
const { SenderIdentitySelect } = module.exports;
function nodes(node, predicate, result = []) {
  if (Array.isArray(node)) node.forEach(child => nodes(child, predicate, result));
  else if (node && typeof node === 'object') {
    if (predicate(node)) result.push(node);
    nodes(node.props?.children, predicate, result);
  }
  return result;
}
function text(node, skipDetails = false) {
  if (Array.isArray(node)) return node.map(child => text(child, skipDetails)).join(' ');
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!node || (skipDetails && node.type === 'details')) return '';
  return text(node.props?.children, skipDetails);
}
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('sender controls use business labels while preserving actual account/source details', () => {
  for (const [provider, channel, address] of [['telnyx', 'sms', '+12025550143'], ['instantly', 'email', 'team@example.test'], ['other-fixture-service', 'email', 'other@example.test']]) {
    const identity = { id: 'fixture-sender', provider, channel, address, label: 'Fixture account alias', lifecycleStatus: 'active', eligibility: { eligible: true } };
    const tree = SenderIdentitySelect({ identities: [identity], selectedId: identity.id, onChange() {} });
    const everyday = text(tree, true);
    assert.doesNotMatch(everyday, /Telnyx|Instantly|other-fixture-service/i);
    assert.ok(everyday.includes(address));
    const details = nodes(tree, node => node.type === 'details');
    assert.equal(details.length, 1);
    assert.notEqual(details[0].props.open, true);
    assert.match(text(details), /Telnyx|Instantly|other-fixture-service/);
    assert.ok(text(details).includes('Fixture account alias'));
    assert.equal(nodes(tree, node => node.type === 'option' && node.props.value === identity.id).length, 1);
  }
});

test('operator labels change without changing campaign provider filters or call eligibility', () => {
  const campaign = read('src/app/routes/Campaigns.tsx');
  assert.ok(campaign.includes("provider: 'instantly'"));
  assert.ok(campaign.includes("provider: 'telnyx'"));
  for (const old of ["return 'Telnyx'", "return 'Instantly'", "return 'Telnyx + Instantly'", "label: 'Instantly email account'"]) assert.ok(!campaign.includes(old), old);
  const picker = read('src/app/components/inbox/OutboundTelnyxLinePicker.tsx');
  assert.ok(picker.includes("line.provider === 'telnyx'"));
  assert.ok(picker.includes('providers.telnyx.configured'));
  assert.ok(!picker.includes('No eligible Telnyx numbers'));
});

test('lead, contract and health notices avoid platform names without changing their source keys', () => {
  const center = read('src/app/routes/CommandCenter.tsx');
  for (const brand of ['Render', 'OpenClaw', 'Redis', 'Postgres', 'Netlify', 'Slack', 'DocuSign']) {
    assert.ok(!center.includes(`, '${brand}', input.`), brand);
  }
  const tasks = read('src/app/components/leads/LeadPortalHighLevelTasks.tsx');
  assert.ok(tasks.includes('Connected CRM tasks'));
  assert.ok(tasks.includes('fetchHighLevelLeadTasks(leadId)'));
  const inbox = read('src/app/routes/Inbox.tsx');
  assert.ok(!inbox.includes('Approve DocuSign'));
  assert.ok(inbox.includes('isContractApproval'));
});
