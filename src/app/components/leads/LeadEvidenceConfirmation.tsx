import { useEffect, useState } from 'react';
import { bridgeRequest } from '../../utils/runtimeBridge';
import { formatCurrency } from '../../utils/formatting';

type Revision = { id: string; recordedAt: string; actor?: string };
type Fact<T> =
  | { status: 'confirmed' | 'unresolved'; value: T; revision: Revision }
  | { status: 'missing' | 'unverified' | 'conflicting' };
type Authority = 'confirmed' | 'unresolved';
type Evidence = { leadId: string; askingPrice: Fact<number>; authority: Fact<Authority> };

function factLabel<T>(fact: Fact<T>, format: (value: T) => string) {
  if ('revision' in fact) {
    const { actor, recordedAt } = fact.revision;
    return [format(fact.value), actor, new Date(recordedAt).toLocaleString()]
      .filter(Boolean)
      .join(' · ');
  }
  return fact.status === 'missing' ? 'No saved confirmation' : 'Saved evidence needs review';
}

export function LeadEvidenceConfirmation({
  leadId,
  askingPrice,
}: {
  leadId: string;
  askingPrice: string;
}) {
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [authority, setAuthority] = useState<Authority | ''>('');
  const [pending, setPending] = useState<keyof Omit<Evidence, 'leadId'> | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const path = `/api/leads/${encodeURIComponent(leadId)}/review-evidence`;
  const price = Number(askingPrice);

  useEffect(() => {
    const controller = new AbortController();
    setEvidence(null);
    setError('');
    void bridgeRequest<{ evidence: Evidence }>({ path, signal: controller.signal })
      .then((result) => {
        if (result.evidence?.leadId !== leadId)
          throw new Error('The saved evidence belongs to a different lead. Reload this lead before continuing.');
        if (!controller.signal.aborted) setEvidence(result.evidence);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted)
          setError(cause instanceof Error ? cause.message : 'Could not load saved evidence.');
      });
    return () => controller.abort();
  }, [leadId, path, reload]);

  async function confirm(field: 'askingPrice' | 'authority', value: number | Authority) {
    if (!evidence || pending) return;
    const fact = evidence[field];
    setPending(field);
    setMessage('');
    setError('');
    try {
      const result = await bridgeRequest<{ evidence: Evidence }>({
        path,
        method: 'POST',
        body: { field, value, expectedRevision: 'revision' in fact ? fact.revision.id : null },
      });
      if (result.evidence?.leadId !== leadId)
        throw new Error('The saved evidence belongs to a different lead. Reload this lead before continuing.');
      setEvidence(result.evidence);
      setMessage(
        field === 'askingPrice' ? 'Asking price evidence saved.' : 'Decision-maker evidence saved.'
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the confirmation.');
    } finally {
      setPending(null);
    }
  }

  return (
    <section className="my-4 min-w-0 space-y-3 break-words" aria-label="Confirm evidence">
      <h3 className="font-semibold">Confirm evidence</h3>
      <p className="text-sm">
        Save verified facts for Ava and future Inbox handoffs. Profile edits can be saved
        separately.
      </p>
      {evidence ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-0 flex-1">
              <p className="font-medium">Asking price</p>
              <p className="text-sm">{factLabel(evidence.askingPrice, formatCurrency)}</p>
            </div>
            <button
              type="button"
              className="pbk-portal-secondary"
              disabled={!!pending || !Number.isSafeInteger(price) || price <= 0}
              onClick={() => void confirm('askingPrice', price)}
            >
              {pending === 'askingPrice'
                ? 'Saving…'
                : price > 0
                  ? `Confirm ${formatCurrency(price)}`
                  : 'Confirm asking price'}
            </button>
          </div>
          <div className="space-y-2">
            <p className="text-sm">
              {factLabel(evidence.authority, (value) =>
                value === 'confirmed'
                  ? 'Decision-maker confirmed'
                  : 'Decision-maker still to confirm'
              )}
            </p>
            <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-0 space-y-1">
                <span className="block text-sm font-medium">Decision-making authority</span>
                <select
                  className="pbk-portal-secondary max-w-full"
                  value={authority}
                  onChange={(event) => setAuthority(event.target.value as Authority | '')}
                >
                  <option value="">Choose a status</option>
                  <option value="confirmed">Confirmed</option>
                  <option value="unresolved">Still to confirm</option>
                </select>
              </label>
              <button
                type="button"
                className="pbk-portal-secondary"
                disabled={!!pending || !authority}
                onClick={() => {
                  if (authority) void confirm('authority', authority);
                }}
              >
                {pending === 'authority' ? 'Saving…' : 'Save authority evidence'}
              </button>
            </div>
          </div>
        </>
      ) : !error ? (
        <p role="status">Loading saved evidence…</p>
      ) : null}
      {message && <p role="status">{message}</p>}
      {error && (
        <div>
          <p role="alert">{error}</p>
          <button
            type="button"
            className="pbk-portal-secondary"
            onClick={() => setReload((value) => value + 1)}
          >
            Reload saved evidence
          </button>
        </div>
      )}
    </section>
  );
}
