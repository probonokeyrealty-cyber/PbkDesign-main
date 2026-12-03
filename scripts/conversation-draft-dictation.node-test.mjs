import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/app/components/inbox/ConversationComposer.tsx', import.meta.url), 'utf8');
const ast = ts.createSourceFile('composer.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const component = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'ScopedConversationComposer');
assert.ok(component);
const declarations = component.body.statements.flatMap(node => ts.isVariableStatement(node) ? [...node.declarationList.declarations] : []);
const start = declarations.find(node => node.name.getText(ast) === 'startListening').initializer;
const cleanup = component.body.statements.find(node => ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) &&
  node.expression.expression.getText(ast) === 'useEffect' && node.expression.arguments[0].getText(ast).includes('mounted.current = true')).expression.arguments[0];
const compile = (node, bindings) => {
  const js = ts.transpileModule(`const run = ${node.getText(ast)};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return new Function(...Object.keys(bindings), `${js}\nreturn run;`)(...Object.values(bindings));
};

function fixture() {
  let body = 'Original draft', revision = 1;
  const recognitionRef = { current: null }, mounted = { current: true };
  const event = transcript => ({ results: [[{ transcript }]] });
  class FakeRecognition {
    start() { this.onstart?.(); }
    stop() { this.onresult?.(event('Late stop transcript')); }
  }
  const store = { getSnapshot: () => ({ revision }) };
  const draftStoreRef = { current: store };
  const setBody = value => { body = value; revision++; };
  const bindings = { listening: false, recognitionRef, mounted, draftStoreRef, draftStore: store,
    speechRecognitionConstructor: () => FakeRecognition, setListening() {}, setBody, showUiToast() {} };
  const unmount = compile(cleanup, bindings)();
  compile(start, bindings)();
  return { recognitionRef, mounted, draftStoreRef, unmount, event, setBody, body: () => body };
}

test('unmount detaches recognition and ignores an already queued final transcript', () => {
  const f = fixture(), queued = f.recognitionRef.current.onresult;
  f.unmount();
  assert.equal(f.recognitionRef.current.onresult, null);
  queued(f.event('Queued after unmount'));
  assert.equal(f.body(), 'Original draft');
});

test('dictation cannot overwrite a newer manual edit or another active draft slot', () => {
  const edited = fixture();
  edited.setBody('Newer manual edit');
  edited.recognitionRef.current.onresult(edited.event('Stale transcript'));
  assert.equal(edited.body(), 'Newer manual edit');
  const switched = fixture();
  switched.draftStoreRef.current = {};
  switched.recognitionRef.current.onresult(switched.event('Wrong channel transcript'));
  assert.equal(switched.body(), 'Original draft');
});

test('current dictation can still replace its own interim result without sending', () => {
  const f = fixture();
  f.recognitionRef.current.onresult(f.event('First interim result'));
  assert.equal(f.body(), 'First interim result');
  f.recognitionRef.current.onresult(f.event('Final current result'));
  assert.equal(f.body(), 'Final current result');
});
