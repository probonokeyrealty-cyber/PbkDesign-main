import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Moon, Search, Sun } from 'lucide-react';
import { useRuntimeSnapshot } from '../hooks/useRuntimeSnapshot';
import {
  fetchGlobalSearchRequest,
  updateRuntimeSettingsRequest,
  type GlobalSearchResult,
} from '../utils/runtimeBridge';
import { showUiToast } from '../utils/uiFeedback';

interface ShellTopbarProps {
  theme: 'dark' | 'light';
  themeDataSource?: string;
  onToggleTheme: () => void;
}

const AUTOPILOT_MODES = {
  off: 'Off',
  autopilot_no_texts: 'No Texts',
  autopilot_full: 'Full Autopilot',
} as const;
type AutopilotMode = keyof typeof AUTOPILOT_MODES;

function isAutopilotMode(mode: string): mode is AutopilotMode {
  return Object.hasOwn(AUTOPILOT_MODES, mode);
}

type SearchResult = {
  id: string;
  label: string;
  meta: string;
  to: string;
  source?: string;
  kind?: string;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function text(value: unknown, fallback = '') {
  return String(value ?? fallback).trim();
}

function getLeadId(lead: Record<string, unknown>) {
  const property = asRecord(lead.property);
  return text(lead.leadId || lead.id || lead.phone || lead.address || property.address, 'lead');
}

function getLeadName(lead: Record<string, unknown>) {
  const seller = asRecord(lead.seller);
  return text(lead.leadName || lead.name || seller.name, 'Unknown seller');
}

function getLeadAddress(lead: Record<string, unknown>) {
  const property = asRecord(lead.property);
  return text(lead.address || property.address, 'Unknown property');
}

function getBridgeSearchRoute(result: GlobalSearchResult, query = '') {
  const target = text(result.target);
  if (target.startsWith('/')) return target;
  const kind = text(result.kind || result.recordKind).toLowerCase();
  const page = text(result.page).toLowerCase();
  const id = text(result.recordId || result.id);
  const leadId = text(result.leadId);
  const threadId = text(result.threadId);
  if (kind === 'agent' || page === 'agent-fleet') return `/fleet?agent=${encodeURIComponent(id)}`;
  if (kind === 'lead' || page === 'lead-detail') return `/leads/${encodeURIComponent(id)}`;
  if (kind === 'message' || page === 'inbox') {
    if (threadId) return `/inbox/conversations?thread=${encodeURIComponent(threadId)}`;
    if (leadId) return `/inbox/conversations?lead=${encodeURIComponent(leadId)}`;
    return '/inbox/conversations';
  }
  if (kind === 'contract' || page === 'contracts')
    return `/leads?contract=${encodeURIComponent(id)}`;
  if (kind === 'brain' || page === 'brain') return `/memory?doc=${encodeURIComponent(id)}`;
  if (kind === 'activity' || page === 'activity-log') {
    return `/command-center?activity=${encodeURIComponent(id)}`;
  }
  if (kind === 'call' || page === 'calls') return `/leads?call=${encodeURIComponent(id)}`;
  return `/command-center?search=${encodeURIComponent(query)}`;
}

function normalizeBridgeSearchResults(
  results: GlobalSearchResult[] = [],
  query = '',
  source = 'bridge'
): SearchResult[] {
  return results.slice(0, 6).map((result, index) => {
    const kind = text(result.kind || result.recordKind, 'result').toLowerCase();
    const title = text(result.title, 'Untitled result');
    const subtitle = text(result.subtitle || result.body, kind);
    return {
      id: `bridge:${kind}:${text(result.recordId || result.id, String(index))}`,
      label: title,
      meta: `${kind} - ${subtitle}`,
      to: getBridgeSearchRoute(result, query),
      source,
      kind,
    };
  });
}

function initials(label: string) {
  const letters = label
    .split(/\s+/)
    .map((part) => part[0])
    .join('')
    .replace(/[^a-z]/gi, '')
    .slice(0, 2);
  return (letters || 'PB').toUpperCase();
}

export function ShellTopbar({
  theme,
  themeDataSource = 'Device prefs',
  onToggleTheme,
}: ShellTopbarProps) {
  const navigate = useNavigate();
  const { snapshot, refresh } = useRuntimeSnapshot(10000);
  const [pendingMode, setPendingMode] = useState<AutopilotMode | null>(null);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searchPending, setSearchPending] = useState(false);
  const [searchSource, setSearchSource] = useState('');
  const [searchError, setSearchError] = useState('');

  const settings = asRecord(snapshot?.settings);
  const settingsUi = asRecord(settings.ui);
  const status = asRecord(snapshot?.status);
  const account = asRecord(settings.account || status.account || status.profile);
  const companyName = text(
    account.companyName ||
      account.company ||
      status.companyName ||
      import.meta.env.VITE_PBK_COMPANY_NAME,
    'PBK Operator'
  );
  const accountEmail = text(
    account.email || status.email || import.meta.env.VITE_PBK_ACCOUNT_EMAIL,
    'Set account in bridge settings'
  );

  const savedMode = text(settingsUi.operatingMode || settings.operatingMode || status.mode, 'approval');
  const selectedMode = pendingMode ?? (isAutopilotMode(savedMode) ? savedMode : '');
  const previousModeLabel = savedMode === 'manual' ? 'Legacy Manual'
    : savedMode === 'autopilot' ? 'Legacy Autopilot' : 'Approval first';

  const fallbackSearchResults = useMemo<SearchResult[]>(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    const leadResults = (Array.isArray(snapshot?.leadImports) ? snapshot.leadImports : [])
      .map((lead) => {
        const record = lead as Record<string, unknown>;
        const label = getLeadName(record);
        const meta = getLeadAddress(record);
        return {
          id: `lead:${getLeadId(record)}`,
          label,
          meta,
          to: `/leads/${encodeURIComponent(getLeadId(record))}`,
        };
      })
      .filter((item) => `${item.label} ${item.meta}`.toLowerCase().includes(needle));
    const snapshotRecord = asRecord(snapshot);
    const agentRegistry = Array.isArray(snapshotRecord.agentRegistry)
      ? snapshotRecord.agentRegistry
      : [];
    const agentResults = agentRegistry
      .map((agent) => {
        const record = asRecord(agent);
        const id = text(record.id || record.agentId || record.name, 'agent');
        const label = text(record.name || record.id, 'Agent');
        const meta = text(record.role || record.status || record.description, 'Registered agent');
        return {
          id: `agent:${id}`,
          label,
          meta,
          to: `/fleet?agent=${encodeURIComponent(id)}`,
          source: 'local fallback',
          kind: 'agent',
        };
      })
      .filter((item) => `${item.label} ${item.meta}`.toLowerCase().includes(needle));
    return [...leadResults, ...agentResults].slice(0, 6);
  }, [query, snapshot]);

  useEffect(() => {
    const needle = query.trim();
    if (!needle) {
      setSearchResults([]);
      setSearchSource('');
      setSearchError('');
      setSearchPending(false);
      return undefined;
    }
    let cancelled = false;
    setSearchPending(true);
    setSearchError('');
    const timer = window.setTimeout(() => {
      fetchGlobalSearchRequest({ query: needle, limit: 8 })
        .then((response) => {
          if (cancelled) return;
          const source = response.source || response.result || 'bridge';
          setSearchResults(normalizeBridgeSearchResults(response.results || [], needle, source));
          setSearchSource('Bridge search');
        })
        .catch((error) => {
          if (cancelled) return;
          setSearchResults(fallbackSearchResults);
          setSearchSource('Local fallback');
          setSearchError(error instanceof Error ? error.message : 'Bridge search unavailable.');
        })
        .finally(() => {
          if (!cancelled) setSearchPending(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [fallbackSearchResults, query]);

  const openSearchResult = (result: SearchResult) => {
    setSearchOpen(false);
    setQuery('');
    navigate(result.to);
  };

  const handleAutopilotChange = async (operatingMode: string) => {
    if (!isAutopilotMode(operatingMode) || pendingMode || operatingMode === savedMode) return;
    setPendingMode(operatingMode);
    try {
      const response = await updateRuntimeSettingsRequest({
        operatingMode,
        ui: { operatingMode },
        actor: 'ShellTopbar',
      });
      if (!response.ok || response.settings?.operatingMode !== operatingMode) {
        throw new Error('The bridge did not confirm the operating mode.');
      }
      await refresh();
      showUiToast({
        tone: 'success',
        title: `Autopilot: ${AUTOPILOT_MODES[operatingMode]}`,
      });
    } catch (error) {
      showUiToast({
        tone: 'error',
        title: 'Autopilot update failed',
        desc:
          error instanceof Error ? error.message : 'The bridge did not save the operating mode.',
      });
    } finally {
      setPendingMode(null);
    }
  };

  return (
    <header className="pbk-shell-topbar h-14 px-3 sm:px-4 flex items-center gap-2 sm:gap-4 bg-slate-950 border-b border-slate-800 min-w-0">
      <div
        className="pbk-shell-search flex-1 max-w-xl min-w-0 relative"
        data-source="GET /api/search"
      >
        <Search
          size={14}
          className="pbk-shell-search-icon absolute left-3 top-1/2 -translate-y-1/2 text-slate-500"
        />
        <input
          id="pbk-global-search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSearchOpen(true);
          }}
          onFocus={() => setSearchOpen(true)}
          onBlur={() => window.setTimeout(() => setSearchOpen(false), 120)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && searchResults[0]) {
              event.preventDefault();
              openSearchResult(searchResults[0]);
            }
          }}
          placeholder="Search leads, addresses, owners..."
          className="pbk-shell-search-input w-full h-9 pl-9 pr-3 rounded-md bg-slate-900 border border-slate-800
                     text-sm text-slate-100 placeholder-slate-500
                     focus:outline-none focus:border-slate-600"
          role="combobox"
          aria-label="Search workspace"
          aria-autocomplete="list"
          aria-expanded={searchOpen && Boolean(query.trim())}
          aria-controls="pbk-global-search-results"
        />
        {searchOpen && query.trim() && (
          <div
            id="pbk-global-search-results"
            role="listbox"
            className="pbk-shell-search-results absolute left-0 right-0 top-11 z-50 overflow-hidden rounded-xl border border-slate-800 bg-slate-950 shadow-2xl"
          >
            <div className="pbk-shell-search-source border-b border-slate-800/80 px-3 py-2 text-[10px] uppercase tracking-[0.18em] text-slate-500">
              {searchPending
                ? 'Searching bridge'
                : searchSource || (searchError ? 'Local fallback' : 'Bridge search')}
              {searchError ? ` - ${searchError}` : ''}
            </div>
            {searchResults.map((result) => (
              <button
                key={result.id}
                type="button"
                role="option"
                className="block w-full px-3 py-2 text-left hover:bg-slate-900"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => openSearchResult(result)}
              >
                <span className="block text-sm font-semibold text-slate-100">{result.label}</span>
                <span className="block truncate text-xs text-slate-500">{result.meta}</span>
              </button>
            ))}
            {!searchResults.length && (
              <div className="px-3 py-3 text-xs text-slate-500">No matches found</div>
            )}
          </div>
        )}
      </div>

      <div className="pbk-shell-topbar-actions flex items-center gap-2 min-w-0">
        <select
          aria-label="Autopilot mode"
          aria-busy={pendingMode !== null}
          value={selectedMode}
          onChange={(event) => void handleAutopilotChange(event.target.value)}
          disabled={pendingMode !== null}
          data-source="PATCH /api/settings"
          className="pbk-shell-autopilot h-9 rounded-md border border-slate-700 bg-slate-900 px-2 text-xs font-medium text-slate-200 disabled:cursor-wait disabled:opacity-60"
        >
          <option value="" disabled>{previousModeLabel}</option>
          {Object.entries(AUTOPILOT_MODES).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>

        <button
          type="button"
          onClick={onToggleTheme}
          data-source="PATCH /api/settings ui.theme"
          data-fallback="localStorage:pbk:prefs:v1"
          className="pbk-shell-theme-button inline-flex h-9 w-9 items-center justify-center rounded-md border border-slate-800 bg-slate-900 text-slate-400 transition-colors hover:text-sky-200"
          aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
          title={`Toggle theme (T) - ${themeDataSource}`}
        >
          {theme === 'light' ? <Moon size={15} /> : <Sun size={15} />}
        </button>

        <div
          className="pbk-shell-account hidden sm:flex items-center gap-2 pl-3 border-l border-slate-800 min-w-0"
          data-source="GET /state"
        >
          <div className="pbk-shell-account-avatar h-7 w-7 rounded-full bg-emerald-500/20 text-emerald-300 grid place-items-center text-xs font-semibold">
            {initials(companyName)}
          </div>
          <div className="min-w-0 text-xs leading-tight">
            <div className="truncate text-slate-100">{companyName}</div>
            <div className="truncate text-slate-500">{accountEmail}</div>
          </div>
        </div>

        <div
          className="pbk-shell-account-compact sm:hidden grid h-9 w-9 place-items-center rounded-md border border-slate-800 bg-slate-900 text-xs font-semibold text-emerald-300"
          title={`${companyName} - ${accountEmail}`}
          data-source="GET /state"
          aria-label={`${companyName} account`}
        >
          {initials(companyName)}
        </div>
      </div>
    </header>
  );
}
