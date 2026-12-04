import { useMemo, useState } from 'react';
import { ArrowLeft, Mail, RefreshCw } from 'lucide-react';
import { Link, useLocation } from 'react-router';
import { useRuntimeSnapshot } from '../../hooks/useRuntimeSnapshot';
import { getOutlookHistory, OutlookEmailHistory } from '../OutlookDeliveryStatus';
import '../../routes/InboxReadViews.css';

function historyReturn(returnTo: unknown) {
  if (returnTo === '/inbox') return { to: '/inbox', label: 'Back to Inbox' };
  if (typeof returnTo === 'string') {
    const [pathname, search] = returnTo.split('?');
    const params = new URLSearchParams(search);
    if (pathname === '/inbox/conversations' && params.get('view') === 'read-only') {
      const safe = new URLSearchParams({ view: 'read-only' });
      for (const key of ['thread', 'lead', 'filter']) {
        const value = params.get(key);
        if (value) safe.set(key, value);
      }
      return { to: `/inbox/conversations?${safe}`, label: 'Back to conversations' };
    }
  }
  return { to: '/command-center', label: 'Back to Command Center' };
}

export function EmailHistoryReader({ returnTo }: { returnTo: unknown }) {
  const { state } = useLocation();
  const { snapshot, loading, error, refresh } = useRuntimeSnapshot(18_000, true);
  const [refreshing, setRefreshing] = useState(false);
  const back = historyReturn(returnTo);
  const records = useMemo(
    () => getOutlookHistory(Array.isArray(snapshot?.approvals) ? snapshot.approvals : []),
    [snapshot?.approvals]
  );

  return (
    <div className="pbk-email-reader">
      <header className="pbk-email-reader-header">
        <div>
          <div className="pbk-eyebrow">
            <Mail size={14} aria-hidden="true" /> Seller communications
          </div>
          <h1 className="pbk-display">Email history</h1>
          <p>Review delivery evidence without changing approvals or receipts.</p>
        </div>
        <div className="pbk-inbox-reader-label">
          <span className="pbk-inbox-reader-badge">Read-only</span>
        </div>
      </header>
      <nav className="pbk-inbox-read-links" aria-label="Email history navigation">
        <Link
          className="pbk-btn pbk-btn-ghost pbk-btn-sm"
          to={back.to}
          state={back.label === 'Back to conversations'
            ? { inboxReaderReturnKey: state?.inboxReaderReturnKey }
            : undefined}
        >
          <ArrowLeft size={14} aria-hidden="true" /> {back.label}
        </Link>
        <button
          type="button"
          className="pbk-btn pbk-btn-ghost pbk-btn-sm"
          aria-label="Refresh email history"
          disabled={loading || refreshing}
          onClick={() => {
            setRefreshing(true);
            void refresh()
              .catch(() => undefined)
              .finally(() => setRefreshing(false));
          }}
        >
          <RefreshCw size={14} aria-hidden="true" />
          Refresh
        </button>
      </nav>
      {loading ? (
        <p role="status" className="pbk-email-reader-state">
          Loading email history...
        </p>
      ) : error || !snapshot ? (
        <p role="status" className="pbk-email-reader-state" data-unavailable>
          Email history could not load.
        </p>
      ) : (
        <OutlookEmailHistory records={records} readOnly />
      )}
    </div>
  );
}
