import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import { ArrowUpRight, CalendarClock, ChevronDown, RefreshCw } from 'lucide-react';
import '../../../styles/appointment-handoffs.css';
import {
  decideSetterHandoff,
  listSetterHandoffs,
  readSetterHandoff,
  type SetterHandoff,
} from '../../utils/setterHandoffs';

import {
  formatSetterTime,
  handoffStatus,
  handoffStep,
  handoffSteps,
  SetterProgress,
} from '../SetterProgress';

const statusFilters = [
  { value: 'all', label: 'All handoffs', empty: '' },
  { value: 'proposed', label: 'Needs staff review', empty: 'No proposals need staff review.' },
  {
    value: 'reviewed',
    label: 'Waiting for closer',
    empty: 'No proposals are waiting for a closer.',
  },
  { value: 'accepted', label: 'Accepted', empty: 'No handoffs have been accepted yet.' },
] as const;

type HandoffFilter = (typeof statusFilters)[number]['value'];

const nextStep: Record<SetterHandoff['status'], string> = {
  proposed: 'Check the time, participants, and contact plan.',
  reviewed: 'Ava owns the next step until the closer accepts.',
  accepted: 'Closer owns the next step',
};

export function SetterHandoffInbox() {
  const [params] = useSearchParams();
  const selected = params.get('setterHandoff') || '';
  const { hash } = useLocation();
  const section = useRef<HTMLElement>(null);
  const filterBar = useRef<HTMLDivElement>(null);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<{ button: HTMLButtonElement; id: string } | null>(null);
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
    if (loading) return;
    const source = pendingFocus.current;
    pendingFocus.current = null;
    if (!source) return;

    const active = document.activeElement;
    if (
      active &&
      active !== source.button &&
      active !== document.body &&
      active !== document.documentElement
    )
      return;

    const card = Array.from(
      section.current?.querySelectorAll<HTMLElement>('[data-handoff-id]') ?? []
    ).find((item) => item.dataset.handoffId === source.id);
    const next =
      card?.querySelector<HTMLElement>('[data-handoff-next-action]') ??
      filterBar.current?.querySelector<HTMLElement>('[aria-pressed="true"]') ??
      refreshButton.current;
    next?.focus();
  }, [handoffs, loading, unconfirmed]);

  async function update(id: string, action: 'review' | 'accept', button: HTMLButtonElement) {
    const hadFocus = document.activeElement === button;
    setError('');
    setPending(id);
    try {
      const { handoff } = await decideSetterHandoff(id, action);
      if (hadFocus) pendingFocus.current = { button, id };
      setHandoffs((records) => records.map((record) => (record.id === id ? handoff : record)));
    } catch {
      if (hadFocus) pendingFocus.current = { button, id };
      setUnconfirmed((current) => new Set(current).add(id));
    } finally {
      setPending('');
    }
  }

  const activeFilter = selected ? 'all' : filter;
  const counts = { all: handoffs.length, proposed: 0, reviewed: 0, accepted: 0 };
  handoffs.forEach(({ status }) => counts[status]++);
  const visible =
    activeFilter === 'all'
      ? handoffs
      : handoffs.filter((handoff) => handoff.status === activeFilter);

  return (
    <section
      ref={section}
      id="inbox-setter-handoffs"
      className="pbk-inbox-card pbk-handoffs"
      aria-labelledby="setter-handoff-heading"
      tabIndex={-1}
    >
      <div className="pbk-handoffs-head">
        <div className="pbk-handoffs-heading">
          <span className="pbk-handoffs-icon" aria-hidden="true">
            <CalendarClock size={22} />
          </span>
          <div>
            <h2 id="setter-handoff-heading">Ava appointment handoffs</h2>
            <p>Review practice proposals and pass them to a closer.</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {selected && (
            <Link to="/inbox#inbox-setter-handoffs" className="pbk-btn pbk-btn-ghost">
              Show all handoffs
            </Link>
          )}
          <button
            ref={refreshButton}
            type="button"
            className="pbk-btn pbk-btn-ghost"
            disabled={loading || Boolean(pending)}
            onClick={() => setRefresh((prior) => prior + 1)}
          >
            <RefreshCw size={14} aria-hidden="true" />
            Refresh handoffs
          </button>
        </div>
      </div>
      <div className="pbk-handoffs-body" aria-busy={loading}>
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
            <div
              ref={filterBar}
              role="group"
              aria-label="Filter handoffs"
              className="pbk-handoffs-filters"
            >
              {statusFilters.map(({ value, label }) => (
                <button
                  type="button"
                  key={value}
                  aria-pressed={filter === value}
                  className={`pbk-btn ${filter === value ? 'pbk-btn-primary' : 'pbk-btn-ghost'}`}
                  onClick={() => setFilter(value)}
                >
                  <span>{label}</span> <span className="pbk-handoffs-count">({counts[value]})</span>
                </button>
              ))}
            </div>
            <p role="status" className="pbk-handoffs-results">
              {visible.length
                ? `Showing ${visible.length} of ${handoffs.length} loaded handoffs.`
                : statusFilters.find(({ value }) => value === filter)?.empty}
            </p>
          </>
        )}
        {!loading &&
          visible.map((handoff) => {
            const needsStatusCheck = unconfirmed.has(handoff.id);
            const accepted = handoff.status === 'accepted';
            const openLeadIsNext = accepted && !needsStatusCheck;
            return (
              <article
                key={handoff.id}
                className="pbk-handoff-card"
                data-status={handoff.status}
                data-handoff-id={handoff.id}
              >
                <div className="pbk-handoff-card-head">
                  <p className="pbk-handoff-practice">Practice only · No booking</p>
                  <p role="status" className="pbk-handoff-status">
                    {needsStatusCheck && 'Last known: '}
                    {accepted ? 'Accepted by closer' : handoffStatus[handoff.status]}
                  </p>
                </div>
                <div className="pbk-handoff-summary">
                  <div className="pbk-handoff-when">
                    <h3>{handoff.leadName}</h3>
                    <time dateTime={handoff.time}>
                      {formatSetterTime(handoff.time, handoff.zone)}
                    </time>
                  </div>
                  <dl className="pbk-handoff-facts">
                    <div>
                      <dt>Participants</dt>
                      <dd>{handoff.participants}</dd>
                    </div>
                    <div>
                      <dt>Contact plan</dt>
                      <dd>{handoff.contactPlan}</dd>
                    </div>
                  </dl>
                </div>
                <div className="pbk-handoff-next">
                  {needsStatusCheck ? (
                    <p role="alert">
                      We couldn’t confirm your update. Check the current status before making
                      another change.
                    </p>
                  ) : (
                    <div>
                      <p className="pbk-handoff-next-label">Next step</p>
                      <p>{nextStep[handoff.status]}</p>
                      {accepted && handoff.acceptedBy && <strong>{handoff.acceptedBy}</strong>}
                    </div>
                  )}
                  <div className="pbk-handoff-actions">
                    {needsStatusCheck ? (
                      <button
                        type="button"
                        className="pbk-btn pbk-btn-primary"
                        disabled={Boolean(pending)}
                        data-handoff-next-action
                        onClick={(event) => {
                          const button = event.currentTarget;
                          if (document.activeElement === button)
                            pendingFocus.current = { button, id: handoff.id };
                          setRefresh((prior) => prior + 1);
                        }}
                      >
                        Check current status
                      </button>
                    ) : (
                      !accepted && (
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
                      )
                    )}
                    <Link
                      to={`/leads/${encodeURIComponent(handoff.leadId)}`}
                      data-handoff-next-action={openLeadIsNext || undefined}
                      className={`pbk-btn ${openLeadIsNext ? 'pbk-btn-primary' : 'pbk-btn-ghost'}`}
                    >
                      Open lead <ArrowUpRight size={14} aria-hidden="true" />
                    </Link>
                  </div>
                </div>
                <details className="pbk-handoff-details">
                  <summary>
                    Evidence and history <ChevronDown size={16} aria-hidden="true" />
                  </summary>
                  <SetterProgress
                    steps={handoffSteps}
                    current={handoffStep[handoff.status]}
                    label="Handoff progress"
                  />
                  <dl className="pbk-handoff-facts">
                    <div>
                      <dt className="font-semibold">Submitted by</dt>
                      <dd>{handoff.proposedBy}</dd>
                      <dd>
                        <time dateTime={handoff.proposedAt}>
                          {new Date(handoff.proposedAt).toLocaleString()}
                        </time>
                      </dd>
                    </div>
                    {handoff.reviewEvidence?.leadId === handoff.leadId && (
                      <>
                        {handoff.reviewEvidence.askingPrice.status === 'confirmed' && (
                          <div>
                            <dt className="font-semibold">Confirmed asking price at handoff</dt>
                            <dd>
                              {new Intl.NumberFormat('en-US', {
                                style: 'currency',
                                currency: 'USD',
                                maximumFractionDigits: 0,
                              }).format(handoff.reviewEvidence.askingPrice.value)}
                            </dd>
                            <dd>
                              Staff verified{' '}
                              {handoff.reviewEvidence.askingPrice.revision.recordedAt.slice(0, 10)}{' '}
                              · Revision {handoff.reviewEvidence.askingPrice.revision.id}
                            </dd>
                          </div>
                        )}
                        {'revision' in handoff.reviewEvidence.authority && (
                          <div>
                            <dt className="font-semibold">Decision-making authority at handoff</dt>
                            <dd>
                              {handoff.reviewEvidence.authority.status === 'unresolved'
                                ? 'Still to confirm'
                                : 'Confirmed'}
                            </dd>
                            <dd>
                              Staff verified{' '}
                              {handoff.reviewEvidence.authority.revision.recordedAt.slice(0, 10)} ·
                              Revision {handoff.reviewEvidence.authority.revision.id}
                            </dd>
                          </div>
                        )}
                      </>
                    )}
                    {handoff.reviewedBy && (
                      <div>
                        <dt className="font-semibold">Reviewed by</dt>
                        <dd>{handoff.reviewedBy}</dd>
                        {handoff.reviewedAt && (
                          <dd>
                            <time dateTime={handoff.reviewedAt}>
                              {new Date(handoff.reviewedAt).toLocaleString()}
                            </time>
                          </dd>
                        )}
                      </div>
                    )}
                    {handoff.acceptedAt && (
                      <div>
                        <dt className="font-semibold">Closer accepted</dt>
                        <dd>
                          <time dateTime={handoff.acceptedAt}>
                            {new Date(handoff.acceptedAt).toLocaleString()}
                          </time>
                        </dd>
                      </div>
                    )}
                  </dl>
                </details>
              </article>
            );
          })}
      </div>
    </section>
  );
}
