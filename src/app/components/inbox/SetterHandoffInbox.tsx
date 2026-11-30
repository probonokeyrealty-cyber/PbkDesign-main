import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import {
  decideSetterHandoff,
  listSetterHandoffs,
  readSetterHandoff,
  type SetterHandoff,
} from '../../utils/setterHandoffs';

const statusLabels = {
  proposed: 'Awaiting staff review',
  reviewed: 'Ready for closer acceptance',
  accepted: 'Closer owns the next step',
};

export function SetterHandoffInbox() {
  const [params] = useSearchParams();
  const selected = params.get('setterHandoff') || '';
  const { hash } = useLocation();
  const section = useRef<HTMLElement>(null);
  const [handoffs, setHandoffs] = useState<SetterHandoff[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (hash !== '#inbox-setter-handoffs') return;
    const frame = requestAnimationFrame(() => {
      section.current?.focus({ preventScroll: true });
      section.current?.scrollIntoView({ block: 'start' });
    });
    return () => cancelAnimationFrame(frame);
  }, [hash, selected]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const load = selected
      ? readSetterHandoff(selected, controller.signal).then(({ handoff }) => [handoff])
      : listSetterHandoffs(undefined, controller.signal).then(({ handoffs }) => handoffs);
    void load
      .then((records) => {
        if (!controller.signal.aborted) setHandoffs(records);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setHandoffs([]);
          setError(
            'We couldn’t load the appointment handoffs. Select Refresh handoffs to try again.'
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [selected, refresh]);

  async function update(id: string, action: 'review' | 'accept') {
    setError('');
    setPending(id);
    try {
      const { handoff } = await decideSetterHandoff(id, action);
      setHandoffs((records) => records.map((record) => (record.id === id ? handoff : record)));
    } catch {
      setError(
        'We couldn’t confirm your update. Refresh handoffs to check the current status before trying again.'
      );
    } finally {
      setPending('');
    }
  }

  return (
    <section
      ref={section}
      id="inbox-setter-handoffs"
      className="pbk-inbox-card"
      aria-labelledby="setter-handoff-heading"
      tabIndex={-1}
    >
      <div className="pbk-inbox-card-head flex-wrap">
        <div>
          <h2 id="setter-handoff-heading">Ava appointment handoffs</h2>
          <p>
            Review Ava’s appointment proposals and see who owns the next step. These are staff
            rehearsals.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {selected && (
            <Link to="/inbox#inbox-setter-handoffs" className="pbk-btn pbk-btn-ghost">
              Show all handoffs
            </Link>
          )}
          <button
            type="button"
            className="pbk-btn pbk-btn-ghost"
            disabled={loading || Boolean(pending)}
            onClick={() => setRefresh((prior) => prior + 1)}
          >
            Refresh handoffs
          </button>
        </div>
      </div>
      <div className="pbk-inbox-approval-list">
        {error && (
          <p role="alert" className="m-3 text-sm">
            {error}
          </p>
        )}
        {loading && (
          <p role="status" className="m-3 text-sm">
            Loading handoffs…
          </p>
        )}
        {!loading && !error && !handoffs.length && (
          <p className="m-3 text-sm">
            No appointment handoffs yet. Proposals from Ava’s setter rehearsal will appear here.
          </p>
        )}
        {!loading &&
          handoffs.map((handoff) => (
            <article
              key={handoff.id}
              className="pbk-inbox-approval-card risk-low min-w-0 break-words"
            >
              <div className="approval-top">
                <div className="min-w-0">
                  <div className="approval-type">Simulated appointment</div>
                  <h3>{handoff.leadName}</h3>
                  <p>
                    {handoff.time.replace('T', ' ')} ({handoff.zone})
                  </p>
                </div>
              </div>
              <dl className="my-3 space-y-2 text-sm">
                <div>
                  <dt className="font-semibold">Participants</dt>
                  <dd>{handoff.participants}</dd>
                </div>
                <div>
                  <dt className="font-semibold">Contact plan</dt>
                  <dd>{handoff.contactPlan}</dd>
                </div>
                <div>
                  <dt className="font-semibold">Submitted by</dt>
                  <dd>{handoff.proposedBy}</dd>
                </div>
                {handoff.reviewEvidence?.leadId === handoff.leadId && (
                  <>
                    {handoff.reviewEvidence.askingPrice.status === 'confirmed' && (
                      <div>
                        <dt className="font-semibold">Confirmed asking price at handoff</dt>
                        <dd>{new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(handoff.reviewEvidence.askingPrice.value)}</dd>
                        <dd>Staff verified {handoff.reviewEvidence.askingPrice.revision.recordedAt.slice(0, 10)} · Revision {handoff.reviewEvidence.askingPrice.revision.id}</dd>
                      </div>
                    )}
                    {'revision' in handoff.reviewEvidence.authority && (
                      <div>
                        <dt className="font-semibold">Decision-making authority at handoff</dt>
                        <dd>{handoff.reviewEvidence.authority.status === 'unresolved' ? 'Still to confirm' : 'Confirmed'}</dd>
                        <dd>Staff verified {handoff.reviewEvidence.authority.revision.recordedAt.slice(0, 10)} · Revision {handoff.reviewEvidence.authority.revision.id}</dd>
                      </div>
                    )}
                  </>
                )}
                {handoff.reviewedBy && (
                  <div>
                    <dt className="font-semibold">Reviewed by</dt>
                    <dd>{handoff.reviewedBy}</dd>
                  </div>
                )}
                {handoff.acceptedBy && (
                  <div>
                    <dt className="font-semibold">Accepted by</dt>
                    <dd>{handoff.acceptedBy}</dd>
                  </div>
                )}
              </dl>
              <p role="status" className="mb-2 font-semibold">
                {statusLabels[handoff.status]}
              </p>
              <p className="mb-3 text-sm">
                {handoff.status === 'proposed'
                  ? 'Check the proposed time, participants, and contact plan. The closer can accept after you mark it reviewed.'
                  : handoff.status === 'reviewed'
                    ? 'Ava owns the next step until the closer accepts. Accepting updates the owner on this rehearsal.'
                    : 'Open the lead to see the updated owner. This rehearsal did not book an appointment.'}
              </p>
              <div className="flex flex-wrap gap-2">
                {handoff.status !== 'accepted' && (
                  <button
                    type="button"
                    className="pbk-btn pbk-btn-primary"
                    disabled={Boolean(pending)}
                    onClick={() =>
                      void update(handoff.id, handoff.status === 'proposed' ? 'review' : 'accept')
                    }
                  >
                    {pending === handoff.id
                      ? 'Saving…'
                      : handoff.status === 'proposed'
                        ? 'Mark reviewed'
                        : 'Accept as closer'}
                  </button>
                )}
                <Link
                  to={`/leads/${encodeURIComponent(handoff.leadId)}`}
                  className="pbk-btn pbk-btn-ghost"
                >
                  Open lead
                </Link>
              </div>
            </article>
          ))}
      </div>
    </section>
  );
}
