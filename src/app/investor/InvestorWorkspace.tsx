import { PORTAL_IS_STAGING } from './portalEnvironment';
import { displayFact } from './displayFact.mjs';
import { clearPrivateSession } from './clientState.mjs';
import { useCallback, useEffect, useRef, useState } from 'react';
import PacketFiles, { type QueuedPacketFile } from './PacketFiles';
import {
  completeEmailCallback,
  isPasswordRecovery,
  PORTAL_API,
  portalRequest,
  PortalRequestError,
  uploadPortalAsset,
  type PortalMember,
} from './portalApi';
import './portal.css';

type Draft = { [key: string]: any; checks: Record<string, boolean> };
type InquiryFailure = {
  text: string;
  retryVersion?: number;
  needsPropertyReview?: boolean;
};
type InquiryDraft = {
  message: string;
  proposed: string;
  timing: string;
  requestKey: string;
  failure: InquiryFailure | null;
};
type Property = {
  [key: string]: any;
  id: string;
  revision: number;
  draft?: Draft;
  assets: any[];
  published?: any;
};
const blank: Draft = {
  title: '',
  address: '',
  city: '',
  state: '',
  zip: '',
  market: '',
  assetType: 'Single-family',
  owner: '',
  source: '',
  checkedAt: new Date().toISOString().slice(0, 10),
  summary: '',
  knownIssues: '',
  internalNotes: '',
  askingCents: null,
  rehabCents: null,
  arvCents: null,
  beds: null,
  baths: null,
  sqft: null,
  lotSqft: null,
  fictional: true,
  priceOnRequest: false,
  checks: { address: false, sources: false, estimates: false, rights: false, privacy: false },
};
const usd = (value: unknown) =>
  value === null || value === undefined
    ? 'Unknown'
    : new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: 'USD',
        maximumFractionDigits: 0,
      }).format(Number(value) / 100);
const checkLabels: Record<string, string> = {
  address: 'Address and property details verified',
  sources: 'Sources and checked dates recorded',
  estimates: 'Rehab and ARV clearly labeled estimates',
  rights: 'Rights confirmed for all investor-visible media',
  privacy: 'Investor copy contains no seller or internal information',
};
function investorError(error: Error, mode: string, signedIn: boolean) {
  if (error.message === 'Passwords do not match.') return error.message;
  if (/not approved|staff identity/i.test(error.message))
    return 'This account can’t open the investor portal. Check that you’re using the email from your application.';
  if (!signedIn && /email or password is incorrect/i.test(error.message))
    return 'Email or password is incorrect. Try again or use an email sign-in link.';
  if (!signedIn && /invalid or expired|fresh sign-in link/i.test(error.message))
    return mode === 'recovery'
      ? 'That recovery code is invalid or expired. Request a new code and use the newest email.'
      : 'That code is invalid or expired. Request a new sign-in link and use the newest email.';
  if (/File not available/i.test(error.message))
    return 'This file is no longer available. Refresh the property list and open the property details again.';
  return signedIn
    ? 'We couldn’t finish that action. Please try again.'
    : 'We couldn’t complete sign-in. Please try again in a moment.';
}
function PacketAssetLink({
  propertyId,
  asset,
  busy,
  act,
}: {
  propertyId: string;
  asset: { id: string; title: string };
  busy: boolean;
  act: (action: () => Promise<void>) => Promise<void>;
}) {
  const [link, setLink] = useState<{ url: string; expiresAt: number } | null>(null);
  const [feedback, setFeedback] = useState<'idle' | 'loading' | 'error' | 'expired'>('idle');
  const openLink = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (!link) return;
    openLink.current?.focus();
    const timer = window.setTimeout(
      () => {
        setLink(null);
        setFeedback('expired');
      },
      Math.max(0, link.expiresAt - Date.now())
    );
    return () => window.clearTimeout(timer);
  }, [link]);

  return (
    <div className="portal-file">
      {link ? (
        <p role="status">
          <a
            ref={openLink}
            href={link.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(event) => {
              if (Date.now() < link.expiresAt) return;
              event.preventDefault();
              setLink(null);
              setFeedback('expired');
            }}
          >
            Open {asset.title}
          </a>
          <span className="portal-muted"> · New tab</span>
        </p>
      ) : (
        <>
          {feedback === 'error' && (
            <p role="alert">We couldn’t prepare this file. Try again in a moment.</p>
          )}
          {feedback === 'expired' && (
            <p role="status">This link expired. Get a new one to open the file.</p>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void act(async () => {
                setFeedback('loading');
                const startedAt = Date.now();
                try {
                  const result = await portalRequest('file', { id: propertyId, assetId: asset.id });
                  const url = new URL(result.url);
                  if (
                    url.origin !== new URL(PORTAL_API).origin ||
                    !url.pathname.startsWith('/storage/v1/object/sign/') ||
                    !Number.isFinite(result.expiresIn) ||
                    result.expiresIn <= 0
                  ) {
                    throw new Error('Invalid private file link.');
                  }
                  setLink({
                    url: url.href,
                    expiresAt: startedAt + Math.min(result.expiresIn, 60) * 1000,
                  });
                  setFeedback('idle');
                } catch (problem) {
                  if (
                    problem instanceof PortalRequestError &&
                    [401, 403].includes(problem.status)
                  ) {
                    setFeedback('idle');
                    throw problem;
                  }
                  setFeedback('error');
                }
              })
            }
          >
            {feedback === 'loading'
              ? 'Preparing link…'
              : feedback === 'error'
                ? `Try again for ${asset.title}`
                : feedback === 'expired'
                  ? `Get a new link for ${asset.title}`
                  : `Get private link for ${asset.title}`}
          </button>
        </>
      )}
    </div>
  );
}

function Packet({
  p,
  busy,
  packetTab,
  setPacketTab,
  act,
  headingRef,
}: {
  p: any;
  busy: boolean;
  packetTab: string;
  setPacketTab: (value: string) => void;
  act: (action: () => Promise<void>) => Promise<void>;
  headingRef?: React.Ref<HTMLHeadingElement>;
}) {
  return (
    <section className="portal-panel" aria-label="Property packet">
      <div className="portal-line">
        <div>
          <p className="portal-eyebrow">
            {p.fictional
              ? PORTAL_IS_STAGING
                ? 'FICTIONAL STAGING SAMPLE'
                : 'FICTIONAL QA SAMPLE'
              : 'PRIVATE PROPERTY PACKET'}{' '}
            · VERSION {p.version}
          </p>
          <h2 ref={headingRef} tabIndex={headingRef ? -1 : undefined}>
            {p.title}
          </h2>
          <p>
            {p.address}, {p.city}, {p.state} {p.zip}
          </p>
        </div>
        <div className="portal-line">
          <span className="portal-chip">{p.status}</span>
          {headingRef && <a href="#investor-inquiry">Ask about this property</a>}
        </div>
      </div>
      <nav role="tablist" aria-label="Property packet tabs">
        {['Overview', 'Property record', 'Photos'].map((tab, index) => (
          <button
            key={tab}
            role="tab"
            aria-selected={packetTab === tab}
            tabIndex={packetTab === tab ? 0 : -1}
            onClick={() => setPacketTab(tab)}
            onKeyDown={(e) => {
              if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
                e.preventDefault();
                const n =
                  e.key === 'Home'
                    ? 0
                    : e.key === 'End'
                      ? 2
                      : (index + (e.key === 'ArrowRight' ? 1 : 2)) % 3;
                setPacketTab(['Overview', 'Property record', 'Photos'][n]);
                (e.currentTarget.parentElement?.children[n] as HTMLButtonElement)?.focus();
              }
            }}
          >
            {tab}
          </button>
        ))}
      </nav>
      {packetTab === 'Overview' ? (
        <>
          <div className="portal-eyebrow">Asking price</div>
          <p className="portal-price">
            {p.priceOnRequest ? 'Price on request' : usd(p.askingCents)}
          </p>
          <h3 className="portal-section-label">Property summary</h3>
          <p>{p.summary || 'No summary provided.'}</p>
          <h3 className="portal-section-label">Known issues</h3>
          <p>{p.knownIssues || 'Not provided. Complete your own due diligence.'}</p>
          <div className="portal-grid">
            <div className="portal-fact">
              <span>Estimated repairs</span>
              <strong>{usd(p.rehabCents)}</strong>
            </div>
            <div className="portal-fact">
              <span>After-repair value · estimate</span>
              <strong>{usd(p.arvCents)}</strong>
            </div>
          </div>
        </>
      ) : packetTab === 'Property record' ? (
        <>
          <dl className="portal-facts">
            {[
              ['Asset type', p.assetType],
              ['Bedrooms', p.beds],
              ['Bathrooms', p.baths],
              ['Living area, sq ft', p.sqft],
              ['Lot area, sq ft', p.lotSqft],
              ['Occupancy', p.occupancy],
              ['Condition', p.condition],
            ].map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{displayFact(v)}</dd>
              </div>
            ))}
          </dl>
          <p>
            Source: {p.source} · Checked {p.checkedAt}
          </p>
          <p className="portal-muted">
            Unknown means no verified fact was supplied. Values and estimates are informational, not
            a guarantee.
          </p>
        </>
      ) : (
        <div className="portal-empty">
          {p.assets?.filter((a: any) => a.kind === 'photo').length
            ? 'Approved photos are available below.'
            : 'No approved photos yet.'}
        </div>
      )}
      {p.assets?.length > 0 && (
        <>
          <div className="portal-assets">
            {p.assets.map((asset: { id: string; title: string }) => (
              <PacketAssetLink
                key={JSON.stringify([p.id, p.version, asset.id])}
                propertyId={p.id}
                asset={asset}
                busy={busy}
                act={act}
              />
            ))}
          </div>
          <p className="portal-muted">Private file links expire after one minute.</p>
        </>
      )}
    </section>
  );
}

export function PortalConfirm({
  text,
  onConfirm,
  onCancel,
}: {
  text: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const prior = document.activeElement as HTMLElement;
    dialog.current?.showModal();
    return () => prior?.focus();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="pbk-portal portal-confirm"
      onCancel={onCancel}
      aria-label={PORTAL_IS_STAGING ? 'Confirm staging property change' : 'Confirm property change'}
    >
      <h2>Confirm property change</h2>
      <p>{text}</p>
      <div className="portal-actions">
        <button autoFocus onClick={onCancel}>
          Cancel
        </button>
        <button className="portal-primary" onClick={onConfirm}>
          Confirm change
        </button>
      </div>
    </dialog>
  );
}
export function InvestorWorkspace({
  staffMode = false,
  onDirtyChange,
}: {
  staffMode?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [member, setMember] = useState<PortalMember | null>(null),
    [email, setEmail] = useState(''),
    [code, setCode] = useState(''),
    [codeSent, setCodeSent] = useState(false);
  const [loginMode, setLoginMode] = useState('password'),
    [password, setPassword] = useState(''),
    [confirmPassword, setConfirmPassword] = useState(''),
    [passwordSetup, setPasswordSetup] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [properties, setProperties] = useState<Property[]>([]),
    [inquiries, setInquiries] = useState<any[]>([]),
    [saved, setSaved] = useState<string[]>([]);
  const [lastLoadedAt, setLastLoadedAt] = useState<number | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const loadFeedback = useRef<HTMLDivElement>(null);
  const [view, setView] = useState(staffMode ? 'Property log' : 'Inventory'),
    [selected, setSelected] = useState<Property | null>(null),
    [draft, setDraft] = useState<Draft>({ ...blank, checks: { ...blank.checks } }),
    [editing, setEditing] = useState(false),
    [dirty, setDirty] = useState(false),
    [preview, setPreview] = useState<any>(null),
    [history, setHistory] = useState<any[] | null>(null);
  const [search, setSearch] = useState(''),
    [filter, setFilter] = useState('All'),
    [assetFilter, setAssetFilter] = useState('All'),
    [maxPrice, setMaxPrice] = useState(''),
    [packetTab, setPacketTab] = useState('Overview');
  const [message, setMessage] = useState(''),
    [proposed, setProposed] = useState(''),
    [timing, setTiming] = useState(''),
    [requestKey, setRequestKey] = useState<string>(() => crypto.randomUUID()),
    [receipt, setReceipt] = useState<any>(null);
  const [inquiryFailure, setInquiryFailure] = useState<InquiryFailure | null>(null);
  const inquiryDrafts = useRef(new Map<string, InquiryDraft>());
  const inquiryFailureRef = useRef<HTMLDivElement>(null);
  const packetHeading = useRef<HTMLHeadingElement>(null);
  const inquiryReceipt = useRef<HTMLHeadingElement>(null);
  const emptySaved = useRef<HTMLElement>(null);
  const inquiriesHeading = useRef<HTMLHeadingElement>(null);
  const [savedFeedback, setSavedFeedback] = useState<{ id: string; text: string } | null>(null);
  const [packetFiles, setPacketFiles] = useState<QueuedPacketFile[]>([]);
  const hasQueuedFiles = packetFiles.length > 0;
  const hasUnsavedChanges = dirty || hasQueuedFiles;
  const sessionGeneration = useRef(0);
  const [accessMembers, setAccessMembers] = useState<any[]>([]),
    [investorEmail, setInvestorEmail] = useState(''),
    [contactId, setContactId] = useState('');
  const [confirmation, setConfirmation] = useState<{ command: string; status?: string } | null>(
    null
  );
  const clearPrivateState = useCallback(() => {
    sessionGeneration.current++;
    inquiryDrafts.current.clear();
    setNotice('');
    setInquiryFailure(null);
    setSavedFeedback(null);
    setLastLoadedAt(null);
    setLoadFailed(false);
    clearPrivateSession(
      {
        member: setMember,
        selected: setSelected,
        preview: setPreview,
        history: setHistory,
        receipt: setReceipt,
        accessMembers: setAccessMembers,
        code: setCode,
        codeSent: setCodeSent,
        loginMode: setLoginMode,
        password: setPassword,
        confirmPassword: setConfirmPassword,
        passwordSetup: setPasswordSetup,
        properties: setProperties,
        inquiries: setInquiries,
        saved: setSaved,
        message: setMessage,
        view: setView,
        draft: setDraft,
        editing: setEditing,
        dirty: setDirty,
        packetFiles: setPacketFiles,
        confirmation: setConfirmation,
        search: setSearch,
        filter: setFilter,
        assetFilter: setAssetFilter,
        maxPrice: setMaxPrice,
        packetTab: setPacketTab,
        proposed: setProposed,
        timing: setTiming,
        requestKey: setRequestKey,
        investorEmail: setInvestorEmail,
        contactId: setContactId,
      },
      blank,
      staffMode
    );
  }, [staffMode]);
  const refresh = useCallback(async () => {
    const generation = sessionGeneration.current;
    setLoadFailed(false);
    try {
      const [p, i, s] = await Promise.all([
        portalRequest('list'),
        portalRequest('inquiries'),
        portalRequest('saved'),
      ]);
      if (generation !== sessionGeneration.current) return null;
      const refreshedProperties: Property[] = p.properties;
      setProperties(refreshedProperties);
      setInquiries(i.inquiries);
      setSaved(s.ids);
      setLastLoadedAt(Date.now());
      return refreshedProperties;
    } catch (problem) {
      if (generation !== sessionGeneration.current) return null;
      if (
        staffMode ||
        (problem instanceof PortalRequestError && [401, 403].includes(problem.status))
      ) {
        throw problem;
      }
      setLoadFailed(true);
      return null;
    }
  }, [staffMode]);
  useEffect(() => {
    if (loadFailed) loadFeedback.current?.focus();
  }, [loadFailed]);
  const enterWorkspace = useCallback(async () => {
    const r = await portalRequest('session');
    if (
      (staffMode && r.member.role === 'investor') ||
      (!staffMode && r.member.role !== 'investor')
    ) {
      await portalRequest('logout');
      throw new Error(
        staffMode
          ? 'Staff access is required for the property log.'
          : 'Use the staff property log for this staff identity.'
      );
    }
    setMember(r.member);
    await refresh();
  }, [staffMode, refresh]);
  useEffect(() => {
    let active = true;
    setBusy(true);
    void completeEmailCallback()
      .then(async (received) => {
        if (received && active) {
          if (isPasswordRecovery()) setPasswordSetup(true);
          else await enterWorkspace();
        }
      })
      .catch((e) => {
        if (active) {
          clearPrivateState();
          setError(
            staffMode
              ? (e as Error).message
              : 'That sign-in link couldn’t open the portal. Request a new link and use the newest email.'
          );
        }
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [clearPrivateState, enterWorkspace, staffMode]);
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const protect = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, [hasUnsavedChanges]);
  useEffect(() => onDirtyChange?.(hasUnsavedChanges), [hasUnsavedChanges, onDirtyChange]);
  useEffect(() => {
    const expired = () => {
      clearPrivateState();
      setError('Your session expired. Sign in again.');
    };
    window.addEventListener('pbk-portal-expired', expired);
    return () => window.removeEventListener('pbk-portal-expired', expired);
  }, [clearPrivateState]);
  useEffect(() => {
    if (!member) return;
    const revalidate = () => {
      if (document.visibilityState === 'visible')
        void portalRequest('session').catch(() => {
          clearPrivateState();
          setError('Your session expired. Sign in again.');
        });
    };
    document.addEventListener('visibilitychange', revalidate);
    return () => document.removeEventListener('visibilitychange', revalidate);
  }, [member, clearPrivateState]);
  const errorSummary = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) {
      errorSummary.current?.focus();
      errorSummary.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
  }, [error]);
  useEffect(() => {
    if (inquiryFailure) inquiryFailureRef.current?.focus();
  }, [inquiryFailure]);
  useEffect(() => {
    if (receipt) inquiryReceipt.current?.focus();
  }, [receipt]);
  async function act(action: () => Promise<void>, failureMessage?: string) {
    const generation = sessionGeneration.current;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await action();
    } catch (e) {
      if (generation !== sessionGeneration.current) return;
      const problem = e instanceof Error ? e : new Error('Unable to complete this action.');
      if (/session expired|Sign in again|not approved|Sign in to continue/i.test(problem.message)) {
        clearPrivateState();
        setError(staffMode ? problem.message : investorError(problem, loginMode, Boolean(member)));
      } else {
        setError(
          staffMode
            ? problem.message
            : failureMessage || investorError(problem, loginMode, Boolean(member))
        );
      }
    } finally {
      setBusy(false);
    }
  }
  function clearFilters() {
    setSearch('');
    setFilter('All');
    setAssetFilter('All');
    setMaxPrice('');
  }
  function rememberInquiryDraft() {
    if (!selected || receipt || !(message || proposed || timing || inquiryFailure)) return;
    inquiryDrafts.current.set(selected.id, {
      message,
      proposed,
      timing,
      requestKey,
      failure: inquiryFailure,
    });
  }
  function openInvestorProperty(property: Property) {
    if (selected?.id !== property.id) {
      rememberInquiryDraft();
      const draft = inquiryDrafts.current.get(property.id);
      inquiryDrafts.current.delete(property.id);
      setReceipt(null);
      setInquiryFailure(draft?.failure ?? null);
      setRequestKey(draft?.requestKey ?? crypto.randomUUID());
      setMessage(draft?.message ?? '');
      setProposed(draft?.proposed ?? '');
      setTiming(draft?.timing ?? '');
      setNotice(draft && !draft.failure ? 'Your draft for this property is still here.' : '');
    }
    setSelected(property);
    requestAnimationFrame(() => packetHeading.current?.focus());
  }
  function refreshWorkspace() {
    void act(async () => {
      const latest = await refresh();
      if (!latest || staffMode) return;
      const currentProperty = latest.find((property) => property.id === selected?.id);
      if (selected && !currentProperty) {
        setSelected(null);
        setReceipt(null);
        setInquiryFailure(null);
        setNotice('This property is no longer available in the portal.');
        requestAnimationFrame(() => document.getElementById('investor-workspace-title')?.focus());
      } else if (selected && currentProperty) {
        setSelected(currentProperty);
        if (inquiryFailure?.needsPropertyReview) {
          setInquiryFailure(null);
          setPacketTab('Overview');
          setNotice('Updated property details are open. Your inquiry draft is still here.');
          requestAnimationFrame(() => packetHeading.current?.focus());
          return;
        }
        setNotice(
          selected.version === currentProperty.version
            ? 'Properties, saved items, and inquiries are up to date.'
            : inquiryFailure?.retryVersion !== undefined
              ? 'This property’s details changed. You can still retry your original inquiry.'
              : 'This property’s details changed. Review the updated details before sending an inquiry.'
        );
      } else {
        setNotice('Properties, saved items, and inquiries are up to date.');
        if (lastLoadedAt === null)
          requestAnimationFrame(() => document.getElementById('investor-workspace-title')?.focus());
      }
    });
  }
  async function sendInquiry(property: Property) {
    const generation = sessionGeneration.current;
    const version = inquiryFailure?.retryVersion ?? property.version;
    setInquiryFailure(null);
    try {
      const { inquiry } = await portalRequest('inquire', {
        id: property.id,
        key: requestKey,
        version,
        message,
        proposedCents: proposed ? Math.round(Number(proposed) * 100) : null,
        timing,
      });
      if (generation !== sessionGeneration.current) return;
      if (!inquiry?.id) throw new Error('Missing inquiry confirmation.');
      setReceipt(inquiry);
      setInquiries((items) => [inquiry, ...items.filter((item) => item.id !== inquiry.id)]);
    } catch (problem) {
      if (generation !== sessionGeneration.current) return;
      if (problem instanceof PortalRequestError && problem.status < 500 && problem.status !== 408) {
        if (problem.status === 401 || problem.status === 403) throw problem;
        if (problem.status === 409 && problem.message.startsWith('Property version changed.')) {
          setInquiryFailure({
            needsPropertyReview: true,
            text: 'The property details changed before your inquiry could be sent. Review the latest details before sending. Your draft is still here.',
          });
          return;
        }
        setInquiryFailure({
          text:
            problem.status === 409 || problem.status === 404
              ? 'This property or inquiry may have changed. Check My inquiries first, then refresh and open the property again to review its latest details.'
              : problem.status === 429
                ? 'Please wait a moment before trying again. Your message is still here.'
                : 'We couldn’t accept this inquiry. Check your message and optional details, then try again.',
        });
      } else {
        setInquiryFailure({
          retryVersion: version,
          text: 'We couldn’t confirm whether your inquiry arrived. Try sending the same inquiry again. It won’t create a duplicate.',
        });
      }
    }
  }
  function leaveEditor() {
    if (busy) return false;
    if (hasUnsavedChanges) {
      const changes = [dirty && 'unsaved property changes', hasQueuedFiles && 'queued files']
        .filter(Boolean)
        .join(' and ');
      if (!window.confirm(`Discard ${changes}?`)) return false;
    }
    setEditing(false);
    setDirty(false);
    setPacketFiles([]);
    return true;
  }
  function edit(p: Property | null) {
    if (!leaveEditor()) return;
    setSelected(p);
    setDraft(p?.draft ? structuredClone(p.draft) : { ...blank, checks: { ...blank.checks } });
    setEditing(true);
    setPreview(null);
    setHistory(null);
  }
  function change(key: string, value: unknown) {
    setDraft((d) => ({ ...d, [key]: value }));
    setDirty(true);
    setPreview(null);
  }
  async function save() {
    const r = await portalRequest('save', {
      id: selected?.id,
      revision: selected?.revision,
      draft,
    });
    setSelected(r.property);
    setDraft(r.property.draft);
    setDirty(false);
    setPreview(null);
    await refresh();
    setNotice(
      'Draft saved privately. Investors cannot see this revision until it is reviewed and released.'
    );
  }
  async function doPreview() {
    if (dirty) throw new Error('Save your draft before previewing.');
    const r = await portalRequest('preview', { id: selected?.id });
    setPreview(r.property);
    setNotice('Investor preview recorded. Review the packet before releasing.');
  }
  async function uploadPacketFiles(property: Property) {
    const generation = sessionGeneration.current;
    let revision = property.revision;
    for (const entry of packetFiles) {
      const form = new FormData();
      form.set('id', property.id);
      form.set('revision', String(revision));
      form.set('uploadRequestId', entry.id);
      form.set('file', entry.file);
      form.set('title', entry.file.name);
      form.set('rights', entry.rights.trim());
      form.set('alt', entry.alt.trim());
      form.set('buyerVisible', 'true');
      try {
        const { property: updated } = (await uploadPortalAsset(form)) as { property: Property };
        if (generation !== sessionGeneration.current) return;
        revision = updated.revision;
        setSelected(updated);
        setProperties((current) => current.map((p) => (p.id === updated.id ? updated : p)));
        setPacketFiles((current) => current.filter((file) => file.id !== entry.id));
        setPreview(null);
      } catch (cause) {
        if (generation !== sessionGeneration.current) return;
        const message =
          cause instanceof TypeError ||
          cause instanceof DOMException ||
          cause instanceof SyntaxError
            ? 'Upload could not be confirmed. Retry uses the same draft revision. If it changed, reopen the draft to check its attachments.'
            : (cause as Error).message;
        setPacketFiles((current) =>
          current.map((file) => (file.id === entry.id ? { ...file, error: message } : file))
        );
        return;
      }
    }
    setNotice('Files attached privately. Review and release a new version to share them.');
  }
  async function transition(command: string, status?: string) {
    if (dirty) throw new Error('Save or discard your changes first.');
    setConfirmation({ command, status });
  }
  async function applyTransition(command: string, status?: string) {
    if (dirty) throw new Error('Save or discard your changes first.');
    const r = await portalRequest(command, {
      id: selected?.id,
      revision: selected?.revision,
      status,
    });
    setSelected(r.property);
    setPreview(null);
    await refresh();
    setNotice(
      command === 'release'
        ? PORTAL_IS_STAGING
          ? 'Reviewed version released to approved staging investors.'
          : 'Reviewed version released to approved investors.'
        : command === 'withdraw'
          ? 'Property withdrawn. History is preserved.'
          : 'Status updated.'
    );
  }
  const input = (key: string, label: string, kind = 'text') => (
    <label key={key}>
      {label}
      <input
        type={kind}
        value={draft[key] ?? ''}
        onChange={(e) =>
          change(
            key,
            kind === 'number'
              ? e.target.value === ''
                ? null
                : Number(e.target.value)
              : e.target.value
          )
        }
        min={kind === 'number' ? 0 : undefined}
      />
    </label>
  );
  const moneyInput = (key: string, label: string) => (
    <label key={key}>
      {label}
      <input
        type="number"
        min="0"
        step="0.01"
        value={draft[key] === null ? '' : draft[key] / 100}
        onChange={(e) =>
          change(key, e.target.value === '' ? null : Math.round(Number(e.target.value) * 100))
        }
      />
    </label>
  );
  if (passwordSetup)
    return (
      <div className={`pbk-portal ${staffMode ? 'portal-staff' : ''}`}>
        <section className="portal-login">
          <p className="portal-eyebrow">PBK · PRIVATE ACCOUNT</p>
          <h1>Set your password.</h1>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void act(async () => {
                if (password !== confirmPassword) throw new Error('Passwords do not match.');
                try {
                  await portalRequest('setPassword', { password });
                } finally {
                  setPassword('');
                  setConfirmPassword('');
                }
                setPasswordSetup(false);
                await enterWorkspace();
                setNotice('Password updated. You can use it the next time you sign in.');
              });
            }}
          >
            <label>
              New password
              <input
                type="password"
                autoComplete="new-password"
                minLength={12}
                maxLength={128}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <p className="portal-muted">
              Use 12–128 characters. A password manager can create one for you.
            </p>
            <label>
              Confirm new password
              <input
                type="password"
                autoComplete="new-password"
                minLength={12}
                maxLength={128}
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
            </label>
            <button className="portal-primary" disabled={busy}>
              {busy ? 'Updating…' : 'Save password'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  await portalRequest('logout');
                  clearPrivateState();
                })
              }
            >
              Cancel and sign out
            </button>
          </form>
          {error && (
            <p ref={errorSummary} tabIndex={-1} role="alert" className="portal-error">
              {error}
            </p>
          )}
        </section>
      </div>
    );
  if (!member)
    return (
      <div className={`pbk-portal ${staffMode ? 'portal-staff' : ''}`}>
        <section className="portal-login">
          <p className="portal-eyebrow">
            PROBONO KEY REALTY ·{' '}
            {staffMode
              ? 'PRIVATE STAFF PROPERTY LOG'
              : PORTAL_IS_STAGING
                ? 'PRIVATE STAGING'
                : 'PRIVATE INVESTOR ACCESS'}
          </p>
          <h1>{staffMode ? 'Staff sign-in.' : 'Investor sign-in.'}</h1>
          <p>
            {staffMode
              ? 'Use your approved staff email and password. This is separate from your Command Center team session.'
              : 'Use the email you gave PBK when you applied for investor access.'}
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void act(async () => {
                if (loginMode === 'password') {
                  try {
                    await portalRequest('authPassword', { email, password });
                  } finally {
                    setPassword('');
                  }
                  await enterWorkspace();
                } else if (loginMode === 'recovery') {
                  await portalRequest('verifyRecovery', { email, code });
                  setCode('');
                  setPasswordSetup(true);
                } else if (!codeSent) {
                  await portalRequest('authStart', { email });
                  setCodeSent(true);
                  setNotice(
                    'Check your email. If you have access, we’ll send a sign-in link. Open the newest link, or paste it below.'
                  );
                } else {
                  await portalRequest('authVerify', { email, code });
                  await enterWorkspace();
                }
              });
            }}
          >
            <label>
              Email address
              <input
                type="email"
                name="portal-email"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
            {loginMode === 'password' && (
              <label>
                Password
                <input
                  type="password"
                  autoComplete="current-password"
                  required
                  maxLength={256}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
            )}
            {loginMode !== 'password' && codeSent && (
              <label>
                {loginMode === 'recovery'
                  ? 'Password recovery code'
                  : 'Sign-in code or complete email link'}
                <input
                  autoComplete="one-time-code"
                  inputMode={loginMode === 'recovery' ? 'numeric' : undefined}
                  pattern={loginMode === 'recovery' ? '[0-9]{6,10}' : undefined}
                  maxLength={loginMode === 'recovery' ? 10 : undefined}
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </label>
            )}
            <button className="portal-primary" disabled={busy}>
              {busy
                ? loginMode === 'password'
                  ? 'Signing in…'
                  : 'Please wait…'
                : loginMode === 'recovery'
                  ? 'Continue to set password'
                  : loginMode === 'password'
                    ? 'Sign in'
                    : codeSent
                      ? 'Verify and sign in'
                      : 'Email my sign-in link'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setLoginMode(loginMode === 'password' ? 'email' : 'password');
                setPassword('');
                setCode('');
                setCodeSent(false);
                setError('');
                setNotice('');
              }}
            >
              {loginMode === 'password' ? 'Use an email link instead' : 'Use password instead'}
            </button>
            {loginMode === 'password' && (
              <button
                type="button"
                disabled={busy}
                onClick={(e) => {
                  const emailInput = e.currentTarget.form?.elements.namedItem(
                    'portal-email'
                  ) as HTMLInputElement;
                  if (!emailInput?.reportValidity()) return;
                  setPassword('');
                  void act(async () => {
                    await portalRequest('recoverPassword', { email });
                    setLoginMode('recovery');
                    setCodeSent(true);
                    setCode('');
                    setNotice(
                      'Check your email. If you have an account with access, we’ll send a code. Enter the code from the newest email below.'
                    );
                  });
                }}
              >
                Forgot password?
              </button>
            )}
            {loginMode === 'recovery' && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    await portalRequest('recoverPassword', { email });
                    setCode('');
                    setNotice(
                      'If you have an account with access, we’ll send another code. Use the newest email.'
                    );
                  })
                }
              >
                Send a new recovery code
              </button>
            )}
            {loginMode === 'email' && codeSent && (
              <button
                type="button"
                onClick={() => {
                  setCodeSent(false);
                  setCode('');
                  setError('');
                  setNotice('');
                }}
              >
                Use another email
              </button>
            )}
          </form>
          {loginMode === 'password' && (
            <p className="portal-muted">
              First time here? Use an email link, then choose Set or change password.
            </p>
          )}
          {error && (
            <p ref={errorSummary} tabIndex={-1} role="alert" className="portal-error">
              {error}
            </p>
          )}
          {notice && (
            <p role="status" className="portal-notice">
              {notice}
            </p>
          )}
          {staffMode ? (
            <a href="/">Back to Command Center</a>
          ) : (
            <>
              <a href="https://www.probonokeyrealty.com/investors#investor-application">
                Apply for investor access
              </a>
              <p className="portal-muted">
                PBK team members sign in through the private Command Center.
              </p>
            </>
          )}
          <p className="portal-muted">
            {staffMode
              ? 'Approved staff accounts only.'
              : PORTAL_IS_STAGING
                ? 'Staging only. No public inventory.'
                : 'Only approved accounts can view private inventory.'}{' '}
            Your sign-in stays in this tab; refreshing asks you to sign in again.
          </p>
        </section>
      </div>
    );
  const list = properties.filter((p) => {
    const d = staffMode ? p.draft! : p;
    return (
      (!search ||
        `${d.title} ${d.address} ${d.market}`.toLowerCase().includes(search.toLowerCase())) &&
      (filter === 'All' || p.status === filter) &&
      (assetFilter === 'All' || d.assetType === assetFilter) &&
      (!maxPrice || d.askingCents === null || d.askingCents <= Number(maxPrice) * 100) &&
      (view !== 'Saved properties' || saved.includes(p.id))
    );
  });
  return (
    <div className={`pbk-portal ${staffMode ? 'portal-staff' : ''}`}>
      {confirmation && (
        <PortalConfirm
          text={
            confirmation.command === 'release'
              ? PORTAL_IS_STAGING
                ? 'Release this reviewed version to approved staging investors?'
                : 'Release this reviewed version to approved investors?'
              : confirmation.command === 'withdraw'
                ? PORTAL_IS_STAGING
                  ? 'Withdraw this property from staging investor access?'
                  : 'Withdraw this property from investor access?'
                : `Change published status to ${confirmation.status}?`
          }
          onCancel={() => setConfirmation(null)}
          onConfirm={() => {
            const action = confirmation;
            setConfirmation(null);
            void act(() => applyTransition(action.command, action.status));
          }}
        />
      )}
      <header className="portal-header">
        <a className="portal-wordmark" href="https://www.probonokeyrealty.com/">
          PBK <span>{staffMode ? 'Property log' : 'Private investors'}</span>
        </a>
        <div className="portal-line">
          <span className="portal-chip">
            {PORTAL_IS_STAGING ? 'STAGING' : 'PRIVATE'} · {member.role}
          </span>
          <button
            disabled={busy}
            onClick={() => {
              if (!leaveEditor()) return;
              setPassword('');
              setConfirmPassword('');
              setError('');
              setPasswordSetup(true);
            }}
          >
            Set or change password
          </button>
          <button
            disabled={busy}
            onClick={() =>
              act(async () => {
                if (!leaveEditor()) return;
                await portalRequest('logout');
                clearPrivateState();
              })
            }
          >
            Sign out
          </button>
        </div>
      </header>
      <div className="portal-hero">
        <p className="portal-eyebrow">
          {staffMode ? 'PREPARE · REVIEW · RELEASE' : 'CRITERIA · EVIDENCE · NEXT STEP'}
        </p>
        <h1 id="investor-workspace-title" tabIndex={-1}>
          {staffMode ? 'The property log.' : 'Explore investment properties'}
        </h1>
        <p>
          {staffMode
            ? 'One place to prepare a property, release a reviewed packet and see investor inquiries.'
            : 'Review property details, save the ones that fit, and ask the PBK team a question.'}
        </p>
      </div>
      <nav
        className="portal-tabs"
        aria-label={staffMode ? 'Property log navigation' : 'Investor navigation'}
      >
        {[
          staffMode ? 'Property log' : 'Inventory',
          ...(staffMode ? [] : ['Saved properties']),
          'My inquiries',
          ...(staffMode ? ['Activity'] : []),
          ...(staffMode && member.role === 'reviewer' ? ['Investor access'] : []),
        ].map((name) => (
          <button
            key={name}
            aria-pressed={view === name}
            onClick={() => {
              if (leaveEditor()) {
                if (!staffMode) rememberInquiryDraft();
                setView(name);
                setSelected(null);
                setReceipt(null);
                setInquiryFailure(null);
                setNotice('');
                setError('');
                setSavedFeedback(null);
                if (name === 'Activity')
                  void act(async () => setHistory((await portalRequest('history')).events));
                if (name === 'Investor access')
                  void act(async () => setAccessMembers((await portalRequest('members')).members));
              }
            }}
          >
            {name === 'Inventory'
              ? 'Properties'
              : staffMode && name === 'My inquiries'
                ? 'Investor inquiries'
                : name}
          </button>
        ))}
        <a href="https://www.probonokeyrealty.com/investors#investor-application">
          {staffMode ? 'Buy Box' : 'Share your buying criteria'}
        </a>
        <button disabled={busy} onClick={refreshWorkspace}>
          Refresh
        </button>
      </nav>
      {error && (
        <p ref={errorSummary} tabIndex={-1} role="alert" className="portal-error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="portal-notice">
          {notice}
        </p>
      )}
      {!staffMode && loadFailed && (
        <div ref={loadFeedback} tabIndex={-1} className="portal-error">
          <div role="alert">
            <strong>
              {lastLoadedAt === null
                ? 'We couldn’t load your properties'
                : 'We couldn’t check for updates'}
            </strong>
            <p>
              {lastLoadedAt === null ? (
                'You’re signed in. Try loading the portal again.'
              ) : (
                <>
                  Your last loaded results are still here. Last updated{' '}
                  <time dateTime={new Date(lastLoadedAt).toISOString()}>
                    {new Date(lastLoadedAt).toLocaleString()}
                  </time>
                  .
                </>
              )}
            </p>
          </div>
          <button type="button" disabled={busy} onClick={refreshWorkspace}>
            {lastLoadedAt === null ? 'Try loading again' : 'Try refreshing again'}
          </button>
        </div>
      )}
      {!staffMode && lastLoadedAt === null ? (
        !loadFailed && (
          <section className="portal-panel">
            <p role="status">Loading your properties…</p>
          </section>
        )
      ) : editing && staffMode ? (
        <>
          <section className="portal-panel">
            <div className="portal-line">
              <h2>{selected ? 'Edit property' : 'Add a house'}</h2>
              <span className="portal-chip">
                {dirty ? 'UNSAVED CHANGES' : selected?.status || 'NEW DRAFT'}
              </span>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!busy) void act(save);
              }}
            >
              <fieldset disabled={busy}>
                <legend>Property</legend>
                <div className="portal-grid">
                  {input('title', 'Property title')}
                  {input('address', 'Street address')}
                  {input('city', 'City')}
                  {input('state', 'State · two letters')}
                  {input('zip', 'ZIP code')}
                  {input('market', 'Market')}
                  <label>
                    Asset type
                    <select
                      value={draft.assetType}
                      onChange={(e) => change('assetType', e.target.value)}
                    >
                      {['Single-family', '2–4 units', '5+ units', 'Land', 'Commercial'].map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </select>
                  </label>
                  {input('owner', 'Staff owner')}
                  {input('beds', 'Bedrooms', 'number')}
                  {input('baths', 'Bathrooms', 'number')}
                  {input('sqft', 'Living area, sq ft', 'number')}
                  {input('lotSqft', 'Lot area, sq ft', 'number')}
                  {input('occupancy', 'Occupancy')}
                  {input('condition', 'Condition')}
                </div>
              </fieldset>
              <fieldset disabled={busy}>
                <legend>Numbers and sources</legend>
                <div className="portal-grid">
                  {moneyInput('askingCents', 'Asking price, USD')}
                  {moneyInput('rehabCents', 'Rehab estimate, USD')}
                  {moneyInput('arvCents', 'ARV estimate, USD')}
                  {input('source', 'Fact / estimate source')}
                  {input('checkedAt', 'Checked date', 'date')}
                </div>
                <label className="portal-check">
                  <input
                    type="checkbox"
                    checked={draft.priceOnRequest}
                    onChange={(e) => change('priceOnRequest', e.target.checked)}
                  />{' '}
                  Price on request
                </label>
              </fieldset>
              <fieldset disabled={busy}>
                <legend>Investor copy</legend>
                <label>
                  Summary
                  <textarea
                    value={draft.summary}
                    onChange={(e) => change('summary', e.target.value)}
                  />
                </label>
                <label>
                  Known issues / diligence notes
                  <textarea
                    value={draft.knownIssues}
                    onChange={(e) => change('knownIssues', e.target.value)}
                  />
                </label>
                <label className="portal-check">
                  <input
                    type="checkbox"
                    checked={draft.fictional}
                    onChange={(e) => change('fictional', e.target.checked)}
                  />{' '}
                  {PORTAL_IS_STAGING ? 'Fictional staging sample' : 'Fictional QA sample'}
                </label>
              </fieldset>
              <fieldset disabled={busy}>
                <legend>Internal only</legend>
                <label>
                  Internal staff notes
                  <textarea
                    value={draft.internalNotes}
                    onChange={(e) => change('internalNotes', e.target.value)}
                  />
                </label>
                <p className="portal-muted">These notes never enter the investor response.</p>
              </fieldset>
              <fieldset disabled={busy}>
                <legend>Review checklist</legend>
                {Object.entries(checkLabels).map(([key, label]) => (
                  <label key={key} className="portal-check">
                    <input
                      type="checkbox"
                      checked={draft.checks[key]}
                      onChange={(e) =>
                        change('checks', { ...draft.checks, [key]: e.target.checked })
                      }
                    />
                    {label}
                  </label>
                ))}
              </fieldset>
              <div className="portal-actions">
                <button className="portal-primary" disabled={busy}>
                  Save draft
                </button>
                <button type="button" disabled={busy} onClick={leaveEditor}>
                  Back to property log
                </button>
                {selected && (
                  <button
                    type="button"
                    disabled={busy || hasUnsavedChanges}
                    onClick={() => act(doPreview)}
                  >
                    Preview as investor
                  </button>
                )}
                {selected && member.role === 'reviewer' && (
                  <>
                    <button
                      type="button"
                      disabled={busy || hasUnsavedChanges || !preview}
                      onClick={() => act(() => transition('release'))}
                    >
                      Release reviewed version
                    </button>
                    {selected.published &&
                      ['Available', 'Under review', 'Under contract'].includes(
                        selected.published.status
                      ) && (
                        <label>
                          Published availability
                          <select
                            disabled={busy || dirty}
                            value={selected.published.status}
                            onChange={(e) => void act(() => transition('status', e.target.value))}
                          >
                            <option>{selected.published.status}</option>
                            {(
                              {
                                Available: ['Under review', 'Under contract'],
                                'Under review': ['Available', 'Under contract'],
                                'Under contract': ['Sold', 'Available'],
                              } as Record<string, string[]>
                            )[selected.published.status]?.map((status) => (
                              <option key={status}>{status}</option>
                            ))}
                          </select>
                        </label>
                      )}
                    <button
                      type="button"
                      disabled={busy || dirty}
                      onClick={() => act(() => transition('withdraw'))}
                    >
                      Withdraw property
                    </button>
                  </>
                )}
                {selected && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      act(async () =>
                        setHistory((await portalRequest('history', { id: selected.id })).events)
                      )
                    }
                  >
                    View property history
                  </button>
                )}
              </div>
            </form>
          </section>
          {selected && (
            <PacketFiles
              propertyLabel={
                [selected.draft?.title, selected.draft?.address].filter(Boolean).join(' · ') ||
                selected.id
              }
              assets={selected.assets}
              files={packetFiles}
              setFiles={setPacketFiles}
              busy={busy}
              dirty={dirty}
              onUpload={() => void act(() => uploadPacketFiles(selected))}
            />
          )}
          {preview && (
            <Packet
              p={preview}
              busy={busy}
              packetTab={packetTab}
              setPacketTab={setPacketTab}
              act={act}
            />
          )}
        </>
      ) : view === 'Investor access' ? (
        <section className="portal-panel">
          <h2>Approved investor access</h2>
          <p>
            Approve an email only after reviewing its Buy Box. This saves access permission; it does
            not send an invitation or a marketing message.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void act(async () => {
                if (
                  !window.confirm(
                    `Approve private ${PORTAL_IS_STAGING ? 'staging ' : ''}investor access for ${investorEmail}?`
                  )
                )
                  return;
                await portalRequest('approveInvestor', {
                  email: investorEmail,
                  highLevelContactId: contactId,
                });
                setAccessMembers((await portalRequest('members')).members);
                setNotice(
                  'Investor email approved. They can request their own sign-in code from the private portal.'
                );
                setInvestorEmail('');
                setContactId('');
              });
            }}
          >
            <div className="portal-grid">
              <label>
                Investor email
                <input
                  required
                  type="email"
                  value={investorEmail}
                  onChange={(e) => setInvestorEmail(e.target.value)}
                />
              </label>
              <label>
                HighLevel contact ID · optional verified reference
                <input value={contactId} onChange={(e) => setContactId(e.target.value)} />
              </label>
            </div>
            <button className="portal-primary" disabled={busy}>
              Approve investor email
            </button>
          </form>
          {accessMembers.map((m) => (
            <div className="portal-inquiry" key={m.id || m.email}>
              <strong>{m.email}</strong>
              <p>
                {m.role} · {m.approved ? 'Approved' : 'Not approved'}
                {!m.id ? ' · Not signed in yet' : ''}
              </p>
              {m.role === 'investor' && m.approved && (
                <button
                  disabled={busy}
                  onClick={() =>
                    act(async () => {
                      if (
                        !window.confirm(
                          `Revoke ${PORTAL_IS_STAGING ? 'staging ' : ''}investor access for ${m.email}?`
                        )
                      )
                        return;
                      await portalRequest('revokeInvestor', { email: m.email });
                      setAccessMembers((await portalRequest('members')).members);
                      setNotice('Investor access revoked. History is preserved.');
                    })
                  }
                >
                  Revoke investor access
                </button>
              )}
            </div>
          ))}
        </section>
      ) : view === 'Activity' ? (
        <section className="portal-panel">
          <h2>Property activity</h2>
          {history?.map((e) => (
            <div className="portal-history" key={e.id}>
              <strong>{e.action.replaceAll('_', ' ')}</strong>
              <span>
                {new Date(e.at).toLocaleString()} · {e.actor}
              </span>
              <span>{e.entityId}</span>
            </div>
          ))}
        </section>
      ) : view === 'My inquiries' ? (
        <section className="portal-panel">
          <h2 ref={inquiriesHeading} tabIndex={-1}>
            {staffMode ? 'Investor inquiries' : 'My inquiries'}
          </h2>
          {inquiries.length ? (
            (staffMode
              ? inquiries
              : [...inquiries].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
            ).map((i) => {
              const currentProperty = staffMode
                ? undefined
                : properties.find((property) => property.id === i.propertyId);
              return (
                <article className="portal-inquiry" key={i.id}>
                  <span className="portal-chip">
                    {!staffMode && i.status === 'Received' ? 'Received by PBK' : i.status}
                  </span>
                  <h3>{i.propertyTitle}</h3>
                  <p>{i.message}</p>
                  {staffMode ? (
                    <p>
                      {i.proposedCents === null ? 'No proposed price' : usd(i.proposedCents)} ·{' '}
                      {i.timing || 'Timing not provided'}
                    </p>
                  ) : (
                    <dl className="portal-facts">
                      {i.proposedCents != null && (
                        <div>
                          <dt>Proposed price</dt>
                          <dd>{usd(i.proposedCents)}</dd>
                        </div>
                      )}
                      {i.timing && (
                        <div>
                          <dt>Preferred timing</dt>
                          <dd>{i.timing}</dd>
                        </div>
                      )}
                      <div>
                        <dt>Sent</dt>
                        <dd>
                          <time dateTime={i.createdAt}>
                            {new Date(i.createdAt).toLocaleString()}
                          </time>
                        </dd>
                      </div>
                    </dl>
                  )}
                  <small>
                    Reference {i.id}
                    {staffMode
                      ? ` · ${new Date(i.createdAt).toLocaleString()} · ${i.investorEmail}`
                      : ''}
                  </small>
                  {!staffMode && (
                    <div className="portal-inquiry-actions">
                      {currentProperty ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setView('Inventory');
                            setPacketTab('Overview');
                            openInvestorProperty(currentProperty);
                          }}
                        >
                          Review current property details
                        </button>
                      ) : (
                        <p className="portal-muted">Current property details are unavailable.</p>
                      )}
                    </div>
                  )}
                </article>
              );
            })
          ) : (
            <div className="portal-empty">
              <strong>No inquiries yet</strong>
              {!staffMode && (
                <>
                  <p>When you send a question about a property, you can find it here.</p>
                  <button onClick={() => setView('Inventory')}>Browse properties</button>
                </>
              )}
            </div>
          )}
        </section>
      ) : (
        <>
          <section className="portal-panel">
            <div className="portal-line">
              <h2>
                {staffMode
                  ? 'Houses and packets'
                  : view === 'Saved properties'
                    ? 'Saved properties'
                    : 'Available to browse'}
              </h2>
              {staffMode && (
                <button className="portal-primary" disabled={busy} onClick={() => edit(null)}>
                  Add property
                </button>
              )}
            </div>
            <div className="portal-filters">
              <label>
                Search market or address
                <input value={search} onChange={(e) => setSearch(e.target.value)} />
              </label>
              <label>
                Status
                <select value={filter} onChange={(e) => setFilter(e.target.value)}>
                  {[
                    'All',
                    ...(staffMode ? ['Draft'] : []),
                    'Available',
                    'Under review',
                    ...(staffMode ? ['Under contract', 'Sold', 'Withdrawn'] : []),
                  ].map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
              <label>
                Property type
                <select value={assetFilter} onChange={(e) => setAssetFilter(e.target.value)}>
                  {['All', 'Single-family', '2–4 units', '5+ units', 'Land', 'Commercial'].map(
                    (s) => (
                      <option key={s}>{s}</option>
                    )
                  )}
                </select>
              </label>
              <label>
                Maximum price, USD
                <input
                  type="number"
                  min="0"
                  value={maxPrice}
                  onChange={(e) => setMaxPrice(e.target.value)}
                />
              </label>
            </div>
            <div className="portal-cards">
              {list.length ? (
                list.map((p) => {
                  const d = staffMode ? p.draft! : p;
                  return (
                    <article className="portal-property" key={p.id}>
                      <div className="portal-parcel" aria-hidden="true">
                        <span />
                        <span />
                        <span />
                        <span />
                      </div>
                      <span className="portal-chip">
                        {p.status}
                        {d.fictional ? ' · FICTIONAL QA' : ''}
                      </span>
                      <h3>{d.title}</h3>
                      <p>
                        {d.address}
                        <br />
                        {d.city}, {d.state} {d.zip}
                      </p>
                      <div className="portal-eyebrow">Asking price</div>
                      <p className="portal-price">
                        {d.priceOnRequest ? 'Price on request' : usd(d.askingCents)}
                      </p>
                      <p>
                        {d.assetType} · {d.market}
                      </p>
                      <button
                        className="portal-primary"
                        disabled={busy}
                        onClick={() => {
                          setPacketTab('Overview');
                          if (staffMode) edit(p);
                          else openInvestorProperty(p);
                        }}
                      >
                        {staffMode ? 'Open draft' : 'View property packet'}
                      </button>
                      {!staffMode && (
                        <button
                          disabled={busy}
                          onClick={() =>
                            act(async () => {
                              const { ids } = await portalRequest('toggleSaved', { id: p.id });
                              const isSaved = ids.includes(p.id);
                              setSaved(ids);
                              if (!isSaved && view === 'Saved properties') {
                                if (list.length === 1)
                                  requestAnimationFrame(() => emptySaved.current?.focus());
                                setNotice('Property removed from Saved properties.');
                              } else {
                                setSavedFeedback({
                                  id: p.id,
                                  text: isSaved
                                    ? 'Property saved. Find it under Saved properties.'
                                    : 'Property removed from Saved properties.',
                                });
                              }
                            }, 'We couldn’t confirm the change. Refresh to check whether the property is saved.')
                          }
                        >
                          {saved.includes(p.id) ? 'Remove from saved' : 'Save property'}
                        </button>
                      )}
                      <div role="status" className="portal-save-status">
                        {savedFeedback?.id === p.id ? savedFeedback.text : ''}
                      </div>
                    </article>
                  );
                })
              ) : (
                <div className="portal-empty">
                  {staffMode ? (
                    'No properties in this view.'
                  ) : search || filter !== 'All' || assetFilter !== 'All' || maxPrice ? (
                    <>
                      <strong ref={emptySaved} tabIndex={-1}>
                        No properties match these filters
                      </strong>
                      <p>Clear the filters to see more properties.</p>
                      <button onClick={clearFilters}>Clear filters</button>
                    </>
                  ) : view === 'Saved properties' ? (
                    <>
                      <strong ref={emptySaved} tabIndex={-1}>
                        No saved properties yet
                      </strong>
                      <p>Save properties you want to come back to.</p>
                      <button onClick={() => setView('Inventory')}>Browse properties</button>
                    </>
                  ) : (
                    <>
                      <strong>No properties to browse right now</strong>
                      <p>Check back for new properties, or share your buying criteria with PBK.</p>
                    </>
                  )}
                </div>
              )}
            </div>
          </section>
          {selected && !staffMode && (
            <>
              <Packet
                p={selected}
                busy={busy}
                packetTab={packetTab}
                setPacketTab={setPacketTab}
                act={act}
                headingRef={packetHeading}
              />
              <section className="portal-panel" aria-labelledby="investor-inquiry">
                <h2 id="investor-inquiry" tabIndex={-1}>
                  Ask about this property
                </h2>
                {!receipt && (
                  <p>
                    Ask a question or share your interest. An inquiry doesn’t reserve the property or
                    create a contract.
                  </p>
                )}
                {receipt ? (
                  <div className="portal-notice portal-receipt">
                    <h3 ref={inquiryReceipt} tabIndex={-1}>
                      Inquiry received
                    </h3>
                    <p><strong>{selected.title}</strong></p>
                    <p>Your inquiry is saved. An inquiry doesn’t reserve the property or book an appointment.</p>
                    <small className="portal-muted">Reference {receipt.id}</small>
                    <div className="portal-line">
                      <button
                        className="portal-primary"
                        onClick={() => {
                          setView('My inquiries');
                          setSelected(null);
                          setReceipt(null);
                          requestAnimationFrame(() => inquiriesHeading.current?.focus());
                        }}
                      >
                        View my inquiries
                      </button>
                      <button
                        onClick={() => {
                          setReceipt(null);
                          setMessage('');
                          setProposed('');
                          setTiming('');
                          setRequestKey(crypto.randomUUID());
                        }}
                      >
                        Start another inquiry
                      </button>
                    </div>
                  </div>
                ) : (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!busy && !inquiryFailure?.needsPropertyReview)
                        void act(() => sendInquiry(selected));
                    }}
                  >
                    <label>
                      Your message
                      <textarea
                        required
                        minLength={5}
                        maxLength={2000}
                        readOnly={busy || inquiryFailure?.retryVersion !== undefined}
                        value={message}
                        onChange={(e) => setMessage(e.target.value)}
                      />
                    </label>
                    <div className="portal-grid">
                      <label>
                        Proposed price, USD · optional
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          readOnly={busy || inquiryFailure?.retryVersion !== undefined}
                          value={proposed}
                          onChange={(e) => setProposed(e.target.value)}
                        />
                      </label>
                      <label>
                        When you’d like to move forward (optional)
                        <input
                          value={timing}
                          readOnly={busy || inquiryFailure?.retryVersion !== undefined}
                          onChange={(e) => setTiming(e.target.value)}
                        />
                      </label>
                    </div>
                    {inquiryFailure && (
                      <div
                        ref={inquiryFailureRef}
                        tabIndex={-1}
                        role="alert"
                        className="portal-error"
                      >
                        {inquiryFailure.text}
                        {inquiryFailure.needsPropertyReview && (
                          <div className="portal-line mt-3">
                            <button type="button" disabled={busy} onClick={refreshWorkspace}>
                              Review updated property
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                    <button
                      className="portal-primary"
                      disabled={busy || inquiryFailure?.needsPropertyReview}
                    >
                      {busy
                        ? 'Sending…'
                        : inquiryFailure?.retryVersion !== undefined
                          ? 'Try sending again'
                          : 'Send inquiry'}
                    </button>
                  </form>
                )}
              </section>
            </>
          )}
        </>
      )}
      {history && editing && (
        <section className="portal-panel">
          <h2>Property history</h2>
          {history.map((e) => (
            <div className="portal-history" key={e.id}>
              <strong>{e.action.replaceAll('_', ' ')}</strong>
              <span>
                {new Date(e.at).toLocaleString()} · {e.actor}
              </span>
            </div>
          ))}
        </section>
      )}
      <footer className="portal-footer">
        Private {PORTAL_IS_STAGING ? 'staging ' : ''}workspace · No automatic outreach ·{' '}
        <a href="https://www.probonokeyrealty.com/privacy-policy">Privacy</a> ·{' '}
        <a href="https://www.probonokeyrealty.com/terms-conditions">Terms</a>
      </footer>
    </div>
  );
}
