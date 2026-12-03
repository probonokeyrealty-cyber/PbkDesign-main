import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/app/routes/Leads.tsx', import.meta.url), 'utf8');
const ast = ts.createSourceFile('Leads.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const component = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'Leads');
assert(component?.body);
const declarations = component.body.statements.flatMap(node =>
  ts.isVariableStatement(node) ? [...node.declarationList.declarations] : []);
function compile(name, bindings) {
  const declaration = declarations.find(node => node.name.getText(ast) === name);
  assert(declaration?.initializer);
  const code = ts.transpileModule(`const action = ${declaration.initializer.getText(ast)};`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return new Function(...Object.keys(bindings), `${code}\nreturn action;`)(...Object.values(bindings));
}

function fixture() {
  let started = false, open = false, draft = {}, analyzer = { sellerName: 'Sample Analyzer', propertyAddress: '1 Sample Lane' };
  let seeds = 0, mode = 'success', requests = 0, holdRefresh = false, finishRefresh;
  const leadActionLockRef = { current: false };
  const saved = { id: 'sample-created', leadId: 'sample-created' };
  const bindings = () => ({
    newLeadDraftStarted: started, newLeadForm: draft,
    useCallback: callback => callback, leadActionLockRef,
    seedNewLeadFromAnalyzer: () => { seeds++; return { ...analyzer }; },
    setNewLeadDraftStarted: value => { started = value; },
    setNewLeadForm: value => { draft = value; },
    setNewLeadOpen: value => { open = value; },
    setNewLeadStatus() {},
    beginLeadAction: () => { if (leadActionLockRef.current) return false; leadActionLockRef.current = true; return true; },
    endLeadAction: () => { leadActionLockRef.current = false; },
    buildNewLeadPayload: value => value,
    createLeadRequest: async () => { requests++; if (mode === 'error') throw Error('Synthetic request failure'); return saved; },
    unwrapLeadResponse: value => value, getLeadId: value => value.leadId,
    setLeadRoster() {}, upsertVisibleLead() {}, setLeadDetail() {}, setSelectedLeadId() {},
    setLeadQuery() {}, setLeadFilter() {}, setLeadPage() {}, setDetailStatus() {},
    window: { dispatchEvent() {} }, CustomEvent, showUiToast() {}, getSellerName: () => 'Sample seller',
    refresh: async () => holdRefresh ? new Promise(resolve => { finishRefresh = resolve; }) : null,
    loadLeadRoster: async () => null, navigate() {},
  });
  return {
    open: () => compile('openNewLeadModal', bindings())(),
    close: () => { open = false; },
    create: () => compile('createLead', bindings())(),
    edit: patch => { draft = { ...draft, ...patch }; },
    analyzer: value => { analyzer = value; }, fail: () => { mode = 'error'; },
    holdRefresh: () => { holdRefresh = true; }, finishRefresh: () => finishRefresh(null),
    state: () => ({ started, open, draft, seeds, requests, busy: leadActionLockRef.current }),
  };
}

test('closing and reopening intake preserves exact manual fields rather than reseeding', () => {
  const f = fixture();
  f.open();
  const manual = { sellerName: '  Sample manual seller  ', sellerNotes: 'Keep this line.\n  And this spacing.  ', city: 'Sample City', zip: '90210' };
  f.edit(manual);
  const expected = { ...f.state().draft };
  f.close();
  f.analyzer({ sellerName: 'Different Analyzer seed', propertyAddress: '99 Other Sample Road' });
  f.open();
  assert.deepEqual(f.state().draft, expected);
  assert.equal(f.state().started, true);
  assert.equal(f.state().open, true);
  assert.equal(f.state().seeds, 1);
  assert.equal(f.state().requests, 0);
});

test('only confirmed creation releases the current draft before a fresh intake', async () => {
  const f = fixture();
  f.open();
  f.edit({ sellerName: 'Submitted sample seller' });
  assert.equal(f.state().started, true);
  await f.create();
  assert.equal(f.state().started, false);
  assert.equal(f.state().open, false);
  f.analyzer({ sellerName: 'Next sample seller', propertyAddress: '2 Next Sample Road' });
  f.open();
  assert.equal(f.state().open, false, 'The old view must stay locked until it exits');
  assert.equal(f.state().seeds, 1);
  const nextView = fixture();
  nextView.analyzer({ sellerName: 'Next sample seller', propertyAddress: '2 Next Sample Road' });
  nextView.open();
  assert.equal(nextView.state().draft.sellerName, 'Next sample seller');
  assert.equal(f.state().requests, 1);
});

test('failed creation leaves the same draft available after closing and reopening', async () => {
  const f = fixture();
  f.open();
  f.edit({ sellerNotes: 'Keep after a request failure.' });
  const expected = { ...f.state().draft };
  f.fail();
  await f.create();
  f.close();
  f.open();
  assert.deepEqual(f.state().draft, expected);
  assert.equal(f.state().started, true);
  assert.equal(f.state().requests, 1);
});

test('incomplete intake cannot submit or abandon its draft', async () => {
  const f = fixture();
  f.open();
  f.edit({ sellerName: '' });
  await f.create();
  assert.equal(f.state().requests, 0);
  assert.equal(f.state().started, true);
});

test('temporarily closed intake exposes a boolean unsaved-work marker to the shared guard', () => {
  let surface;
  const visit = node => {
    if (ts.isJsxOpeningElement(node) && node.attributes.properties.some(attribute =>
      ts.isJsxAttribute(attribute) && attribute.name.getText(ast) === 'className' &&
      attribute.initializer && ts.isStringLiteral(attribute.initializer) && attribute.initializer.text === 'pbk-leads-surface')) surface = node;
    ts.forEachChild(node, visit);
  };
  visit(ast);
  const marker = surface?.attributes.properties.find(attribute =>
    ts.isJsxAttribute(attribute) && attribute.name.getText(ast) === 'data-pbk-unsaved-work');
  assert.equal(marker?.initializer?.expression?.getText(ast), 'newLeadDraftStarted');
});

test('new intake cannot start while the prior confirmed creation is still finishing', async () => {
  const f = fixture();
  f.open();
  f.holdRefresh();
  const creating = f.create();
  for (let i = 0; i < 10; i++) await Promise.resolve();
  assert.equal(f.state().busy, true);
  assert.equal(f.state().started, false);
  f.open();
  assert.equal(f.state().open, false);
  assert.equal(f.state().seeds, 1);
  f.finishRefresh();
  await creating;
  f.open();
  assert.equal(f.state().busy, true, 'Accepted navigation must retain the old view lock');
  assert.equal(f.state().seeds, 1);
});

test('the new-lead URL shortcut uses the same guarded draft initialization', () => {
  const effects = component.body.statements.filter(node => ts.isExpressionStatement(node) &&
    ts.isCallExpression(node.expression) && node.expression.expression.getText(ast) === 'useEffect');
  const effect = effects.find(node => node.getText(ast).includes("searchParams.get('new')"));
  assert.ok(effect);
  const callback = effect.expression.arguments[0].getText(ast);
  assert.ok(callback.includes('openNewLeadModal()'));
  assert.ok(!callback.includes('seedNewLeadFromAnalyzer()'));
});

test('intake fields and close controls are disabled during the existing action lifetime', () => {
  let body;
  const closers = [];
  const visit = node => {
    if (ts.isJsxOpeningElement(node)) {
      const properties = node.attributes.properties;
      const klass = properties.find(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(ast) === 'className');
      if (klass?.initializer && ts.isStringLiteral(klass.initializer) && klass.initializer.text.split(' ').includes('pbk-new-lead-fields')) body = node;
      const click = properties.find(attribute => ts.isJsxAttribute(attribute) && attribute.name.getText(ast) === 'onClick');
      if (click?.initializer?.getText(ast).includes('setNewLeadOpen(false)')) closers.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  const disabled = node => node?.attributes.properties.find(attribute =>
    ts.isJsxAttribute(attribute) && attribute.name.getText(ast) === 'disabled')?.initializer?.expression?.getText(ast);
  assert.equal(body?.tagName.getText(ast), 'fieldset');
  assert.equal(disabled(body), 'isLeadActionBusy');
  assert.equal(closers.length, 2);
  assert(closers.every(node => disabled(node) === 'isLeadActionBusy'));
});
