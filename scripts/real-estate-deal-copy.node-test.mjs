import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('call review notices use business language without claiming a calendar booking or email delivery', () => {
  const source = read('src/app/components/CallModeTab.tsx');
  for (const old of ['Call notes saved to the bridge.', 'bridge appointment queue',
    'Offer email handed to the bridge.', 'Provider send is approval-gated.',
    'No approval or Slack review was needed.']) assert.ok(!source.includes(old), old);
  assert.ok(source.includes('Call notes saved for your team.'));
  assert.ok(source.includes('A calendar booking has not been confirmed.'));
  assert.ok(source.includes('Check the lead timeline for send and delivery confirmation.'));
  assert.ok(source.includes('Offer email queued for approval.'));
  assert.ok(source.includes('if (response.ok === false)'));
  assert.ok(source.includes('[noteScope, deal.notes]'));
});

test('property review language keeps freshness and source limitations explicit', () => {
  const brief = read('src/app/components/leads/PropertyEvidenceBrief.tsx');
  assert.ok(!brief.includes('populated dataset'));
  assert.ok(!brief.includes('retained dataset'));
  assert.ok(brief.includes('available record section'));
  assert.ok(brief.includes('Oldest kept section captured'));
  assert.ok(brief.includes('Record captured'));
  assert.ok(brief.includes('reviewed comp'));
  assert.ok(brief.includes('Verify condition, source dates, and comp fit before underwriting.'));
  const listing = read('src/app/components/AnalyzerListingLookup.tsx');
  assert.ok(listing.includes('Saved listing photos'));
  assert.ok(!listing.includes('Saved listing snapshot'));
  assert.ok(listing.includes('condition and availability may have changed.'));
  assert.ok(listing.includes('Refresh does not replace the photos already saved to this lead.'));
});
