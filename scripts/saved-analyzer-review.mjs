import { analyzerContextGapMessages, hashAnalyzerContext, resolveAgentContext } from './agent-context-resolver.mjs';
import { readAvaSavedLeadReviewId } from './ava-assistant-chat.mjs';
import { AnalyzerClaimError, sealAnalyzerContext, buildAnalyzerClaims, verifyAnalyzerClaims,
  renderAnalyzerClaims, buildAnalyzerVerification } from './analyzer-claim-verification.mjs';

const messages = {
  access_restricted: 'Sign in to the PBK staff workspace to review saved Analyzer evidence.',
  disabled: 'Saved Analyzer review is not enabled for this workspace.',
  lead_required: 'Open a saved lead in Ava Chat, then ask me to review its saved Analyzer evidence.',
  snapshot_unavailable: 'I could not record the saved evidence references. Try the review again shortly.',
  verification_unavailable: 'I could not finish checking the saved evidence. Try the review again shortly.',
  verification_failed: 'The saved evidence did not pass its checks. Review the saved Analyzer evidence before using its figures.',
};
const failure = (status, answer = messages[status], gaps = []) => ({ status, answer, snapshot: null, verification: null, artifactRefs: [], gaps });

export async function reviewSavedAnalyzer({ staffScope, enabled, leadId, asOf, signal } = {},
  { store, measure = (_stage, fn) => fn(), now } = {}) {
  signal?.throwIfAborted();
  if (staffScope?.workspaceId !== 'pbk' || staffScope.canViewLeads !== true) return failure('access_restricted');
  if (!enabled) return failure('disabled');
  const canonicalLeadId = readAvaSavedLeadReviewId(leadId);
  if (!canonicalLeadId) return failure('lead_required');
  const context = await measure('analyzer_context_read', () => resolveAgentContext({ staffScope,
    leadId: canonicalLeadId, surface: 'analyzer', asOf }, store));
  signal?.throwIfAborted();
  if (context.status === 'unavailable') {
    return failure('unavailable', analyzerContextGapMessages(context).join('\n\n'), context.gaps);
  }
  let rendered, verification, expected;
  try {
    const sealed = sealAnalyzerContext(context, { expectedScope: { workspaceId: 'pbk', leadId: canonicalLeadId, surface: 'analyzer' }, signal, now });
    const verified = verifyAnalyzerClaims(sealed, buildAnalyzerClaims(sealed));
    rendered = renderAnalyzerClaims(verified);
    expected = { contextId: context.contextId, contextHash: hashAnalyzerContext(context) };
    verification = buildAnalyzerVerification(verified, expected);
  } catch (error) {
    signal?.throwIfAborted();
    return failure(error instanceof AnalyzerClaimError && error.code !== 'budget' ? 'verification_failed' : 'verification_unavailable');
  }
  signal?.throwIfAborted();
  let snapshot;
  try {
    snapshot = await measure('analyzer_context_snapshot', () => store.recordSnapshot(context));
    signal?.throwIfAborted();
    if (snapshot?.contextId !== expected.contextId || snapshot?.contextHash !== expected.contextHash) return failure('snapshot_unavailable');
  } catch {
    signal?.throwIfAborted();
    return failure('snapshot_unavailable');
  }
  signal?.throwIfAborted();
  return { status: verification.status === 'partial' ? 'partial' : context.status, answer: rendered.answer, snapshot: { ...expected },
    verification, artifactRefs: rendered.artifactRefs, gaps: context.gaps };
}
