import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import {
  decideSetterHandoff,
  listSetterHandoffs,
  readSetterHandoff,
  type SetterHandoff,
} from '../../utils/setterHandoffs';

import { formatSetterTime, handoffStatus, handoffStep, handoffSteps, SetterProgress } from '../SetterProgress';

const statusFilters = [
  { value: 'all', label: 'All handoffs', empty: '' },
  { value: 'proposed', label: 'Needs staff review', empty: 'No proposals need staff review.' },
  { value: 'reviewed', label: 'Waiting for closer', empty: 'No proposals are waiting for a closer.' },
  { value: 'accepted', label: 'Accepted', empty: 'No handoffs have been accepted yet.' },
] as const;

type HandoffFilter = (typeof statusFilters)[number]['value'];

const nextStep: Record<SetterHandoff['status'], string> = {
  proposed: 'Check the proposed time, participants, and who will call. Then mark the proposal reviewed.',
  reviewed: 'The closer can accept now. Ava owns the next step until then.',
  accepted: 'Open the lead to see the updated owner.',
};

export function SetterHandoffInbox() {
  const [params] = useSearchParams();
  const selected = params.get('setterHandoff') || '';
  const { hash } = useLocation();
  const section = useRef<HTMLElement>(null);
  const filterBar = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<{ button: HTMLButtonElement; card: HTMLElement | null } | null>(
    null
  );
  const [filter, setFilter] = useState<HandoffFilter>('all');
  const [handoffs, setHandoffs] = useState<SetterHandoff[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const [unconfirmed, setUnconfirmed] = useState<ReadonlySet<string>>(() => new Set());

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
        if (controller.signal.aborted) return;
        setHandoffs(records);
        setUnconfirmed((current) => {
          if (!current.size) return current;
          const next = new Set(current);
          records.forEach(({ id }) => next.delete(id));
          return next;
        });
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

  useLayoutEffect(() => {
    const source = pendingFocus.current;
    pendingFocus.current = null;
    if (!source) return;

    const active = document.activeElement;
    if (active && active !== source.button && active !== document.body && active !== document.documentElement) return;

    const next = source.card?.isConnected
      ? source.card.querySelector<HTMLElement>('[data-handoff-next-action]')
      : filterBar.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    next?.focus();
  }, [handoffs]);

  async function update(id: string, action: 'review' | 'accept', button: HTMLButtonElement) {
    const card = button.closest('article');
    const hadFocus = document.activeElement === button;
    setError('');
    setPending(id);
    try {
      const { handoff } = await decideSetterHandoff(id, action);
      if (hadFocus) pendingFocus.current = { button, card };
      setHandoffs((records) => records.map((record) => (record.id === id ? handoff : record)));
    } catch {
      setUnconfirmed((current) => new Set(current).add(id));
    } finally {
      setPending('');
    }
  }

  const activeFilter = selected ? 'all' : filter;
  const counts = { all: handoffs.length, proposed: 0, reviewed: 0, accepted: 0 };
  handoffs.forEach(({ status }) => counts[status]++);
  const visible = activeFilter === 'all'
    ? handoffs
    : handoffs.filter((handoff) => handoff.status === activeFilter);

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
            Review practice proposals and pass them to the closer. No appointments are booked here.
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
        {!selected && !loading && !error && handoffs.length > 0 && (
          <>
            <div ref={filterBar} role="group" aria-label="Filter handoffs" className="flex flex-wrap gap-2">
              {statusFilters.map(({ value, label }) => (
                <button
                  type="button"
                  key={value}
                  aria-pressed={filter === value}
                  className={`pbk-btn ${filter === value ? 'pbk-btn-primary' : 'pbk-btn-ghost'}`}
                  onClick={() => setFilter(value)}
                >
                  {label} <span>({counts[value]})</span>
                </button>
              ))}
            </div>
            <p role="status" className="text-sm text-[var(--text-secondary)]">
              {visible.length
                ? `Showing ${visible.length} of ${handoffs.length} loaded handoffs.`
                : statusFilters.find(({ value }) => value === filter)?.empty}
            </p>
          </>
        )}
        {!loading &&
          visible.map((handoff) => (
            <article
              key={handoff.id}
              className="pbk-inbox-approval-card risk-low min-w-0 break-words"
            >
              <div className="approval-top">
                <div className="min-w-0">
                  <div className="approval-type">Simulated appointment</div>
                  <h3>{handoff.leadName}</h3>
                  <p>
                    <time dateTime={handoff.time}>{formatSetterTime(handoff.time, handoff.zone)}</time>
                  </p>
                </div>
              </div>
              <div className="pbk-setter-details my-3 space-y-2">
                <p role="status" className="font-semibold">{handoffStatus[handoff.status]}</p>
                <p className="text-sm">{nextStep[handoff.status]}</p>
                <SetterProgress
                  steps={handoffSteps}
                  current={handoffStep[handoff.status]}
                  label="Handoff progress"
                />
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
                  <dd><time dateTime={handoff.proposedAt}>{new Date(handoff.proposedAt).toLocaleString()}</time></dd>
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
                    {handoff.reviewedAt && <dd><time dateTime={handoff.reviewedAt}>{new Date(handoff.reviewedAt).toLocaleString()}</time></dd>}
                  </div>
                )}
                {handoff.acceptedBy && (
                  <div>
                    <dt className="font-semibold">Accepted by</dt>
                    <dd>{handoff.acceptedBy}</dd>
                    {handoff.acceptedAt && <dd><time dateTime={handoff.acceptedAt}>{new Date(handoff.acceptedAt).toLocaleString()}</time></dd>}
                  </div>
                )}
              </dl>
              {unconfirmed.has(handoff.id) && (
                <p role="alert" className="mb-3 text-sm">
                  We couldn’t confirm your update. Check the current status before making another change.
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                {unconfirmed.has(handoff.id) ? (
                  <button
                    type="button"
                    className="pbk-btn pbk-btn-primary"
                    disabled={Boolean(pending)}
                    onClick={() => setRefresh((prior) => prior + 1)}
                  >
                    Check current status
                  </button>
                ) : handoff.status !== 'accepted' && (
                  <button
                    type="button"
                    className="pbk-btn pbk-btn-primary"
                    disabled={Boolean(pending)}
                    data-handoff-next-action
                    onClick={(event) =>
                      void update(
                        handoff.id,
                        handoff.status === 'proposed' ? 'review' : 'accept',
                        event.currentTarget
                      )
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
                  data-handoff-next-action={handoff.status === 'accepted' || undefined}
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
