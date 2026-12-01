export const calendarZone = 'America/Los_Angeles';
export const calendarFeedLabels = {
  google: 'Google Calendar', calendly: 'Calendly', outlook: 'Outlook Calendar', gmail: 'Gmail scheduling email',
};
const dayMs = 86400000;
const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
const idPattern = /^[a-z0-9][a-z0-9._:-]{0,159}$/i;
const temporalInstant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i;
const formatterByZone = new Map();

// Use IANA zone rules. Reject ambiguous and nonexistent wall times instead of guessing.
export function localAppointmentInstant(local, zone) {
  if (typeof local !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local) ||
      typeof zone !== 'string' || !zone) return null;
  const nominal = Date.parse(local + 'Z');
  if (!Number.isFinite(nominal) || new Date(nominal).toISOString().slice(0, 16) !== local) return null;
  let formatter = formatterByZone.get(zone);
  try {
    if (!formatter) {
      formatter = new Intl.DateTimeFormat('sv-SE', {
        timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
      });
      if (formatterByZone.size < 64) formatterByZone.set(zone, formatter);
    }
  } catch {
    return null;
  }
  const wall = (instant) => formatter.format(instant).replace(' ', 'T');
  const offsets = new Set(
    [-dayMs, 0, dayMs].map((delta) => Date.parse(wall(nominal + delta) + 'Z') - nominal - delta)
  );
  const matches = [...offsets].map((offset) => nominal - offset).filter((value) => wall(value) === local);
  return matches.length === 1 ? new Date(matches[0]).toISOString() : null;
}

export function calendarRange(from, to) {
  if (!dayPattern.test(from ?? '') || !dayPattern.test(to ?? '')) return null;
  const span = Date.parse(to) - Date.parse(from);
  if (!(span > 0 && span <= 62 * dayMs)) return null;
  const start = localAppointmentInstant(from + 'T00:00', calendarZone);
  const end = localAppointmentInstant(to + 'T00:00', calendarZone);
  return start && end ? { from, to, start, end, zone: calendarZone } : null;
}

function readInstant(value, zone) {
  if (typeof value !== 'string') return null;
  if (!temporalInstant.test(value)) return localAppointmentInstant(value, zone);
  if (!calendarRangeDay(value.slice(0, 10))) return null;
  const millis = Date.parse(value);
  return Number.isFinite(millis) ? new Date(millis).toISOString() : null;
}

function calendarRangeDay(day) {
  const value = Date.parse(day);
  return Number.isFinite(value) && new Date(value).toISOString().slice(0, 10) === day;
}

const contactAudiences = new Map([
  ['owner', 'homeowners'], ['homeowner', 'homeowners'], ['seller', 'homeowners'],
  ['agent', 'realtors'], ['realtor', 'realtors'], ['broker', 'realtors'],
  ['investor', 'investors'], ['buyer', 'investors'], ['jv-partner', 'jv-partners'],
]);
const leadUrl = (id) => idPattern.test(id ?? '') ? '/leads/' + encodeURIComponent(id) : '';
const compact = (value) => typeof value === 'string' ? value.trim().slice(0, 120) : '';

export function buildCalendarProjection({
  range, appointments = [], leads = [], handoffs = [], campaigns = [], messages = [],
  feeds = [], practiceAvailable = true, practiceLimited = false, now = new Date()
}) {
  const byLead = new Map(leads.map((lead) => [lead.leadId || lead.id, lead]));
  const items = new Map();
  const add = (item) => {
    const inRange = item.start && item.start < range.end &&
      (item.end ? item.end > range.start : item.start >= range.start);
    if (!inRange && (item.start || item.status !== 'needs-review') &&
        !(item.kind === 'follow-up' && item.start < now.toISOString())) return;
    if (!items.has(item.id)) items.set(item.id, { ...item, conflicts: [] });
  };
  const forLead = (leadId, ava = false) => {
    const lead = byLead.get(leadId);
    const relationship = lead?.seller?.relationshipToProperty ||
      (typeof lead?.contact === 'string' ? lead.contact : lead?.contact?.type);
    const audience = contactAudiences.get(relationship);
    return [...(audience ? [audience] : []), ...(ava ? ['ava'] : [])];
  };

  const savedGoogleMirrors = new Map();
  for (const appointment of appointments) {
    if (!idPattern.test(appointment.id ?? '') || appointment.id === 'appt-diane-review' ||
        appointment.simulation === true || appointment.isDemo === true || appointment.synthetic === true ||
        /^pbk-qa-|^lead-pbk-(?:live-proof|qa)-/i.test(appointment.leadId ?? '')) continue;
    const start = readInstant(appointment.startTime, appointment.timezone);
    const candidateEnd = readInstant(appointment.endTime, appointment.timezone);
    const end = candidateEnd && start && candidateEnd > start ? candidateEnd : null;
    const savedStatus = appointment.status;
    const confirmed = savedStatus === 'confirmed' || (savedStatus === 'scheduled' &&
      Boolean(appointment.calendarProvider && appointment.calendarEventId) &&
        ['created', 'confirmed'].includes(appointment.calendarEventStatus));
    const ava = ['agent-console', 'ava-assistant-chat'].includes(appointment.source);
    const followUp = (ava || ['call-floor-panel', 'call-floor-panel-undo'].includes(appointment.source)) && !confirmed;
    const status = ['cancelled', 'no-show', 'completed', 'proposed', 'rescheduled'].includes(savedStatus)
      ? savedStatus
      : savedStatus === 'canceled' ? 'cancelled'
      : start && confirmed ? 'confirmed'
      : start && followUp ? 'scheduled' : 'needs-review';
    const source = ava ? 'ava' : 'pbk';
    const ownerId = compact(appointment.ownerId);
    add({
      id: 'appointment:' + appointment.id,
      title: followUp ? 'Lead callback' : 'Lead appointment',
      kind: followUp ? 'follow-up' : 'appointment', source, start, end, status,
      owner: ownerId ? compact(appointment.owner) : '',
      ownerId,
      busy: status === 'confirmed' && Boolean(ownerId && end) && appointment.busy !== false,
      audiences: forLead(appointment.leadId, ava), href: leadUrl(appointment.leadId),
    });
    if (confirmed && start && end && ownerId && appointment.calendarProvider === 'google' &&
        appointment.calendarId && appointment.calendarEventId &&
        items.has('appointment:' + appointment.id)) {
      const mirror = JSON.stringify([[appointment.calendarId, appointment.calendarEventId], start, end, ownerId]);
      savedGoogleMirrors.set(mirror, items.get('appointment:' + appointment.id));
    }
  }

  for (const handoff of handoffs) {
    const start = localAppointmentInstant(handoff.time, handoff.zone);
    if (!idPattern.test(handoff.id ?? '') || !start) continue;
    add({
      id: 'handoff:' + handoff.id, title: 'Simulated appointment', kind: 'practice', source: 'ava',
      start, end: null, status: 'practice', busy: false,
      owner: handoff.status === 'accepted' ? compact(handoff.acceptedBy) || 'Closer' : 'Ava',
      handoffStatus: handoff.status,
      audiences: forLead(handoff.leadId, true),
      href: '/inbox?setterHandoff=' + encodeURIComponent(handoff.id) + '#inbox-setter-handoffs',
    });
  }

  for (const campaign of campaigns) {
    const start = readInstant(campaign.schedule?.firstSendAt);
    if (!start || !idPattern.test(campaign.id ?? '') || campaign.approvalStatus !== 'approved' ||
        campaign.status !== 'pending' || campaign.pendingAction !== 'start_campaign') continue;
    add({
      id: 'campaign:' + campaign.id, title: compact(campaign.name) || 'Campaign start', kind: 'milestone',
      source: 'pbk', start, end: null, status: 'scheduled', busy: false, audiences: [], href: '/campaigns',
    });
  }

  for (const message of messages) {
    const start = readInstant(message.scheduledFor || message.sendAt);
    if (!start || !idPattern.test(message.id ?? '') || message.status !== 'scheduled' ||
        message.approvalStatus !== 'approved') continue;
    add({
      id: 'message:' + message.id, title: 'Scheduled Inbox follow-up', kind: 'follow-up',
      source: 'pbk', start, end: null, status: 'scheduled', busy: false,
      audiences: forLead(message.leadId), href: '/inbox',
    });
  }

  const googleMirrors = new Map();
  const external = feeds.flatMap((feed) => feed.items);
  for (const { mirrorKey, googleMirror, ...item } of external) {
    const key = (eventId) => JSON.stringify([eventId, item.start, item.end, item.ownerId]);
    let duplicate;
    if (mirrorKey && item.ownerId) duplicate = savedGoogleMirrors.get(key(mirrorKey));
    if (googleMirror && item.ownerId) {
      const google = googleMirrors.get(key(googleMirror));
      if (google?.busy) duplicate = google;
    }
    if (duplicate && duplicate.busy === item.busy) {
      duplicate.sourceIds = [...new Set([...(duplicate.sourceIds || [duplicate.source]), item.source])];
      duplicate.audiences = [...new Set([...duplicate.audiences, ...item.audiences])];
      if (mirrorKey) googleMirrors.set(key(mirrorKey), duplicate);
      continue;
    }
    add(item);
    if (mirrorKey && item.ownerId && items.has(item.id)) googleMirrors.set(key(mirrorKey), items.get(item.id));
  }

  const sorted = [...items.values()].sort((a, b) =>
    (a.start || '').localeCompare(b.start || '') || a.id.localeCompare(b.id));
  const busyByOwner = new Map();
  const ownershipIncomplete = sorted.some((item) => item.status === 'confirmed' && (!item.ownerId || !item.end));
  for (const item of sorted) {
    if (!item.busy || !item.ownerId) continue;
    const open = (busyByOwner.get(item.ownerId) ?? []).filter((earlier) => earlier.end > item.start);
    for (const earlier of open) {
      earlier.conflicts.push(item.id);
      item.conflicts.push(earlier.id);
    }
    busyByOwner.set(item.ownerId, [...open, item]);
  }
  return {
    ownershipIncomplete,
    items: sorted.map(({ ownerId, ...item }) => item),
    sources: [
      { id: 'pbk', label: 'PBK workspace', status: 'available' },
      { id: 'ava', label: 'Ava schedule', status: !practiceAvailable ? 'unavailable' : practiceLimited ? 'limited' : 'available' },
      ...Object.entries(calendarFeedLabels).map(([id, label]) => ({
        id, label, status: feeds.find((source) => source.id === id)?.status || 'disconnected',
      })),
    ],
  };
}
