import { useEffect, useRef, useState } from 'react';
import { ClipboardCheck } from 'lucide-react';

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
  rapport: '1. Build rapport',
  discovery: '2. BANT+ discovery',
  recap: '3. Confirm the seller recap',
  next: '4. Agree on the next step',
  handoff: '5. Closer handoff',
  callback: 'Simulated callback',
  stopped: 'Rehearsal stopped',
};

function SetterRehearsal({ onReset }: { onReset: () => void }) {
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
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    heading.current?.focus();
  }, [stage]);

  const scheduled = outcome === 'book' || outcome === 'callback';
  const hasPlan = scheduled || outcome === 'introduction';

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
                    <option value="America/Los_Angeles">Pacific</option>
                    <option value="America/Denver">Mountain</option>
                    <option value="America/Phoenix">Arizona</option>
                    <option value="America/Chicago">Central</option>
                    <option value="America/New_York">Eastern</option>
                    <option value="America/Anchorage">Alaska</option>
                    <option value="Pacific/Honolulu">Hawaii</option>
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
                {time.replace('T', ' ')} ({zone})
              </p>
            )}
            <p>Participants: {participants.trim()}</p>
            <p>Contact plan: {contactPlan.trim()}</p>
            <p>
              Source: synthetic seller recap confirmed at{' '}
              <time dateTime={recapConfirmedAt}>{new Date(recapConfirmedAt).toLocaleString()}</time>
            </p>
          </div>
          {recap}
          <p role="status" className="font-semibold">
            {acceptedAt ? 'Closer owns the next step' : 'Ava owns the next step'}
          </p>
          {acceptedAt && (
            <p>
              Simulated acceptance at{' '}
              <time dateTime={acceptedAt}>{new Date(acceptedAt).toLocaleString()}</time>
            </p>
          )}
          {stage === 'handoff' && !acceptedAt && (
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
        <button type="button" className="pbk-btn pbk-btn-ghost" onClick={onReset}>
          Start over
        </button>
      )}
    </div>
  );
}

export function AvaAppointmentSetter() {
  const [run, setRun] = useState(0);
  const [started, setStarted] = useState(false);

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
        Use fictional details. The rehearsal stays in this tab and creates no CRM activity,
        appointment, or outreach.
      </p>
      {started ? (
        <SetterRehearsal key={run} onReset={() => setRun((prior) => prior + 1)} />
      ) : (
        <button type="button" className="pbk-btn pbk-btn-ghost" onClick={() => setStarted(true)}>
          Start setter rehearsal
        </button>
      )}
    </section>
  );
}
