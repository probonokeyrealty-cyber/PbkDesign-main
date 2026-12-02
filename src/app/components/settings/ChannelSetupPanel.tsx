import { useEffect, useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, ExternalLink, RefreshCw, ShieldCheck } from 'lucide-react';
import {
  advanceSetupJob,
  createSetupJob,
  fetchSetupStatus,
  inspectSetup,
  listSetupJobs,
  type SetupEvidence,
  type SetupJob,
  type SetupStatus,
} from '../../utils/channelSetup';
import '../../../styles/pbk-channel-setup.css';

const words = (value: string) => value.replaceAll('_', ' ');
const money = (minor: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(minor / 100);
const date = (value: string) => new Date(value).toLocaleString();
const guidance: Record<string, string> = {
  provider_execution_unavailable:
    'This action needs a supported provider connection. Continue in the official provider page and refresh evidence afterward.',
  resource_already_exists:
    'This resource already exists. Review or repair it instead of buying it again.',
  approval_creation_requires_reconciliation:
    'An approval request had an uncertain result. An administrator must reconcile it before another request.',
  provider_outcome_unconfirmed:
    'The provider outcome is uncertain. Do not repeat the purchase. An administrator must reconcile the receipt.',
};

export function ChannelSetupPanel() {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [evidence, setEvidence] = useState<SetupEvidence | null>(null);
  const [jobs, setJobs] = useState<SetupJob[]>([]);
  const [mode, setMode] = useState<'repair' | 'new'>('repair');
  const [action, setAction] = useState('email_repair');
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [ceiling, setCeiling] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const generation = useRef(0);
  const targetInput = useRef<HTMLInputElement>(null);
  const current = jobs.find((j) => j.id === selected);
  const chosen = status?.actions.find((a) => a.action === action);

  async function refresh() {
    const gen = ++generation.current;
    setBusy(true);
    setError('');
    try {
      const s = await fetchSetupStatus();
      if (gen !== generation.current) return;
      setStatus(s);
      const [read, saved] = await Promise.allSettled([
        inspectSetup(),
        s.storageAvailable ? listSetupJobs() : Promise.resolve({ jobs: [] as SetupJob[] }),
      ]);
      if (gen !== generation.current) return;
      if (read.status === 'fulfilled') setEvidence(read.value.evidence);
      else {
        setEvidence(null);
        setError(
          'Provider inspection is unavailable. Previous checks are not proof of current readiness.'
        );
      }
      if (saved.status === 'fulfilled') setJobs(saved.value.jobs);
      else setError('Saved setup jobs are unavailable. No provider action was taken.');
    } catch {
      if (gen === generation.current) {
        setStatus(null);
        setEvidence(null);
        setError(
          'Guided setup is not available on this bridge yet. The local change needs its reviewed staging deployment. No provider action was taken.'
        );
      }
    } finally {
      if (gen === generation.current) setBusy(false);
    }
  }
  useEffect(() => {
    const requestEpoch = generation;
    if (open) void refresh();
    return () => {
      requestEpoch.current++;
    };
  }, [open]);
  async function saveDraft(event: React.FormEvent) {
    event.preventDefault();
    if (!status?.storageAvailable) return;
    const gen = ++generation.current;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const r = await createSetupJob(action, target);
      if (gen !== generation.current) return;
      setJobs((old) => [r.job, ...old.filter((j) => j.id !== r.job.id)]);
      setSelected(r.job.id);
      setNotice('Draft saved. No purchase, message or provider change was made.');
    } catch {
      if (gen === generation.current)
        setError(
          'The draft could not be saved. Check the target and refresh saved jobs before retrying.'
        );
    } finally {
      if (gen === generation.current) setBusy(false);
    }
  }
  async function advance(
    step: 'quote' | 'approval' | 'resume' | 'verify' | 'reconcile' | 'cancel'
  ) {
    if (!current) return;
    const gen = ++generation.current;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const amount =
        ceiling.trim() && /^\d+(\.\d{1,2})?$/.test(ceiling)
          ? Math.round(Number(ceiling) * 100)
          : undefined;
      const r = await advanceSetupJob(current, step, amount);
      if (gen !== generation.current) return;
      setJobs((old) => old.map((j) => (j.id === r.job.id ? r.job : j)));
      setNotice(
        step === 'approval'
          ? 'Approval requested. Review it in the existing approval lane. No provider action was taken.'
          : 'Job updated. Review its evidence and status below.'
      );
    } catch {
      if (gen === generation.current)
        setError(
          'This step was held. Refresh the job to check its current quote, approval or reconciliation status before continuing.'
        );
    } finally {
      if (gen === generation.current) setBusy(false);
    }
  }
  const selectRepair = (value: string) => {
    setMode('repair');
    setAction('email_repair');
    setTarget(value);
    targetInput.current?.focus();
  };
  return (
    <section className="pbk-channel-setup" aria-labelledby="pbk-channel-title">
      <div className="pbk-channel-head">
        <div>
          <span className="pbk-channel-eyebrow">Repair first · expand when ready</span>
          <h2 id="pbk-channel-title">Channel setup</h2>
          <p>One place to review your domains, email and phone setup.</p>
        </div>
        <button
          className="pbk-channel-primary"
          type="button"
          aria-expanded={open}
          aria-controls="pbk-channel-content"
          onClick={() => setOpen(!open)}
        >
          {open ? 'Close setup' : 'Review setup'}
          <ArrowRight size={16} />
        </button>
      </div>
      {open && (
        <div id="pbk-channel-content">
          <div className="pbk-channel-safety">
            <ShieldCheck size={17} aria-hidden="true" />
            <span>
              DND stays on. No outreach. Native CRM writes blocked. Badges and guide connection stay
              on staging.
            </span>
          </div>
          <div className="pbk-channel-toolbar">
            <strong>Connection evidence</strong>
            <button type="button" disabled={busy} onClick={() => void refresh()}>
              <RefreshCw size={14} className={busy ? 'animate-spin' : ''} />
              {busy ? 'Checking…' : 'Refresh evidence'}
            </button>
          </div>
          <div role="status" aria-live="polite">
            {error && <p className="pbk-channel-error">{error}</p>}
            {notice && <p>{notice}</p>}
          </div>
          {evidence && (
            <>
              <p className="pbk-channel-muted">
                Checked {date(evidence.checkedAt)} · Delivery and messaging approval are separate
                checks.
              </p>
              <div className="pbk-channel-evidence">
                <article>
                  <h3>Email senders</h3>
                  <p>
                    {evidence.email?.state === 'inspected'
                      ? 'Account inventory inspected'
                      : 'Account inventory unavailable'}
                    . Delivery not verified.
                  </p>
                  {evidence.email?.inventoryComplete === false && (
                    <p className="pbk-channel-muted">
                      Inventory may be partial. Check the provider before creating another account.
                    </p>
                  )}
                  <ul>
                    {evidence.email?.senders.map((s) => (
                      <li key={s.target}>
                        <strong>{s.target}</strong>
                        <span>
                          {s.issue ? words(s.issue) : 'Authentication needs verification'}
                        </span>
                        <p>{s.nextStep}</p>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => selectRepair(s.target)}
                        >
                          Review this sender
                        </button>
                      </li>
                    ))}
                  </ul>
                </article>
                <article>
                  <h3>Phone & website</h3>
                  <p>
                    {evidence.phone?.numbers.length || 0} phone numbers returned. Messaging
                    verification not established.
                  </p>
                  <ul>
                    {evidence.phone?.numbers.map((n) => (
                      <li key={n.target}>
                        <strong>{n.target}</strong>
                        <span>Provider status: {n.state}</span>
                      </li>
                    ))}
                  </ul>
                  <p>{evidence.website?.reason}</p>
                  <p>{evidence.registrar?.reason}</p>
                </article>
              </div>
            </>
          )}
          {status && (
            <>
              {!status.storageAvailable && (
                <p className="pbk-channel-hold">
                  Saved setup is blocked until the reviewed database migration is applied through
                  the existing approval lane. Evidence reads and official provider handoffs are
                  available.
                </p>
              )}
              <div className="pbk-channel-modes" aria-label="Setup path">
                <button
                  type="button"
                  aria-pressed={mode === 'repair'}
                  onClick={() => {
                    setMode('repair');
                    setAction('email_repair');
                    setTarget('');
                  }}
                >
                  Repair existing
                </button>
                <button
                  type="button"
                  aria-pressed={mode === 'new'}
                  onClick={() => {
                    setMode('new');
                    setAction('domain_purchase');
                    setTarget('');
                  }}
                >
                  Set up something new
                </button>
              </div>
              <form className="pbk-channel-form" onSubmit={saveDraft}>
                <label>
                  What do you want to set up?
                  <select
                    value={action}
                    onChange={(e) => {
                      setAction(e.target.value);
                      setTarget('');
                    }}
                  >
                    {status.actions
                      .filter((a) =>
                        mode === 'repair'
                          ? ['email_repair', 'phone_verify'].includes(a.action)
                          : !['email_repair'].includes(a.action)
                      )
                      .map((a) => (
                        <option value={a.action} key={a.action}>
                          {a.label}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  {action === 'domain_purchase'
                    ? 'Exact domain'
                    : action.startsWith('phone_')
                      ? 'Phone number with country code'
                      : 'Sender email address'}
                  <input
                    ref={targetInput}
                    required
                    maxLength={254}
                    autoComplete="off"
                    type={
                      action === 'email_repair' || action === 'mailbox_create' ? 'email' : 'text'
                    }
                    placeholder={
                      action === 'domain_purchase'
                        ? 'example.com'
                        : action.startsWith('phone_')
                          ? '+1…'
                          : 'name@example.com'
                    }
                    value={target}
                    onChange={(e) => setTarget(e.target.value)}
                  />
                </label>
                <p className="pbk-channel-muted">
                  Additional cost: not quoted. Existing subscriptions are separate. No spending is
                  authorized from a draft.
                </p>
                <button type="submit" disabled={busy || !status.storageAvailable}>
                  Save setup draft
                </button>
              </form>
              <div className="pbk-channel-handoff">
                <p>{chosen?.reason}</p>
                {chosen && (
                  <a href={chosen.handoff} target="_blank" rel="noopener noreferrer">
                    Open {chosen.provider} securely <ExternalLink size={13} />
                  </a>
                )}
                <span>
                  Sign in on the provider page. Never enter passwords or verification codes here.
                </span>
              </div>
              <h3>Saved setup jobs</h3>
              {!jobs.length && (
                <p className="pbk-channel-muted">
                  No saved jobs returned. Drafting a setup does not create a provider account.
                </p>
              )}
              <div className="pbk-channel-jobs">
                {jobs.map((j) => (
                  <button
                    type="button"
                    key={j.id}
                    aria-pressed={current?.id === j.id}
                    onClick={() => {
                      setSelected(j.id);
                      setCeiling('');
                    }}
                  >
                    <strong>{j.target}</strong>
                    <span>
                      {words(j.status)} · {words(j.action)}
                    </span>
                  </button>
                ))}
              </div>
              {current && (
                <article className="pbk-channel-job" aria-label="Selected setup job">
                  <h3>{current.target}</h3>
                  <p>
                    <CheckCircle2 size={14} aria-hidden="true" /> {words(current.status)}
                  </p>
                  {current.reason && (
                    <p>
                      {guidance[current.reason] ||
                        'This step needs administrator review before continuing.'}
                    </p>
                  )}
                  {current.quote && (
                    <dl>
                      <dt>Additional payable cost</dt>
                      <dd>{money(current.quote.additionalMinor)} (tax included)</dd>
                      <dt>Recurring charge</dt>
                      <dd>
                        {money(current.quote.recurringMinor)} / {current.quote.term}
                      </dd>
                      <dt>Quote expires</dt>
                      <dd>{date(current.quote.expiresAt)}</dd>
                    </dl>
                  )}
                  {['draft', 'quote_ready', 'blocked', 'expired'].includes(current.status) && (
                    <button
                      type="button"
                      disabled={
                        busy ||
                        !status.actions.find((a) => a.action === current.action)?.executionAvailable
                      }
                      onClick={() => void advance('quote')}
                    >
                      Request current quote
                    </button>
                  )}
                  {current.status === 'quote_ready' && status.canRequestApproval && (
                    <div className="pbk-channel-approval">
                      <label>
                        Maximum additional charge (USD)
                        <input
                          inputMode="decimal"
                          value={ceiling}
                          onChange={(e) => setCeiling(e.target.value)}
                          placeholder="0.00"
                        />
                      </label>
                      <button
                        type="button"
                        disabled={busy || !ceiling.trim()}
                        onClick={() => void advance('approval')}
                      >
                        Request admin approval
                      </button>
                    </div>
                  )}
                  {current.status === 'awaiting_approval' && (
                    <>
                      <p>
                        Approval is reviewed in the existing PBK approval lane. Continuing rechecks
                        approval, price and target on the server.
                      </p>
                      <button
                        type="button"
                        disabled={
                          busy ||
                          !status.canRequestApproval ||
                          !status.actions.find((a) => a.action === current.action)
                            ?.executionAvailable
                        }
                        onClick={() => void advance('resume')}
                      >
                        Continue approved step
                      </button>
                    </>
                  )}
                  {['verifying', 'verification_pending'].includes(current.status) && (
                    <button type="button" disabled={busy} onClick={() => void advance('verify')}>
                      Recheck verification only
                    </button>
                  )}
                  {(['dispatching', 'reconciliation_required', 'approval_creating'].includes(
                    current.status
                  ) ||
                    current.reason === 'approval_creation_requires_reconciliation') && (
                    <button
                      type="button"
                      disabled={busy || !status.canRequestApproval}
                      onClick={() => void advance('reconcile')}
                    >
                      Reconcile without repeating action
                    </button>
                  )}
                  {['draft', 'quote_ready', 'expired', 'awaiting_approval', 'blocked'].includes(
                    current.status
                  ) &&
                    !/reconciliation/.test(current.reason || '') && (
                      <button
                        type="button"
                        disabled={busy || !status.canRequestApproval}
                        onClick={() => void advance('cancel')}
                      >
                        Cancel pending setup
                      </button>
                    )}
                  <details>
                    <summary>View preserved history</summary>
                    <ol>
                      {current.history.map((event, i) => (
                        <li key={i}>
                          {words(event.status)} · {event.actor} · {date(event.at)}
                        </li>
                      ))}
                    </ol>
                  </details>
                </article>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
