import { useState, type FormEvent } from 'react';
import { ArrowUpRight, Check, Clock3, Mail, Search } from 'lucide-react';
import { CompactPager, getPageSlice } from './CompactPager';
import '../../styles/communication-activity.css';
import { normalizeOutlookReceiptUrl, type OutlookDelivery } from '../utils/outlookDelivery.mjs';
import { confirmOutlookDeliveryRequest, findOutlookDeliveryReceipt } from '../utils/runtimeBridge';

const deliveryCopy: Record<string, [string, string]> = {
  pending: ['Awaiting approval', 'Review this email before it can be sent.'],
  approved: ['Approved to send', 'The email has been approved. Sending is still pending.'],
  dispatching: ['Sending', 'Outlook is processing this email.'],
  accepted: [
    'Accepted by Outlook',
    'Outlook accepted this email for sending. Inbox delivery is still unconfirmed.',
  ],
  delivered: ['Delivered', 'Outlook reported that the email was delivered.'],
  recovery: [
    'Delivery uncertain',
    'Check the inbox or Outlook Sent Items before sending again. Ava won’t retry this email automatically.',
  ],
  failed: [
    'Couldn’t send',
    'Check the recipient’s email address and Outlook connection before trying again.',
  ],
  unsent: ['Unsent', 'The review confirmed this email was never sent.'],
  closed: ['Approval closed', 'This approval was closed before any email was sent.'],
};

const EMAIL_PAGE_SIZE = 5;
const emailFilters = [
  { label: 'All emails', states: [] },
  { label: 'Needs attention', states: ['recovery', 'failed'] },
  { label: 'In progress', states: ['approved', 'dispatching', 'accepted'] },
  { label: 'Finished', states: ['delivered', 'unsent', 'closed'] },
];

export function OutlookEmailHistory({ records }: { records: OutlookDelivery[] }) {
  const [requestedPage, setPage] = useState(0);
  const [filterIndex, setFilterIndex] = useState(0);
  const [confirmations, setConfirmations] = useState<Record<string, OutlookDelivery>>({});
  const history = records.map((record) =>
    record.confirmation ? record : confirmations[record.id] || record
  );
  const filter = emailFilters[filterIndex];
  const filtered = filter.states.length
    ? history.filter((record) => filter.states.includes(record.state))
    : history;
  const page = Math.min(
    requestedPage,
    Math.max(0, Math.ceil(filtered.length / EMAIL_PAGE_SIZE) - 1)
  );

  return (
    <section className="pbk-email-history" aria-label="Email history">
      <header>
        <Mail size={19} aria-hidden="true" />
        <div>
          <h3>Email history</h3>
          <p>Follow approved emails from sending to delivery.</p>
        </div>
      </header>
      {records.length > 0 && (
        <div className="pbk-email-filters" role="group" aria-label="Filter email history">
          {emailFilters.map(({ label }, index) => (
            <button
              key={label}
              type="button"
              aria-pressed={index === filterIndex}
              onClick={() => {
                setFilterIndex(index);
                setPage(0);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {filtered.length ? (
        <>
          <ul className="pbk-email-history-list">
            {getPageSlice(filtered, page, EMAIL_PAGE_SIZE).map((record) => (
              <li key={record.id}>
                <OutlookDeliveryStatus
                  record={record}
                  showSubject
                  showLead
                  onConfirmed={(result) =>
                    setConfirmations((current) => ({ ...current, [result.id]: result }))
                  }
                />
              </li>
            ))}
          </ul>
          {filtered.length > EMAIL_PAGE_SIZE && (
            <CompactPager
              page={page}
              total={filtered.length}
              pageSize={EMAIL_PAGE_SIZE}
              label="Email history pages"
              itemLabel="emails"
              onPageChange={setPage}
            />
          )}
        </>
      ) : (
        <p className="pbk-communication-empty">
          {records.length
            ? 'No emails match this filter.'
            : 'Email updates will appear here after a decision is made.'}
        </p>
      )}
    </section>
  );
}

export function OutlookDeliveryStatus({
  record,
  showSubject = false,
  showLead = false,
  onConfirmed,
}: {
  record: OutlookDelivery | null;
  showSubject?: boolean;
  showLead?: boolean;
  onConfirmed?: (record: OutlookDelivery) => void;
}) {
  if (!record) return null;
  return (
    <OutlookDeliveryCard
      key={record.id}
      record={record}
      showSubject={showSubject}
      showLead={showLead}
      onConfirmed={onConfirmed}
    />
  );
}

function OutlookDeliveryCard({
  record: initial,
  showSubject,
  showLead,
  onConfirmed,
}: {
  record: OutlookDelivery;
  showSubject: boolean;
  showLead: boolean;
  onConfirmed?: (record: OutlookDelivery) => void;
}) {
  const [confirmed, setConfirmed] = useState<OutlookDelivery | null>(null);
  const [editing, setEditing] = useState(false);
  const [receipt, setReceipt] = useState('');
  const [matched, setMatched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [searching, setSearching] = useState(false);
  const [foundReceipt, setFoundReceipt] = useState('');
  const [lookupError, setLookupError] = useState('');
  const [error, setError] = useState('');
  const record = initial.confirmation ? initial : confirmed || initial;
  const [label, detail] = deliveryCopy[record.state] || deliveryCopy.approved;
  const at = new Date(record.at);
  const confirmedAt = new Date(record.confirmation?.confirmedAt || '');
  const tone =
    record.confirmation || record.state === 'delivered'
      ? 'success'
      : ['pending', 'recovery', 'failed'].includes(record.state)
        ? 'attention'
        : 'neutral';
  const StatusIcon = tone === 'success' ? Check : Clock3;

  async function lookupReceipt() {
    setSearching(true);
    setLookupError('');
    setFoundReceipt('');
    try {
      const receiptUrl = await findOutlookDeliveryReceipt(record.id);
      if (record.confirmation && record.confirmation.receiptUrl !== receiptUrl) {
        setLookupError(
          'Ava found a different receipt from the one saved here. Check the saved receipt before making any changes.'
        );
        return;
      }
      setFoundReceipt(receiptUrl);
      if (record.canConfirm) {
        setReceipt(receiptUrl);
        setMatched(false);
        setError('');
        setEditing(true);
      }
    } catch (cause) {
      setLookupError(
        cause instanceof Error && /no matching|could not find/i.test(cause.message)
          ? 'No matching email was found. Check the inbox or add a receipt link.'
          : 'Couldn’t check the inbox. Try again or add a receipt link.'
      );
    } finally {
      setSearching(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !matched) return;
    const receiptUrl = normalizeOutlookReceiptUrl(receipt);
    if (!receiptUrl) {
      setError('Paste a direct Gmail or Outlook link to the received message.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const result = await confirmOutlookDeliveryRequest(record.id, receiptUrl);
      setConfirmed(result);
      setEditing(false);
      onConfirmed?.(result);
    } catch {
      setError('Couldn’t save the confirmation. Check the link and try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="pbk-outlook-card" data-outlook-delivery={record.state} data-tone={tone}>
      <div className="pbk-outlook-card-heading">
        {showSubject && (
          <strong className="pbk-outlook-subject">{record.subject || 'Outlook email'}</strong>
        )}
        <span className="pbk-outlook-status">
          <StatusIcon size={13} aria-hidden="true" />
          {record.confirmation ? 'Delivery confirmed' : label}
        </span>
      </div>
      {((showLead && record.leadName) || (showSubject && Number.isFinite(at.getTime()))) && (
        <div className="pbk-outlook-meta">
          {showLead && record.leadName && <span>{record.leadName}</span>}
          {showSubject && Number.isFinite(at.getTime()) && (
            <time dateTime={record.at}>
              {at.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
            </time>
          )}
        </div>
      )}
      <p className="pbk-outlook-description">
        {record.confirmation ? 'A matching email was found in the receiving inbox.' : detail}
      </p>
      {record.confirmation && (
        <a
          href={record.confirmation.receiptUrl}
          target="_blank"
          rel="noreferrer"
          className="pbk-outlook-link"
        >
          Open inbox receipt <ArrowUpRight size={14} aria-hidden="true" />
        </a>
      )}
      {(record.confirmation || record.receiptId) && (
        <details className="pbk-outlook-details">
          <summary>Receipt details</summary>
          <dl>
            {record.confirmation && (
              <>
                <dt>Checked by</dt>
                <dd>{record.confirmation.confirmedBy}</dd>
                {Number.isFinite(confirmedAt.getTime()) && (
                  <>
                    <dt>Checked on</dt>
                    <dd>
                      <time dateTime={record.confirmation.confirmedAt}>
                        {confirmedAt.toLocaleString()}
                      </time>
                    </dd>
                  </>
                )}
              </>
            )}
            {record.receiptId && (
              <>
                <dt>Outlook reference</dt>
                <dd className="pbk-outlook-reference">{record.receiptId}</dd>
              </>
            )}
          </dl>
        </details>
      )}
      {(record.canConfirm || (record.state === 'delivered' && !record.confirmation)) &&
        !editing && (
          <div className="pbk-outlook-actions">
            <button
              type="button"
              disabled={searching}
              className="pbk-outlook-button is-primary"
              onClick={lookupReceipt}
            >
              <Search size={15} aria-hidden="true" />
              {searching ? 'Checking the inbox…' : 'Find inbox receipt'}
            </button>
            {record.canConfirm && (
              <button
                type="button"
                disabled={searching}
                className="pbk-outlook-button"
                onClick={() => setEditing(true)}
              >
                Add receipt link
              </button>
            )}
          </div>
        )}
      {lookupError && (
        <p role="alert" className="pbk-outlook-alert">
          {lookupError}
        </p>
      )}
      {foundReceipt && (
        <p role="status" className="pbk-outlook-description">
          Found a matching email in the inbox.
          {!record.confirmation && (
            <>
              {' '}
              <a href={foundReceipt} target="_blank" rel="noreferrer" className="pbk-outlook-link">
                Open matching receipt
              </a>
            </>
          )}
        </p>
      )}
      {record.canConfirm && editing && (
        <form className="pbk-outlook-form" onSubmit={save}>
          <label className="grid gap-1">
            Inbox receipt link
            <input
              type="url"
              autoFocus
              required
              maxLength={2048}
              value={receipt}
              onChange={(event) => setReceipt(event.target.value)}
              className="min-w-0 rounded-md border border-slate-600 bg-transparent px-2 py-1.5 text-slate-100"
            />
          </label>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={matched}
              onChange={(event) => setMatched(event.target.checked)}
            />
            I checked that the inbox message matches this email.
          </label>
          {error && (
            <p role="alert" className="pbk-outlook-alert">
              {error}
            </p>
          )}
          <div className="pbk-outlook-actions">
            <button
              type="submit"
              disabled={saving || !matched}
              className="pbk-outlook-button is-primary"
            >
              {saving ? 'Saving…' : 'Save confirmation'}
            </button>
            <button
              type="button"
              disabled={saving}
              className="pbk-outlook-button"
              onClick={() => {
                setEditing(false);
                setError('');
                setFoundReceipt('');
                setReceipt('');
                setMatched(false);
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
