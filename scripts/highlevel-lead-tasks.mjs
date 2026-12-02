import { readGhlOpportunityStage } from './ghl-pipeline-sync.mjs';

const providerId = /^[a-zA-Z0-9_-]{1,128}$/;
const validId = (value) => typeof value === 'string' && providerId.test(value);

function readBindings(raw) {
  try {
    const parsed = JSON.parse(raw || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function readHighLevelLeadTasks(leadId, {
  token = process.env.PBK_HIGHLEVEL_READ_TOKEN,
  locationId = process.env.PBK_HIGHLEVEL_LOCATION_ID,
  bindings = process.env.PBK_HIGHLEVEL_LEAD_CONTACT_MAP,
  taskBindings = process.env.PBK_HIGHLEVEL_OPPORTUNITY_TASK_MAP,
  opportunityLink,
  readOpportunity = (id) => readGhlOpportunityStage(id, {
    token: process.env.PBK_GHL_PIPELINE_READ_TOKEN || token,
  }),
  fetchTasks = fetch,
} = {}) {
  const base = { leadId, source: 'highlevel', writeMode: 'read_only' };
  const contacts = readBindings(bindings);
  const opportunityTasks = readBindings(taskBindings);
  if (!token || !validId(locationId) || !contacts || !opportunityTasks) {
    return { ...base, status: 'not_configured' };
  }
  const contactId = Object.hasOwn(contacts, leadId) ? contacts[leadId] : null;
  if (!validId(contactId) || opportunityLink?.leadId !== leadId || !validId(opportunityLink.opportunityId) ||
      !validId(opportunityLink.pipelineId) || opportunityLink.locationId !== locationId) {
    return { ...base, status: 'unmatched' };
  }

  try {
    const { opportunityId, pipelineId } = opportunityLink;
    const opportunity = await readOpportunity(opportunityId);
    if (!opportunity) return { ...base, status: 'unavailable' };
    if (opportunity.id !== opportunityId || opportunity.locationId !== locationId ||
        opportunity.pipelineId !== pipelineId || opportunity.contactId !== contactId) {
      return { ...base, status: 'unmatched' };
    }
    const contactUrl = `https://app.gohighlevel.com/v2/location/${locationId}/contacts/detail/${contactId}`;
    const taskIds = Object.hasOwn(opportunityTasks, opportunityId) ? opportunityTasks[opportunityId] : null;
    if (taskIds === null) return { ...base, status: 'tasks_unbound', contactUrl };

    // HighLevel's contact task feed does not identify an opportunity. Use explicit task bindings.
    const allTaskIds = new Set();
    for (const [id, tasks] of Object.entries(opportunityTasks)) {
      if (!validId(id) || !Array.isArray(tasks)) return { ...base, status: 'not_configured' };
      for (const taskId of tasks) {
        if (!validId(taskId) || allTaskIds.has(taskId)) return { ...base, status: 'not_configured' };
        allTaskIds.add(taskId);
      }
    }
    const requested = new Set(taskIds);
    const response = await fetchTasks(
      `https://services.leadconnectorhq.com/contacts/${encodeURIComponent(contactId)}/tasks`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}`, Version: '2021-07-28', Accept: 'application/json' },
        signal: AbortSignal.timeout(4500),
        redirect: 'error',
      },
    );
    if (!response.ok) return { ...base, status: 'unavailable' };
    const { tasks } = await response.json();
    if (!Array.isArray(tasks)) return { ...base, status: 'unavailable' };

    const seen = new Set();
    const openTasks = [];
    for (const task of tasks) {
      if (!task || task.contactId !== contactId || typeof task.id !== 'string' ||
          !providerId.test(task.id) || seen.has(task.id) || typeof task.completed !== 'boolean') {
        return { ...base, status: 'unavailable' };
      }
      seen.add(task.id);
      if (!requested.has(task.id) || task.completed) continue;
      const due = typeof task.dueDate === 'string' ? Date.parse(task.dueDate) : NaN;
      openTasks.push({
        id: task.id,
        title: typeof task.title === 'string' ? task.title.trim().slice(0, 200) : '',
        dueAt: Number.isFinite(due) ? new Date(due).toISOString() : null,
        assigned: Boolean(task.assignedTo),
      });
    }
    if (taskIds.some((id) => !seen.has(id))) return { ...base, status: 'tasks_unbound', contactUrl };
    openTasks.sort((a, b) => (a.dueAt || 'z').localeCompare(b.dueAt || 'z'));
    return {
      ...base, status: 'ready', checkedAt: new Date().toISOString(), tasks: openTasks,
      contactUrl,
    };
  } catch {
    return { ...base, status: 'unavailable' };
  }
}
