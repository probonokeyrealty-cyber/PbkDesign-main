import { useEffect, useRef, useState } from 'react';
import { ClipboardCheck } from 'lucide-react';
import { Link } from 'react-router';
import {
  listSetterHandoffs,
  setterHandoffInbox,
  submitSetterHandoff,
  type SetterHandoff,
} from '../../utils/setterHandoffs';

import {
  formatSetterTime,
  handoffStatus,
  handoffStep,
  handoffSteps,
  SetterProgress,
  setterTimeZones,
} from '../SetterProgress';

const rehearsalStages = ['rapport', 'discovery', 'recap', 'next', 'handoff'] as const;
const rehearsalSteps = ['Rapport', 'Discovery', 'Recap', 'Appointment plan', 'Handoff'] as const;

const discoveryFields = [
  ['budget', 'Budget / asking price'],
  ['authority', 'Authority / decision-makers'],
  ['need', 'Need / reason for selling'],
  ['timing', 'Timing / desired date'],
  ['property', 'Condition, occupancy and top concern'],
] as const;
type Fact = (typeof discoveryFields)[number][0];
type Stage = 'rapport' | 'discovery' | 'recap' | 'next' | 'handoff' | 'callback' | 'stopped';
type Outcome = '' | 'book' | 'introduction' | 'callback' | 'stop';

const stageTitles: Record<Stage, string> = {
  rapport: 'Build rapport',
  discovery: 'Gather the seller’s details',
  recap: 'Confirm the seller recap',
  next: 'Agree on the next step',
  handoff: 'Review the handoff',
  callback: 'Simulated callback',
  stopped: 'Rehearsal stopped',
};

function SetterRehearsal({
  leadId,
  leadName,
  onReset,
  onProposed,
}: {
  leadId: string;
  leadName: string;
  onReset: () => void;
  onProposed: (handoff: SetterHandoff) => void;
}) {
  const [stage, setStage] = useState<Stage>('rapport');
  const [identity, setIdentity] = useState(false);
  const [contactClear, setContactClear] = useState(false);
  const [permission, setPermission] = useState(false);
  const [facts, setFacts] = useState<Partial<Record<Fact, string>>>({});
  const [outcome, setOutcome] = useState<Outcome>('');
  const [time, setTime] = useState('');
  const [zone, setZone] = useState('');
  const [participants, setParticipants] = useState('');
  const [contactPlan, setContactPlan] = useState('');
  const [agreement, setAgreement] = useState(false);
  const [recapConfirmedAt, setRecapConfirmedAt] = useState('');
  const [acceptedAt, setAcceptedAt] = useState('');
  const [proposalId] = useState(() => crypto.randomUUID());
  const [proposal, setProposal] = useState<SetterHandoff | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const savedLink = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    heading.current?.focus();
  }, [stage]);

  useEffect(() => {
    if (proposal) savedLink.current?.focus();
  }, [proposal]);

  const scheduled = outcome === 'book' || outcome === 'callback';
  const currentStep = rehearsalStages.findIndex((step) => step === stage);
  const hasPlan = scheduled || outcome === 'introduction';

  async function sendToInbox() {
    setSubmitting(true);
    setSubmitError('');
    try {
      const { handoff } = await submitSetterHandoff({
        id: proposalId,
        leadId,
        leadName,
        time,
        zone,
        participants,
        contactPlan,
        agreement,
        simulation: true,
      });
      setProposal(handoff);
      onProposed(handoff);
    } catch {
      setSubmitError('We couldn’t confirm the proposal was saved. Try again to check the same proposal.');
    } finally {
      setSubmitting(false);
    }
  }

  function changePlan(setValue: (value: string) => void, value: string) {
    setValue(value);
    setAgreement(false);
  }

  const recap = (
    <dl className="min-w-0 space-y-2 break-words">
      {discoveryFields.map(([key, label]) => (
        <div key={key}>
          <dt className="font-semibold">{label}</dt>
          <dd>{facts[key]?.trim() || 'Needs discovery'}</dd>
        </div>
      ))}
    </dl>
  );

  return (
    <div className="min-w-0 space-y-3 text-sm">
      {currentStep >= 0 && (
        <SetterProgress steps={rehearsalSteps} current={currentStep} label="Rehearsal progress" />
      )}
      <h3 ref={heading} tabIndex={-1} className="font-semibold">
        {stageTitles[stage]}
      </h3>
      {stage === 'rapport' && (
        <>
          <p>
            <strong>Ava rehearsal prompt</strong>
          </p>
          <p>
            “Hi, I’m Ava with PBK. Do I have the right person for this property? Is now a good time?
            I’d like to understand what would be helpful for you.”
          </p>
          <p>
            Check for duplicate records and contact restrictions in the scenario. If the seller
            raises a concern, reflect it back before asking another question.
          </p>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={identity}
              onChange={(event) => setIdentity(event.target.checked)}
            />
            Right person and property confirmed
          </label>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={contactClear}
              onChange={(event) => setContactClear(event.target.checked)}
            />
            No contact restriction in this scenario
          </label>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={permission}
              onChange={(event) => setPermission(event.target.checked)}
            />
            Seller agreed to talk
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="pbk-btn pbk-btn-primary"
              disabled={!identity || !contactClear || !permission}
              onClick={() => setStage('discovery')}
            >
              Continue to discovery
            </button>
            <button
              type="button"
              className="pbk-btn pbk-btn-ghost"
              onClick={() => setStage('stopped')}
            >
              Stop rehearsal
            </button>
          </div>
        </>
      )}
      {stage === 'discovery' && (
        <>
          <p>
            “What prompted you to consider selling? Who else should be part of the decision?” Ask
            about condition, occupancy and timing. Record an asking price only if the seller shares
            one.
          </p>
          <div className="pbk-lead-portal-edit-grid">
            {discoveryFields.map(([key, label]) => (
              <label className="wide" key={key}>
                <span>{label}</span>
                <input
                  value={facts[key] ?? ''}
                  maxLength={300}
                  onChange={(event) => setFacts({ ...facts, [key]: event.target.value })}
                />
              </label>
            ))}
          </div>
          <p>Leave unanswered fields blank to mark them as needing discovery.</p>
          <button
            type="button"
            className="pbk-btn pbk-btn-primary"
            onClick={() => setStage('recap')}
          >
            Review seller recap
          </button>
        </>
      )}
      {stage === 'recap' && (
        <>
          <p>
            “Here’s what I heard. Did I get that right?” Correct any detail the seller changes
            before confirming.
          </p>
          {recap}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="pbk-btn pbk-btn-ghost"
              onClick={() => setStage('discovery')}
            >
              Correct the recap
            </button>
            <button
              type="button"
              className="pbk-btn pbk-btn-primary"
              onClick={() => {
                setRecapConfirmedAt(new Date().toISOString());
                setStage('next');
              }}
            >
              Confirm recap and continue
            </button>
          </div>
        </>
      )}
      {stage === 'next' && (
        <>
          <p>
            Offer a live introduction if they’re ready. If they’re busy, offer two specific times.
            If the answer is vague, clarify before confirming a plan.
          </p>
          <div className="pbk-lead-portal-edit-grid">
            <label className="wide">
              <span>Simulated outcome</span>
              <select
                value={outcome}
                onChange={(event) => {
                  setOutcome(event.target.value as Outcome);
                  setAgreement(false);
                }}
              >
                <option value="">Choose an outcome</option>
                <option value="introduction">Ready now · live introduction</option>
                <option value="book">Busy now · book an appointment</option>
                <option value="callback">Later · agree on a callback</option>
                <option value="stop">Declines or opts out · stop</option>
              </select>
            </label>
            {scheduled && (
              <>
                <label className="wide">
                  <span>
                    {outcome === 'book' ? 'Appointment date and time' : 'Callback date and time'}
                  </span>
                  <input
                    className="min-w-0"
                    type="datetime-local"
                    value={time}
                    onChange={(event) => changePlan(setTime, event.target.value)}
                  />
                </label>
                <label className="wide">
                  <span>Time zone</span>
                  <select
                    value={zone}
                    onChange={(event) => changePlan(setZone, event.target.value)}
                  >
                    <option value="">Choose a time zone</option>
                    {setterTimeZones.map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                </label>
              </>
            )}
            {hasPlan && (
              <>
                <label className="wide">
                  <span>Participants</span>
                  <input
                    value={participants}
                    maxLength={200}
                    onChange={(event) => changePlan(setParticipants, event.target.value)}
                  />
                </label>
                <label className="wide">
                  <span>Who calls whom</span>
                  <input
                    value={contactPlan}
                    maxLength={200}
                    onChange={(event) => changePlan(setContactPlan, event.target.value)}
                  />
                </label>
              </>
            )}
          </div>
          {hasPlan && (
            <>
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={agreement}
                  onChange={(event) => setAgreement(event.target.checked)}
                />
                {scheduled
                  ? 'Seller explicitly agreed to this time and contact plan'
                  : 'Seller explicitly agreed to this introduction and contact plan'}
              </label>
              <button
                type="button"
                className="pbk-btn pbk-btn-primary"
                disabled={
                  !agreement ||
                  !participants.trim() ||
                  !contactPlan.trim() ||
                  (scheduled && (!time || !zone))
                }
                onClick={() => setStage(outcome === 'callback' ? 'callback' : 'handoff')}
              >
                {outcome === 'book'
                  ? 'Simulate booking'
                  : outcome === 'callback'
                    ? 'Simulate callback'
                    : 'Simulate introduction'}
              </button>
            </>
          )}
          {outcome === 'stop' && (
            <button
              type="button"
              className="pbk-btn pbk-btn-primary"
              onClick={() => setStage('stopped')}
            >
              Stop rehearsal
            </button>
          )}
          <button
            type="button"
            className="pbk-btn pbk-btn-ghost"
            onClick={() => {
              setAgreement(false);
              setStage('recap');
            }}
          >
            Back to recap
          </button>
        </>
      )}
      {(stage === 'handoff' || stage === 'callback') && (
        <>
          <p className="font-semibold">
            {outcome === 'book'
              ? 'Simulated booking only'
              : outcome === 'callback'
                ? 'Simulated callback only'
                : 'Simulated introduction only'}
          </p>
          <div className="space-y-1 break-words">
            {scheduled && (
              <p>
                <time dateTime={time}>{formatSetterTime(time, zone)}</time>
              </p>
            )}
            <p>Participants: {participants.trim()}</p>
            <p>Contact plan: {contactPlan.trim()}</p>
            <p>
              Source: synthetic seller recap confirmed at{' '}
              <time dateTime={recapConfirmedAt}>{new Date(recapConfirmedAt).toLocaleString()}</time>
            </p>
          </div>
          {proposal && (
            <SetterProgress
              steps={handoffSteps}
              current={handoffStep[proposal.status]}
              label="Inbox handoff progress"
            />
          )}
          <p role="status" className="font-semibold">
            {proposal?.status === 'accepted' || acceptedAt
              ? 'Closer owns the next step'
              : 'Ava owns the next step'}
            {proposal && proposal.status !== 'accepted' && ` · ${handoffStatus[proposal.status]}`}
          </p>
          <details className="pbk-setter-details">
            <summary>Seller recap</summary>
            {recap}
          </details>
          {acceptedAt && (
            <p>
              Simulated acceptance at{' '}
              <time dateTime={acceptedAt}>{new Date(acceptedAt).toLocaleString()}</time>
            </p>
          )}
          {stage === 'handoff' && outcome === 'book' && (
            <div className="flex flex-wrap gap-2">
              {!proposal && !submitting && !submitError && (
                <button
                  type="button"
                  className="pbk-btn pbk-btn-ghost"
                  onClick={() => setStage('next')}
                >
                  Edit appointment plan
                </button>
              )}
              {proposal ? (
                <Link
                  ref={savedLink}
                  className="pbk-btn pbk-btn-primary"
                  to={setterHandoffInbox(proposal.id)}
                >
                  Open handoff in Inbox
                </Link>
              ) : (
                <button
                  type="button"
                  className="pbk-btn pbk-btn-primary"
                  disabled={submitting}
                  onClick={() => void sendToInbox()}
                >
                  {submitting
                    ? 'Saving to Inbox…'
                    : submitError
                      ? 'Try saving again'
                      : 'Send proposal to Inbox'}
                </button>
              )}
            </div>
          )}
          {submitError && <p role="alert">{submitError}</p>}
          {stage === 'handoff' && outcome === 'introduction' && !acceptedAt && (
            <>
              <p>
                Keep the follow-up with Ava until the closer accepts. In a live handoff, escalate to
                the manager if acceptance stalls. The closer handles pricing and terms.
              </p>
              <button
                type="button"
                className="pbk-btn pbk-btn-primary"
                onClick={() => setAcceptedAt(new Date().toISOString())}
              >
                Simulate closer acceptance
              </button>
            </>
          )}
        </>
      )}
      {stage === 'stopped' && (
        <p>Respect the seller’s decision. End the scenario without booking or handing off.</p>
      )}
      {stage !== 'rapport' && (
        <button
          type="button"
          className="pbk-btn pbk-btn-ghost"
          disabled={submitting}
          onClick={onReset}
        >
          Start over
        </button>
      )}
    </div>
  );
}

export function AvaAppointmentSetter({ leadId, leadName }: { leadId: string; leadName: string }) {
  const [run, setRun] = useState(0);
  const [started, setStarted] = useState(false);
  const [latest, setLatest] = useState<SetterHandoff | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void listSetterHandoffs(leadId, controller.signal)
      .then(({ handoffs }) => {
        if (!controller.signal.aborted) setLatest((current) => current ?? handoffs[0] ?? null);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [leadId]);

  return (
    <section className="pbk-lead-portal-card min-w-0" aria-label="Ava appointment setter">
      <header>
        <div>
          <span className="pbk-kicker">Staff rehearsal</span>
          <h2>Ava appointment setter</h2>
        </div>
        <ClipboardCheck size={19} aria-hidden="true" />
      </header>
      <p className="mb-3 text-sm text-[var(--text-secondary)]">
        Use fictional details to practice preparing an appointment. Saved proposals go to the staff
        Inbox for review. This rehearsal creates no booking or outreach.
      </p>
      {latest && !started && (
        <div className="pbk-setter-details mb-3 space-y-2 text-sm">
          <p className="font-semibold">Latest handoff</p>
          <p><time dateTime={latest.time}>{formatSetterTime(latest.time, latest.zone)}</time></p>
          <SetterProgress steps={handoffSteps} current={handoffStep[latest.status]} label="Latest handoff progress" />
          <p role="status">
            {handoffStatus[latest.status]}
            {latest.status !== 'accepted' && ' · Ava owns the next step'}
          </p>
          <Link className="pbk-btn pbk-btn-ghost" to={setterHandoffInbox(latest.id)}>
            View latest handoff in Inbox
          </Link>
        </div>
      )}
      {started ? (
        <SetterRehearsal
          key={run}
          leadId={leadId}
          leadName={leadName}
          onReset={() => setRun((prior) => prior + 1)}
          onProposed={setLatest}
        />
      ) : (
        <button type="button" className="pbk-btn pbk-btn-ghost" onClick={() => setStarted(true)}>
          Start setter rehearsal
        </button>
      )}
    </section>
  );
}
