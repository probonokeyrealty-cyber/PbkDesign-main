import { createHash } from 'node:crypto';
import { calendarFeedLabels, localAppointmentInstant } from './calendar-projection.mjs';

const googleOrigin = 'https://www.googleapis.com';
const graphOrigin = 'https://graph.microsoft.com';
const calendlyOrigin = 'https://api.calendly.com';
const gmailOrigin = 'https://gmail.googleapis.com';
const pageLimit = 4;
const id = (source, parts) => source + ':' +
  createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32);
const string = (value) => typeof value === 'string' && value.trim();
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const utcTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/;
const absoluteTime = /T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;
const readScopes = {
  google: 'https://www.googleapis.com/auth/calendar.events.readonly',
  outlook: 'https://graph.microsoft.com/Calendars.ReadBasic',
  gmail: 'https://www.googleapis.com/auth/gmail.metadata',
};

export function loadCalendarFeedConfig(env = process.env) {
  return Object.fromEntries(Object.keys(calendarFeedLabels).flatMap((source) => {
    const raw = env['PBK_CALENDAR_' + source.toUpperCase() + '_READ_CONFIG'];
    if (!raw) return [];
    try {
      const config = JSON.parse(raw);
      if (!config || typeof config !== 'object' || Array.isArray(config)) return [[source, {}]];
      if (source !== 'calendly') delete config.token;
      return [[source, config]];
    } catch {
      return [[source, {}]];
    }
  }));
}

async function readCredential(source, settings, request, signal) {
  if (string(settings.token)) return settings.token;
  const scope = readScopes[source];
  if (!scope || !['clientId', 'clientSecret', 'refreshToken'].every((key) => string(settings[key]))) {
    throw new Error('Missing read-only authorization');
  }
  if (source === 'outlook' && !/^[a-z0-9][a-z0-9.-]{0,126}$/i.test(settings.tenant ?? '')) {
    throw new Error('Invalid Outlook tenant');
  }
  const authUrl = source === 'outlook'
    ? 'https://login.microsoftonline.com/' + settings.tenant + '/oauth2/v2.0/token'
    : 'https://oauth2.googleapis.com/token';
  const body = new URLSearchParams({
    grant_type: 'refresh_token', client_id: settings.clientId,
    client_secret: settings.clientSecret, refresh_token: settings.refreshToken,
  });
  if (source === 'outlook') body.set('scope', scope);
  const response = await request(authUrl, { method: 'POST', body, signal, redirect: 'error' });
  if (!response.ok) throw new Error('Calendar authorization failed');
  const data = await response.json();
  const normalizeScope = (value) => value.toLowerCase().replace(/^https:\/\/graph\.microsoft\.com\//, '');
  const scopes = string(data.scope) ? data.scope.split(/\s+/).map(normalizeScope) : [];
  const required = normalizeScope(scope);
  const identity = ['openid', 'profile', 'email', 'offline_access', 'user.read'];
  if (!string(data.access_token) || !scopes.includes(required) ||
      scopes.some((value) => value !== required && !identity.includes(value))) {
    throw new Error('Calendar requires a dedicated read-only grant');
  }
  return data.access_token;
}

function instant(value) {
  if (!string(value) || !absoluteTime.test(value)) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

function endpoint(origin, path, params = {}) {
  const url = new URL(path, origin);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url;
}

function readOnlyClient(request, credential, signal) {
  return async (url) => {
    const response = await request(url.href, {
      method: 'GET', redirect: 'error', signal,
      headers: { Authorization: 'Bearer ' + credential, Accept: 'application/json', Prefer: 'outlook.timezone="UTC"' },
    });
    if (!response.ok) throw Object.assign(new Error('Calendar source read failed'), { status: response.status });
    return response.json();
  };
}

async function pages(first, get, { records, next }) {
  const rows = [];
  let url = first;
  for (let page = 0; url && page < pageLimit; page++) {
    const data = await get(url);
    const batch = data[records];
    if (!Array.isArray(batch)) throw new Error('Invalid Calendar source response');
    rows.push(...batch);
    url = next(first, data);
  }
  return { rows, limited: Boolean(url) };
}

function nextToken(first, token, key) {
  if (!string(token)) return null;
  const url = new URL(first);
  url.searchParams.set(key, token);
  return url;
}

function staffOwner(config) {
  const ownerId = string(config.ownerId) || '';
  return {
    ownerId, owner: ownerId ? string(config.owner) || '' : '',
    audiences: ownerId && config.audience === 'ava' ? ['ava'] : [],
  };
}

function appointment(source, identifier, config, details) {
  return {
    id: id(source, identifier), title: details.busy ? 'Busy' : 'Calendar appointment',
    kind: 'appointment', status: 'confirmed', source, href: '',
    ...staffOwner(config), ...details,
  };
}

async function google(config, range, get) {
  const url = endpoint(googleOrigin, '/calendar/v3/calendars/' + encodeURIComponent(config.calendarId) + '/events', {
    timeMin: range.start, timeMax: range.end, singleEvents: 'true', showDeleted: 'false', maxResults: '250',
    fields: 'nextPageToken,timeZone,items(id,status,transparency,start,end)',
  });
  const { rows, limited } = await pages(url, get, {
    records: 'items', next: (first, data) => nextToken(first, data.nextPageToken, 'pageToken'),
  });
  const items = [];
  for (const row of rows) {
    if (!string(row.id) || row.status !== 'confirmed') continue;
    const startDate = datePattern.test(row.start?.date ?? '') ? row.start.date : undefined;
    const endDate = startDate && datePattern.test(row.end?.date ?? '') ? row.end.date : undefined;
    const start = startDate ? localAppointmentInstant(startDate + 'T00:00', config.zone) : instant(row.start?.dateTime);
    const end = endDate ? localAppointmentInstant(endDate + 'T00:00', config.zone) : instant(row.end?.dateTime);
    if (!start || !end || end <= start) continue;
    items.push(appointment('google', [config.calendarId, row.id], config, {
      start, end, startDate, endDate, busy: row.transparency !== 'transparent',
      mirrorKey: [config.calendarId, row.id],
    }));
  }
  return { items, limited };
}

async function calendly(config, range, get) {
  const lower = String(new Date(Date.parse(range.start) - 86400000).toISOString());
  const url = endpoint(calendlyOrigin, '/scheduled_events', {
    user: config.user, status: 'active', min_start_time: lower, max_start_time: range.end, count: '100',
  });
  const { rows, limited } = await pages(url, get, {
    records: 'collection', next: (first, data) => nextToken(first, data.pagination?.next_page_token, 'page_token'),
  });
  return {
    limited, items: rows.flatMap((row) => {
      const start = instant(row.start_time);
      const end = instant(row.end_time);
      if (!string(row.uri) || row.status !== 'active' || !start || !end || end <= start) return [];
      return [appointment('calendly', [config.user, row.uri], config, {
        start, end, busy: true,
        googleMirror: ['google', 'google_calendar'].includes(row.calendar_event?.kind) && config.mirrorGoogleCalendarId &&
          string(row.calendar_event.external_id) ? [config.mirrorGoogleCalendarId, row.calendar_event.external_id] : undefined,
      })];
    }),
  };
}

function graphNext(first, data) {
  if (!string(data['@odata.nextLink'])) return null;
  const next = new URL(data['@odata.nextLink']);
  if (next.origin !== first.origin || next.pathname !== first.pathname) throw new Error('Unexpected Calendar pagination URL');
  return next;
}

function outlookTime(date) {
  if (date?.timeZone === 'UTC' && utcTime.test(date?.dateTime ?? '')) return instant(date.dateTime + 'Z');
  return instant(date?.dateTime);
}

async function outlook(config, range, get) {
  const url = endpoint(graphOrigin, '/v1.0/me/calendars/' + encodeURIComponent(config.calendarId) + '/calendarView', {
    startDateTime: range.start, endDateTime: range.end, '$top': '100',
    '$select': 'id,start,end,isCancelled,showAs,isAllDay',
  });
  const { rows, limited } = await pages(url, get, { records: 'value', next: graphNext });
  return {
    limited, items: rows.flatMap((row) => {
      const start = outlookTime(row.start);
      const end = outlookTime(row.end);
      if (!string(row.id) || row.isCancelled || !start || !end || end <= start) return [];
      const formatter = new Intl.DateTimeFormat('en-CA', {
        timeZone: range.zone, year: 'numeric', month: '2-digit', day: '2-digit',
      });
      return [appointment('outlook', [config.calendarId, row.id], config, {
        start, end, busy: ['busy', 'oof', 'workingElsewhere'].includes(row.showAs),
        ...(row.isAllDay ? { startDate: formatter.format(new Date(start)), endDate: formatter.format(new Date(end)) } : {}),
      })];
    }),
  };
}

async function gmail(config, range, get) {
  const root = '/gmail/v1/users/me';
  const profile = await get(endpoint(gmailOrigin, root + '/profile'));
  if (profile.emailAddress?.toLowerCase() !== config.mailbox.toLowerCase()) throw new Error('Unexpected Gmail mailbox');
  const list = await get(endpoint(gmailOrigin, root + '/messages', { labelIds: config.labelId, maxResults: '24' }));
  const refs = list.messages ?? [];
  if (!Array.isArray(refs)) throw new Error('Invalid Gmail message list');
  let limited = Boolean(list.nextPageToken) || refs.length > 24;
  const items = [];
  for (let offset = 0; offset < Math.min(refs.length, 24); offset += 4) {
    const group = await Promise.all(refs.slice(offset, offset + 4).map(async ({ id }) => {
      if (!string(id)) return null;
      return get(endpoint(gmailOrigin, root + '/messages/' + encodeURIComponent(id), {
        format: 'metadata', fields: 'id,threadId,labelIds,internalDate',
      })).catch((error) => {
        if ([401, 403].includes(error.status)) throw error;
        limited = true;
        return null;
      });
    }));
    for (const row of group) {
      const received = Number(row?.internalDate);
      if (!string(row?.id) || !Array.isArray(row.labelIds) || !row.labelIds.includes(config.labelId) ||
          !(received >= Date.parse(range.start) && received < Date.parse(range.end))) continue;
      items.push({
        id: id('gmail', [config.mailbox, row.id]), source: 'gmail', title: 'Scheduling email to review',
        kind: 'follow-up', status: 'needs-review', start: null, end: null, busy: false,
        ...staffOwner(config), href: '/inbox',
      });
    }
  }
  return { items, limited };
}

const readers = {
  google: { keys: ['calendarId', 'zone'], read: google },
  calendly: { keys: ['user'], read: calendly },
  outlook: { keys: ['calendarId'], read: outlook },
  gmail: { keys: ['mailbox', 'labelId'], read: gmail },
};

export async function readCalendarFeeds(range, { config, request = fetch } = {}) {
  return Promise.all(Object.entries(readers).map(async ([id, reader]) => {
    const source = { id, label: calendarFeedLabels[id] };
    const settings = config?.[id];
    if (!settings) return { ...source, status: 'disconnected', items: [] };
    try {
      if (!reader.keys.every((key) => string(settings[key]))) throw new Error('Incomplete source settings');
      if (id === 'calendly' && !/^https:\/\/api\.calendly\.com\/users\/[\w-]+$/.test(settings.user)) throw new Error('Invalid Calendly user URI');
      if (id === 'gmail' && !/^Label_\d+$/.test(settings.labelId)) throw new Error('Gmail requires a dedicated scheduling label');
      if (id === 'google') new Intl.DateTimeFormat('en-US', { timeZone: settings.zone });
      const signal = AbortSignal.timeout(6500);
      const credential = await readCredential(id, settings, request, signal);
      const get = readOnlyClient(request, credential, signal);
      const { items, limited } = await reader.read(settings, range, get);
      return { ...source, status: limited ? 'limited' : 'available', items };
    } catch {
      return { ...source, status: 'unavailable', items: [] };
    }
  }));
}
