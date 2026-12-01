import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCalendarProjection, calendarRange, localAppointmentInstant } from './calendar-projection.mjs';

const range = calendarRange('2026-11-30', '2026-12-07');
const start = '2026-12-03T18:00:00.000Z';
const end = '2026-12-03T18:30:00.000Z';
const leads = [{ id: 'l1', seller: { relationshipToProperty: 'owner' }, assignment: { assignedAgent: 'Ava' } }];
const appointment = { id: 'a1', leadId: 'l1', startTime: start, endTime: end, status: 'scheduled', email: 'private@example.invalid' };

test('validates a bounded local date window and timezone transitions', () => {
  assert.equal(calendarRange('2026-02-30', '2026-03-03'), null);
  assert.equal(calendarRange('2026-01-01', '2026-04-03'), null);
  assert.equal(localAppointmentInstant('2026-11-01T01:30', 'America/Los_Angeles'), null);
  assert.equal(localAppointmentInstant('2026-03-08T02:30', 'America/Los_Angeles'), null);
  assert.equal(localAppointmentInstant('2026-12-03T10:00', 'America/Los_Angeles'), start);
});

test('projects durable records without seed, PII fields, guessed roles or rehearsal busy time', () => {
  const rows = buildCalendarProjection({
    range,
    leads,
    appointments: [appointment, { ...appointment, id: 'appt-diane-review' }, { ...appointment, id: 'outside', startTime: '2027-01-01T18:00:00Z' }],
    handoffs: [{ id: 'f1', leadId: 'l1', time: '2026-12-03T10:00', zone: 'America/Los_Angeles', status: 'accepted', acceptedBy: 'PBK closer' }]
  }).items;
  assert.equal(rows.length, 2);
  const saved = rows.find((row) => row.id === 'appointment:a1');
  assert.deepEqual(saved.audiences, ['homeowners']);
  assert.equal(saved.status, 'needs-review');
  assert.equal(saved.busy, false);
  assert.ok(!JSON.stringify(rows).includes('private@example.invalid'));
  const handoff = rows.find((row) => row.kind === 'practice');
  assert.equal(handoff.status, 'practice');
  assert.deepEqual(handoff.audiences, ['homeowners', 'ava']);
  assert.equal(handoff.owner, 'PBK closer');
  assert.equal(handoff.busy, false);
});

test('detects verified overlaps across audiences, excludes back-to-back time and classifies only explicit roles', () => {
  const rows = buildCalendarProjection({
    range,
    leads: [...leads, { id: 'l2', contact: 'realtor' }, { id: 'unknown', participantRole: 'investor' }],
    appointments: [
      { ...appointment, status: 'confirmed', ownerId: 'closer', owner: 'Closer' },
      { ...appointment, id: 'a2', leadId: 'l2', status: 'confirmed', ownerId: 'closer' },
      { ...appointment, id: 'a3', status: 'confirmed', ownerId: 'closer', startTime: end, endTime: '2026-12-03T19:00:00Z' },
      { ...appointment, id: 'a4', leadId: 'unknown', status: 'confirmed', ownerId: 'another' }
    ]
  }).items;
  assert.deepEqual(rows.find((row) => row.id === 'appointment:a1').conflicts, ['appointment:a2']);
  assert.deepEqual(rows.find((row) => row.id === 'appointment:a3').conflicts, []);
  assert.deepEqual(rows.find((row) => row.id === 'appointment:a4').audiences, []);
});

test('recognizes persisted PBK appointment sources without promoting an unverified time', () => {
  const result = buildCalendarProjection({
    range, leads,
    appointments: [
      { ...appointment, id: 'ava', source: 'ava-assistant-chat' },
      { ...appointment, id: 'callback', source: 'call-floor-panel-undo' },
      { ...appointment, id: 'email', calendarEventStatus: 'created' },
      { ...appointment, id: 'synced', calendarEventStatus: 'confirmed', calendarProvider: 'google', calendarEventId: 'receipt' },
    ],
  });
  const byId = new Map(result.items.map((row) => [row.id, row]));
  assert.deepEqual(byId.get('appointment:ava').audiences, ['homeowners', 'ava']);
  assert.deepEqual(byId.get('appointment:callback').audiences, ['homeowners']);
  assert.equal(byId.get('appointment:callback').kind, 'follow-up');
  assert.equal(byId.get('appointment:email').status, 'needs-review');
  assert.equal(byId.get('appointment:synced').status, 'confirmed');
  assert.equal(byId.get('appointment:synced').busy, false);
  assert.equal(result.ownershipIncomplete, true);
});
