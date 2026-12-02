import assert from 'node:assert/strict';
import test from 'node:test';
import { readHighLevelLeadTasks } from './highlevel-lead-tasks.mjs';

const opportunityLink = {
  leadId: 'lead-one', opportunityId: 'property-one', pipelineId: 'seller-pipeline', locationId: 'staff-location',
};
const options = {
  token: 'fixture',
  locationId: 'staff-location',
  bindings: '{"lead-one":"matched-contact","lead-two":"matched-contact"}',
  taskBindings: '{"property-one":["later","first","done"],"property-two":["other-property"]}',
  opportunityLink,
  async readOpportunity(id) {
    return { id, pipelineId: 'seller-pipeline', locationId: 'staff-location', contactId: 'matched-contact' };
  },
};

test('two opportunities on the same contact only see their own open tasks', async () => {
  const fetchTasks = async (url, request) => {
      assert.equal(url, 'https://services.leadconnectorhq.com/contacts/matched-contact/tasks');
      assert.equal(request.method, 'GET');
      assert.equal(request.redirect, 'error');
      return Response.json({ tasks: [
        { id: 'later', contactId: 'matched-contact', title: 'Later', completed: false, body: 'Private notes' },
        { id: 'first', contactId: 'matched-contact', title: 'Confirm inputs', completed: false, assignedTo: 'staff', dueDate: '2026-11-26T00:00:00Z' },
        { id: 'done', contactId: 'matched-contact', title: 'Done', completed: true },
        { id: 'other-property', contactId: 'matched-contact', title: 'Other unit', completed: false },
        { id: 'unbound', contactId: 'matched-contact', title: 'Contact-level task', completed: false },
      ] });
  };
  const result = await readHighLevelLeadTasks('lead-one', { ...options, fetchTasks });
  assert.equal(result.status, 'ready');
  assert.equal(result.writeMode, 'read_only');
  assert.deepEqual(result.tasks, [
    { id: 'first', title: 'Confirm inputs', dueAt: '2026-11-26T00:00:00.000Z', assigned: true },
    { id: 'later', title: 'Later', dueAt: null, assigned: false },
  ]);
  const second = await readHighLevelLeadTasks('lead-two', {
    ...options, opportunityLink: { ...opportunityLink, leadId: 'lead-two', opportunityId: 'property-two' }, fetchTasks,
  });
  assert.deepEqual(second.tasks.map((task) => task.id), ['other-property']);
});

test('a link saved for a different lead never sends a provider read', async () => {
  let reads = 0;
  const result = await readHighLevelLeadTasks('lead-one', {
    ...options,
    opportunityLink: { ...opportunityLink, leadId: 'lead-two', opportunityId: 'property-two' },
    async readOpportunity(id) { reads++; return options.readOpportunity(id); },
    async fetchTasks() { reads++; return Response.json({ tasks: [] }); },
  });
  assert.equal(result.status, 'unmatched');
  assert.equal(reads, 0);
});

test('unmatched and misconfigured leads never request provider data', async () => {
  const fetchTasks = () => assert.fail('Unexpected provider request');
  assert.equal((await readHighLevelLeadTasks('lead-three', { ...options, fetchTasks })).status, 'unmatched');
  assert.equal((await readHighLevelLeadTasks('lead-one', { ...options, opportunityLink: undefined, fetchTasks })).status, 'unmatched');
  assert.equal((await readHighLevelLeadTasks('lead-one', { ...options, bindings: '[', fetchTasks })).status, 'not_configured');
});

test('never reads tasks for a returned opportunity with a different identity', async () => {
  for (const mismatch of [{ id: 'wrong' }, { contactId: 'wrong' }, { locationId: 'wrong' }, { pipelineId: 'wrong' }]) {
    let taskReads = 0;
    const result = await readHighLevelLeadTasks('lead-one', {
      ...options,
      async readOpportunity(id) { return { ...await options.readOpportunity(id), ...mismatch }; },
      async fetchTasks() { taskReads++; },
    });
    assert.equal(result.status, 'unmatched');
    assert.equal(taskReads, 0);
  }
});

test('does not present an empty list when task bindings are missing, overlapping or stale', async () => {
  let taskReads = 0;
  const fetchTasks = async () => { taskReads++; return Response.json({ tasks: [] }); };
  for (const [taskBindings, expected] of [
    ['{}', 'tasks_unbound'],
    ['{"property-one":["same"],"property-two":["same"]}', 'not_configured'],
    ['{"property-one":["stale"]}', 'tasks_unbound'],
  ]) {
    const result = await readHighLevelLeadTasks('lead-one', { ...options, taskBindings, fetchTasks });
    assert.equal(result.status, expected);
    assert.equal(result.tasks, undefined);
  }
  assert.equal(taskReads, 1);
});

test('treats upstream errors and wrong-contact data as unavailable', async () => {
  for (const response of [
    new Response(null, { status: 401 }),
    Response.json({ tasks: [{ id: 'foreign', contactId: 'other', completed: false }] }),
  ]) {
    const result = await readHighLevelLeadTasks('lead-one', { ...options, fetchTasks: async () => response });
    assert.equal(result.status, 'unavailable');
    assert.equal(result.tasks, undefined);
  }
});
