// Internal rehearsal records. This module has no calendar, CRM, or delivery integrations.
const table = 'public.pbk_setter_handoffs';
const columns = `id, lead_id AS "leadId", lead_name AS "leadName", appointment_time AS time,
  time_zone AS zone, participants, contact_plan AS "contactPlan", review_evidence AS "reviewEvidence", status,
  proposed_by AS "proposedBy", proposed_at AS "proposedAt",
  reviewed_by AS "reviewedBy", reviewed_at AS "reviewedAt",
  accepted_by AS "acceptedBy", accepted_at AS "acceptedAt"`;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const leadKey = /^[a-z0-9][a-z0-9._:-]{0,159}$/i;
const timeZones = new Set([
  'America/Los_Angeles',
  'America/Denver',
  'America/Phoenix',
  'America/Chicago',
  'America/New_York',
  'America/Anchorage',
  'Pacific/Honolulu',
]);

export function listCalendarHandoffs(db, { from, to }) {
  // The stored wall times can be on either side of the display-zone date boundary.
  const previousDay = new Date(Date.parse(from) - 86400000).toISOString().slice(0, 10);
  const nextDay = new Date(Date.parse(to) + 86400000).toISOString().slice(0, 10);
  return db.query(
    `SELECT id, lead_id AS "leadId", appointment_time AS time, time_zone AS zone,
       status, accepted_by AS "acceptedBy"
     FROM ${table}
     WHERE appointment_time >= $1 AND appointment_time < $2
     ORDER BY appointment_time, id LIMIT 401`,
    [previousDay, nextDay]
  );
}

export function ensureSetterHandoffSchema(db) {
  return db.query(`
    CREATE TABLE IF NOT EXISTS ${table} (
      id UUID PRIMARY KEY,
      lead_id TEXT NOT NULL,
      lead_name TEXT NOT NULL,
      appointment_time TEXT NOT NULL,
      time_zone TEXT NOT NULL,
      participants TEXT NOT NULL,
      contact_plan TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'reviewed', 'accepted')),
      proposed_by TEXT NOT NULL,
      proposed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      reviewed_by TEXT,
      reviewed_at TIMESTAMPTZ,
      accepted_by TEXT,
      accepted_at TIMESTAMPTZ
    );
    ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS review_evidence JSONB;
    ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON TABLE ${table} FROM PUBLIC;
    CREATE INDEX IF NOT EXISTS pbk_setter_handoffs_lead_idx
      ON ${table} (lead_id, proposed_at DESC);
    CREATE INDEX IF NOT EXISTS pbk_setter_handoffs_status_idx
      ON ${table} (status, proposed_at DESC);
  `);
}

function fail(status, error) {
  return { status, body: { ok: false, error } };
}

function success(body, status = 200) {
  return { status, body: { ok: true, ...body } };
}

function clean(value, limit) {
  const text = typeof value === 'string' ? value.trim() : '';
  return text.length <= limit && !/[\x00-\x1f\x7f]/.test(text) ? text : '';
}

function readProposal(body) {
  const { id, leadId, time, zone, agreement, simulation } = body;
  const leadName = clean(body.leadName, 160);
  const participants = clean(body.participants, 200);
  const contactPlan = clean(body.contactPlan, 200);
  if (
    simulation !== true ||
    agreement !== true ||
    typeof id !== 'string' ||
    !uuid.test(id) ||
    typeof leadId !== 'string' ||
    !leadKey.test(leadId) ||
    !leadName ||
    !participants ||
    !contactPlan ||
    !timeZones.has(zone) ||
    typeof time !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(time)
  ) {
    return null;
  }
  const date = new Date(time + ':00.000Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 16) !== time) return null;
  return { id, leadId, leadName, time, zone, participants, contactPlan };
}

async function readById(db, id) {
  const { rows } = await db.query(`SELECT ${columns} FROM ${table} WHERE id = $1`, [id]);
  return rows[0];
}

function replayProposal(handoff, proposal, actor) {
  if (!handoff || handoff.proposedBy !== actor
      || Object.entries(proposal).some(([key, value]) => handoff[key] !== value)) {
    return fail(409, 'This handoff ID already belongs to another proposal.');
  }
  return success({ handoff });
}

async function submit(db, body, actor, loadEvidence) {
  const proposal = readProposal(body);
  if (!proposal)
    return fail(400, 'Provide a valid simulated appointment and confirm seller agreement.');
  const { id, leadId, leadName, time, zone, participants, contactPlan } = proposal;
  const existing = await readById(db, id);
  if (existing) return replayProposal(existing, proposal, actor);
  const snapshot = await loadEvidence?.(leadId);
  if (snapshot?.status) return fail(snapshot.status, snapshot.error);
  const { rows } = await db.query(
    `
    INSERT INTO ${table}
      (id, lead_id, lead_name, appointment_time, time_zone, participants, contact_plan, proposed_by, review_evidence)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
    ON CONFLICT (id) DO NOTHING
    RETURNING ${columns}
  `,
    [id, leadId, leadName, time, zone, participants, contactPlan, actor,
      snapshot?.evidence ? JSON.stringify(snapshot.evidence) : null]
  );
  if (rows[0]) return success({ handoff: rows[0] }, 201);
  return replayProposal(await readById(db, id), proposal, actor);
}

async function decide(db, id, action, actor) {
  if (!['review', 'accept'].includes(action))
    return fail(400, 'Choose review or closer acceptance.');
  const reviewing = action === 'review';
  const from = reviewing ? 'proposed' : 'reviewed';
  const to = reviewing ? 'reviewed' : 'accepted';
  const audit = reviewing ? 'reviewed' : 'accepted';
  const { rows } = await db.query(
    `
    UPDATE ${table} SET status = $2, ${audit}_by = $3, ${audit}_at = NOW()
    WHERE id = $1 AND status = $4 RETURNING ${columns}
  `,
    [id, to, actor, from]
  );
  if (rows[0]) return success({ handoff: rows[0] });
  const handoff = await readById(db, id);
  if (!handoff) return fail(404, 'Appointment handoff not found.');
  if (handoff.status === to || (reviewing && handoff.status === 'accepted'))
    return success({ handoff });
  return fail(409, 'Record the staff review before accepting the closer handoff.');
}

export async function setterHandoffRequest(
  db,
  { method, session, id = '', leadId = '', body = {}, loadEvidence }
) {
  if (!session?.ok) return fail(401, 'PBK staff sign-in is required.');
  if (!db) return fail(503, 'Shared Inbox handoffs are temporarily unavailable.');
  if ((id && !uuid.test(id)) || (leadId && !leadKey.test(leadId)))
    return fail(400, 'Invalid handoff or lead ID.');
  const actor = clean(session.actor, 160) || 'PBK staff';
  if (method === 'GET' && !id) {
    const { rows } = leadId
      ? await db.query(
          `SELECT ${columns} FROM ${table} WHERE lead_id = $1 ORDER BY proposed_at DESC, id DESC LIMIT 1`,
          [leadId]
        )
      : await db.query(`SELECT ${columns} FROM ${table}
          ORDER BY (status = 'accepted'), proposed_at DESC, id DESC LIMIT 50`);
    return success({ handoffs: rows });
  }
  if (method === 'GET' && id) {
    const handoff = await readById(db, id);
    return handoff ? success({ handoff }) : fail(404, 'Appointment handoff not found.');
  }
  if (method === 'POST' && !id && body && typeof body === 'object') return submit(db, body, actor, loadEvidence);
  if (method === 'PATCH' && id) return decide(db, id, body?.action, actor);
  return fail(405, 'Unsupported handoff request.');
}
