import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const compiled = await build({
  stdin: {
    contents: `export { PbkDataSource } from './src/components/pbk/index.tsx';
      export { Sidebar, SHELL_NAV_ITEMS } from './src/app/shell/Sidebar.tsx';
      export { leadSmartLists, readLeadSmartList, matchesLeadSmartList } from './src/app/utils/leadSmartLists.ts';
      export { createElement } from 'react';
      export { renderToStaticMarkup } from 'react-dom/server';
      export { StaticRouter } from 'react-router';`,
    resolveDir: process.cwd(), loader: 'tsx',
  },
  bundle: true, write: false, platform: 'node', format: 'cjs',
  packages: 'external', define: { 'import.meta.env': '{}' }, jsx: 'automatic',
});
// Keep package resolution rooted in the repository, without writing a bundle.
const require = createRequire(import.meta.url);
const module = { exports: {} };
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(require, module, module.exports);
const { PbkDataSource, SHELL_NAV_ITEMS, Sidebar, leadSmartLists, readLeadSmartList, matchesLeadSmartList,
  createElement: h, renderToStaticMarkup: render, StaticRouter } = module.exports;

test('business navigation keeps existing destinations and allows AI agents', () => {
  for (const [to, label] of [['/fleet', 'AI agents'], ['/memory', 'Team knowledge'], ['/skills', 'Playbooks']]) {
    assert.equal(SHELL_NAV_ITEMS.find(item => item.to === to)?.label, label);
    assert.ok(read('src/app/shell/FavoritesBar.tsx').includes(`'${to}': '${label}'`));
  }
  const html = render(h(StaticRouter, { location: '/' }, h(Sidebar, { collapsed: false, onToggleRail() {} })));
  assert.match(html, /Team knowledge/);
  assert.match(html, /<summary>Source details<\/summary>/);
  assert.doesNotMatch(html, />Agent Fleet<|>Skill Studio<|>Memory</);
});

test('source evidence is available in a closed native disclosure, not a success claim', () => {
  const html = render(h(PbkDataSource, { endpoint: 'GET /api/leads', status: 'ships', note: 'fixture source' }));
  assert.match(html, /^<details[^>]*>/);
  assert.doesNotMatch(html, /<details[^>]*\sopen(?:=|\s|>)/);
  assert.match(html, /<summary>Source details<\/summary>/);
  assert.match(html, /GET \/api\/leads/);
  assert.doesNotMatch(html, />ships<|>Connected<|>Saved<|>Delivered</);
  const pending = render(h(PbkDataSource, { endpoint: 'POST /fixture', status: 'needs-wiring' }));
  assert.match(pending, /<summary>Source details: setup needed<\/summary>/);
  const inline = render(h(PbkDataSource, { endpoint: 'GET /fixture', status: 'ships', disclosure: false }));
  assert.match(inline, /^<div/);
  assert.doesNotMatch(inline, /<details/);
});

test('plain-language restoration retains audience and Ava filters without rewriting lead records', () => {
  const realtor = {
    id: 'fixture-row', leadId: 'fixture-canonical', participantRole: 'real_estate_agent',
    seller: { relationshipToProperty: 'Owner' }, assignment: { assignedAgent: 'Ava' },
  };
  const investor = {
    id: 'fixture-other', leadId: 'fixture-other', participantRole: 'investor', tags: ['JV partner'],
    assignment: { assignedAgent: 'Fixture Team' },
  };
  const before = structuredClone([realtor, investor]);
  assert.deepEqual(leadSmartLists.map(([id]) => id), ['all', 'realtors', 'investors', 'ava', 'jv-partners', 'homeowners']);
  for (const [list, match] of [['realtors', realtor], ['investors', investor], ['ava', realtor],
    ['jv-partners', investor], ['homeowners', realtor]]) {
    assert.equal(readLeadSmartList(list), list);
    assert.equal(matchesLeadSmartList(match, list), true, list);
    assert.equal(matchesLeadSmartList(match === realtor ? investor : realtor, list), false, list);
  }
  assert.equal(readLeadSmartList('unknown'), 'all');
  assert.equal(matchesLeadSmartList(realtor, 'all'), true);
  assert.deepEqual([realtor, investor], before);
  const leads = read('src/app/routes/Leads.tsx');
  assert.match(leads, /aria-labelledby="pbk-leads-smart-lists-label"/);
  assert.match(leads, /aria-label="Lead readiness"/);
  assert.match(leads, /\['all', 'Any status'\]/);
});

test('portaled lead previews retain saved next-step line breaks and label spacing', () => {
  const css = require('postcss').parse(read('src/styles/operator-workspace.css'));
  let sharedStyle = false;
  css.walkRules(rule => {
    if (!rule.selectors.includes('.pbk-lead-quick-preview-panel .pbk-lead-workflow-next')) return;
    const declarations = Object.fromEntries(rule.nodes.filter(node => node.type === 'decl')
      .map(node => [node.prop, node.value]));
    sharedStyle = declarations['white-space'] === 'pre-wrap' && declarations['column-gap'] === '7px';
  });
  assert.equal(sharedStyle, true, 'Quick preview must share the roster next-step text formatting');
});

test('lead and Inbox wording speaks to the team without changing identity or call evidence', () => {
  const portal = read('src/app/routes/LeadPortal.tsx');
  for (const old of ['Loading canonical seller record', 'This PATCH updates the shared bridge record', 'Editable human fields that save into the bridge BANT object']) {
    assert.ok(!portal.includes(old), old);
  }
  assert.match(portal, /Opening seller details/);
  assert.match(portal, /canonicalId !== savedLeadId/);
  assert.match(portal, /telnyx\.live === true/);
  assert.match(portal, /Simulation only; no live call was confirmed/);
  assert.match(portal, /This action cannot be undone/);
  const inbox = read('src/app/routes/UnifiedInbox.tsx');
  assert.ok(!inbox.includes('canonical conversation thread'));
  assert.match(inbox, /candidate\.leadId === requestedLeadId/);
  assert.match(read('src/app/routes/Leads.tsx'), /Lead details updated\./);
});

test('mobile navigation stays behind the open seller form', () => {
  assert.ok(/body:has\(\.pbk-lead-portal-edit\[data-state='open'\]\) \.pbk-mobile-shell-nav\s*\{\s*visibility: hidden;/.test(read('src/styles/pbk-components.css')));
});
