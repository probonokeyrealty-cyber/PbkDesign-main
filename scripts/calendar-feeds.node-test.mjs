import assert from 'node:assert/strict';
import test from 'node:test';
import { loadCalendarFeedConfig, readCalendarFeeds } from './calendar-feeds.mjs';
import { calendarRange, buildCalendarProjection } from './calendar-projection.mjs';

const range = calendarRange('2026-11-30', '2026-12-07');
const start = '2026-12-03T18:00:00Z';
const end = '2026-12-03T18:30:00Z';
const owner = { ownerId: 'ava', owner: 'Ava', audience: 'ava' };
const config = {
  google: { ...owner, calendarId: 'business@example.invalid', zone: range.zone, token: 'fixture' },
  calendly: { ...owner, user: 'https://api.calendly.com/users/fixture', token: 'fixture', mirrorGoogleCalendarId: 'business@example.invalid' },
  outlook: { ...owner, calendarId: 'fixture', token: 'fixture' },
  gmail: { ...owner, mailbox: 'business@example.invalid', labelId: 'Label_1', token: 'fixture' },
};

test('provider reads are bounded and omit private content, with verified calendar overlaps and nonblocking email', async () => {
  const calls = [];
  const request = async (url, init) => {
    url = new URL(url);
    calls.push([url, init.method]);
    if (url.hostname === 'www.googleapis.com') return Response.json({ items: [
      { id: 'g', status: 'confirmed', visibility: 'private', summary: 'secret title', start: { dateTime: start }, end: { dateTime: end } },
      { id: 'x', status: 'cancelled', start: { dateTime: start }, end: { dateTime: end } },
    ] });
    if (url.hostname === 'api.calendly.com') return Response.json({ collection: [
      { uri: 'https://api.calendly.com/scheduled_events/mirror', status: 'active', start_time: start, end_time: end, calendar_event: { kind: 'google', external_id: 'g' } },
    ] });
    if (url.hostname === 'graph.microsoft.com') return Response.json({ value: [
      { id: 'o', showAs: 'busy', sensitivity: 'private', subject: 'private subject', start: { dateTime: '2026-12-03T18:15:00', timeZone: 'UTC' }, end: { dateTime: '2026-12-03T18:45:00', timeZone: 'UTC' } }
    ] });
    if (url.pathname.endsWith('/profile')) return Response.json({ emailAddress: 'business@example.invalid' });
    if (url.pathname.endsWith('/messages')) return Response.json({ messages: [{ id: 'm' }] });
    return Response.json({ id: 'm', labelIds: ['Label_1'], internalDate: String(Date.parse(start)), snippet: 'private email' });
  };
  const feeds = await readCalendarFeeds(range, { config, request });
  const result = buildCalendarProjection({ range, feeds });
  assert.equal(result.sources.filter((entry) => entry.status === 'available').length, 6);
  const appointments = result.items.filter((item) => item.kind === 'appointment');
  assert.equal(appointments.length, 2);
  assert.ok(appointments.every((item) => item.conflicts.length === 1 && item.audiences.includes('ava')));
  assert.deepEqual(appointments[0].sourceIds, ['google', 'calendly']);
  const email = result.items.find((item) => item.source === 'gmail');
  assert.equal(email.status, 'needs-review');
  assert.equal(email.busy, false);
  assert.deepEqual(email.conflicts, []);
  assert.doesNotMatch(JSON.stringify(result), /private subject|secret title|private email|example\.invalid/);
  assert.ok(calls.every(([,method]) => method === 'GET'));
});

test('an unauthorized feed stays empty and does not stop other sources', async () => {
  const feeds = await readCalendarFeeds(range, {
    config: { google: config.google, outlook: config.outlook },
    request: async (url) => new URL(url).hostname === 'graph.microsoft.com'
      ? Response.json({ value: [] }) : new Response(null, { status: 401 }),
  });
  const result = buildCalendarProjection({ range, feeds });
  assert.equal(result.sources.find((source) => source.id === 'google').status, 'unavailable');
  assert.equal(result.sources.find((source) => source.id === 'outlook').status, 'available');
  assert.equal(result.items.length, 0);
});

test('rejects a broader OAuth grant before reading any calendar data', async () => {
  const calls = [];
  const settings = loadCalendarFeedConfig({
    PBK_CALENDAR_GOOGLE_READ_CONFIG: JSON.stringify({
      ...config.google, clientId: 'fixture', clientSecret: 'fixture', refreshToken: 'fixture',
    }),
  });
  const feeds = await readCalendarFeeds(range, {
    config: settings,
    request: async (url) => {
      calls.push(url);
      return Response.json({
        access_token: 'fixture',
        scope: 'https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/calendar.events',
      });
    },
  });
  assert.deepEqual(calls, ['https://oauth2.googleapis.com/token']);
  assert.equal(feeds.find((entry) => entry.id === 'google').status, 'unavailable');
});
