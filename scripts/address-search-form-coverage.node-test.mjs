import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const paths = {
  leads: '../src/app/routes/Leads.tsx',
  portal: '../src/app/routes/LeadPortal.tsx',
  inbox: '../src/app/components/inbox/NewConversationDialog.tsx',
};
const sources = Object.fromEntries(Object.entries(paths).map(([name, path]) => {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  return [name, ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)];
}));

function findAll(root, predicate) {
  const result = [];
  function visit(node) {
    if (predicate(node)) result.push(node);
    ts.forEachChild(node, visit);
  }
  visit(root);
  return result;
}

function attribute(node, name) {
  return node.attributes.properties.find((prop) => ts.isJsxAttribute(prop) && prop.name.text === name);
}

function expression(node, name) {
  return attribute(node, name)?.initializer?.expression;
}

function field(surface, value) {
  const nodes = findAll(sources[surface], (node) =>
    (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) &&
    expression(node, 'value')?.getText() === value);
  assert.equal(nodes.length, 1, `Expected exactly one ${value} input`);
  return nodes[0];
}

function picker(surface, value, disabled) {
  const node = field(surface, value);
  assert.equal(node.tagName.getText(), 'AddressSearchField', `${value} must use the shared picker`);
  const imports = findAll(sources[surface], ts.isImportDeclaration);
  assert.ok(imports.some((item) => item.moduleSpecifier.text.endsWith('/AddressSearchField') &&
    item.importClause?.namedBindings?.elements?.some((binding) => binding.name.text === 'AddressSearchField')));
  assert.equal(expression(node, 'disabled')?.getText(), disabled);
  assert.equal(attribute(node, 'aria-label')?.initializer?.text, 'Property address');
  return node;
}

function runHandler(node, name, value, state, setter, extra = {}) {
  const handler = expression(node, name);
  assert.ok(handler && ts.isArrowFunction(handler), `Missing inline ${name} handler`);
  const calls = findAll(handler, ts.isCallExpression).map((call) => call.expression.getText());
  assert.deepEqual(calls, [setter], `${name} must only update local draft state`);
  let next = state;
  let count = 0;
  const context = {
    ...extra,
    [setter]: (update) => {
      count += 1;
      assert.equal(typeof update, 'function', 'Use a functional setter, not a captured draft');
      next = update(next);
    },
    input: value,
  };
  const { outputText } = ts.transpileModule(`const handler = ${handler.getText()}; handler(input);`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  });
  vm.runInNewContext(outputText, context);
  assert.equal(count, 1, 'Apply the address in one atomic update');
  return next;
}

const address = { street: '123 Sample St', city: 'Columbus', state: 'OH', zip: '43215' };
const full = '123 Sample St, Columbus, OH 43215';

test('Leads new capture fills street/city/state/zip atomically and preserves other edits', () => {
  const node = picker('leads', 'newLeadForm.propertyAddress', 'isLeadActionBusy');
  const before = { propertyAddress: 'Old', city: '', state: '', zip: '', sellerName: 'Latest draft', notes: 'Keep', askingPrice: '190000' };
  const expected = { ...before, propertyAddress: address.street, city: address.city, state: address.state, zip: address.zip };
  const next = runHandler(node, 'onSelect', address, before, 'setNewLeadForm');
  assert.deepEqual({ ...next }, expected);
  assert.deepEqual(before, { ...expected, propertyAddress: 'Old', city: '', state: '', zip: '' });
  assert.deepEqual({ ...runHandler(node, 'onChange', 'Manual address', before, 'setNewLeadForm') }, {
    ...before, propertyAddress: 'Manual address',
  });
});

test('Leads quick edit uses default full-formatted selection without adding split fields', () => {
  const node = picker('leads', 'editForm.address', 'isLeadActionBusy');
  assert.equal(attribute(node, 'onSelect'), undefined, 'Default selection must flow through onChange(fullformatted)');
  const before = { address: 'Old', name: 'Latest seller', notes: 'Keep', lastOffer: '155000' };
  assert.deepEqual({ ...runHandler(node, 'onChange', full, before, 'setEditForm') }, { ...before, address: full });
  assert.equal(runHandler(node, 'onChange', full, null, 'setEditForm'), null);
});

test('LeadPortal fills split address fields atomically and disables during save', () => {
  const node = picker('portal', 'draft.address', "pendingAction === 'save'");
  assert.equal(expression(node, 'key')?.getText(), 'leadId', 'Remount the picker when the route lead changes');
  const before = { address: 'Old', city: '', state: '', zip: '', name: 'Latest seller', notes: 'Keep' };
  const identity = { draftLeadId: 'lead-a', currentLeadIdRef: { current: 'lead-a' } };
  assert.deepEqual({ ...runHandler(node, 'onSelect', address, before, 'setDraft', identity) }, {
    ...before, address: address.street, city: address.city, state: address.state, zip: address.zip,
  });
  assert.deepEqual({ ...runHandler(node, 'onChange', 'Manual address', before, 'setDraft', identity) }, {
    ...before, address: 'Manual address',
  });
  assert.equal(runHandler(node, 'onSelect', address, null, 'setDraft', identity), null);
});

test('LeadPortal ignores old picker callbacks after a lead switch or draft close', () => {
  const node = picker('portal', 'draft.address', "pendingAction === 'save'");
  const otherDraft = { address: 'Other property', name: 'Other seller' };
  const staleIdentity = { draftLeadId: 'lead-a', currentLeadIdRef: { current: 'lead-b' } };
  assert.equal(runHandler(node, 'onSelect', address, otherDraft, 'setDraft', staleIdentity), otherDraft);
  assert.equal(runHandler(node, 'onChange', full, otherDraft, 'setDraft', staleIdentity), otherDraft);
});

test('Inbox quick capture changes only the formatted address and disables while opening', () => {
  const node = picker('inbox', 'quickLeadDraft.address', 'opening');
  assert.equal(attribute(node, 'onSelect'), undefined);
  const before = { name: 'Latest seller', phone: 'fixture-phone', email: 'fixture@example.invalid', address: '' };
  assert.deepEqual({ ...runHandler(node, 'onChange', full, before, 'setQuickLeadDraft') }, { ...before, address: full });
  assert.equal(attribute(node, 'id')?.initializer?.text, 'new-conversation-quick-address');
  assert.equal(attribute(node, 'name')?.initializer?.text, 'propertyAddress');
  assert.equal(attribute(node, 'placeholder')?.initializer?.text, 'Optional for first message');
  assert.equal(attribute(node, 'autoComplete')?.initializer?.text, 'street-address');
});

test('Address pickers retain existing labels, classes, and form geography', () => {
  for (const value of ['newLeadForm.propertyAddress', 'editForm.address']) {
    const node = field('leads', value);
    assert.equal(expression(node, 'className')?.getText(), 'inputClass');
    assert.equal(node.parent.openingElement.tagName.getText(), 'Field');
    assert.equal(attribute(node.parent.openingElement, 'label')?.initializer?.text, 'Property address');
  }
  const newField = field('leads', 'newLeadForm.propertyAddress');
  assert.equal(attribute(newField, 'placeholder')?.initializer?.text, 'Property street address');
  assert.equal(attribute(newField.parent.openingElement, 'className')?.initializer?.text, 'col-span-full');
  for (const [surface, value] of [['portal', 'draft.address'], ['inbox', 'quickLeadDraft.address']]) {
    const node = field(surface, value);
    assert.equal(node.parent.openingElement.tagName.getText(), 'label');
    const span = node.parent.children.find((child) => ts.isJsxElement(child) && child.openingElement.tagName.getText() === 'span');
    assert.equal(span?.children.map((child) => child.getText()).join(''), 'Property address');
  }
});

test('Existing explicit save/create controls and pending gates remain in place', () => {
  const form = findAll(sources.leads, (node) => ts.isJsxOpeningElement(node) &&
    node.tagName.getText() === 'form' && expression(node, 'onSubmit')?.getText().includes('void createLead()'))[0];
  assert.ok(form, 'Keep createLead behind the explicit form submit');
  assert.ok(expression(form, 'onSubmit').getText().includes('event.preventDefault()'));
  assert.ok(findAll(form.parent, (node) => ts.isJsxOpeningElement(node) &&
    node.tagName.getText() === 'button' && attribute(node, 'type')?.initializer?.text === 'submit' &&
    expression(node, 'disabled')?.getText() === 'isLeadActionBusy').length);
  const controls = [
    ['leads', 'saveLead', 'isLeadActionBusy'],
    ['portal', 'saveLead', "pendingAction === 'save'"],
    ['inbox', 'createLeadAndOpenComposer', 'opening'],
  ];
  for (const [surface, handler, disabled] of controls) {
    const buttons = findAll(sources[surface], (node) => ts.isJsxOpeningElement(node) &&
      node.tagName.getText() === 'button' &&
      [handler, `() => void ${handler}()`].includes(expression(node, 'onClick')?.getText()));
    assert.ok(buttons.length > 0, `Keep explicit ${handler} control`);
    assert.ok(buttons.some((button) => expression(button, 'disabled')?.getText().includes(disabled)));
  }
});
