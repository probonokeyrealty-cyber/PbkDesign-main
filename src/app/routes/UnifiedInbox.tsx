import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Mail,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  Search,
  UserRoundCheck,
  X,
} from 'lucide-react';
import { Link, useLocation, useSearchParams } from 'react-router';
import {
  ConversationThreadRail,
  type ConversationFilter,
} from '../components/inbox/ConversationThreadRail';
import { ConversationTimeline } from '../components/inbox/ConversationTimeline';
import { ConversationComposer } from '../components/inbox/ConversationComposer';
import { LiveCallPip } from '../components/inbox/LiveCallPip';
import { LeadContextInspector } from '../components/inbox/LeadContextInspector';
import { NewConversationDialog } from '../components/inbox/NewConversationDialog';
import { useRuntimeSnapshot } from '../hooks/useRuntimeSnapshot';
import { useForegroundRefresh } from '../hooks/useForegroundRefresh';
import {
  fetchConversationRequest,
  fetchConversationsRequest,
  fetchConversationTimelineRequest,
  fetchLeadFullRequest,
  mergeConversationThreadsRequest,
  patchConversationRequest,
  searchLeadsRequest,
  type ConversationEvent,
  type ConversationThread,
} from '../utils/runtimeBridge';
import { showUiToast } from '../utils/uiFeedback';
import {
  getConversationMobileState,
  normalizeConversationThreads,
} from './conversationRuntimeLogic.js';
import './InboxReadViews.css';

const THREAD_PAGE_SIZE = 10;
const TIMELINE_PAGE_SIZE = 10;
const SELECTED_POLL_MS = 18_000;
const CONVERSATION_FILTERS = new Set<string>(['all', 'unread', 'pinned', 'live', 'approvals', 'sms', 'email', 'call']);

// Only the originating history key travels through the Email History route.
let readerSearchHandoff: { key: string; search: string } | undefined;

function record(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown, fallback = '') {
  return String(value ?? fallback).trim();
}

function buildThreadFilters(search: string, filter: ConversationFilter, cursor = '') {
  return {
    cursor,
    search,
    unread: filter === 'unread' ? true : undefined,
    pinned: filter === 'pinned' ? true : undefined,
    channel: ['sms', 'email', 'call'].includes(filter) ? filter : '',
    activity: ['live', 'approvals'].includes(filter) ? filter : '',
    limit: THREAD_PAGE_SIZE,
  };
}

type LeadSearchResult = Record<string, unknown>;

function getLeadResultId(result: LeadSearchResult) {
  return text(result.leadId || result.lead_id || result.id);
}

function getLeadResultName(result: LeadSearchResult) {
  const seller = record(result.seller);
  return text(result.leadName || result.lead_name || result.name || seller.name, 'Unknown seller');
}

function getLeadResultAddress(result: LeadSearchResult) {
  const property = record(result.property);
  return text(
    result.address || result.propertyAddress || result.property_address || property.address,
    'Address not captured'
  );
}

export function UnifiedInbox() {
  const [params] = useSearchParams();
  const readOnly = params.get('view') === 'read-only';
  return <ConversationWorkspace key={readOnly ? 'reader' : 'operator'} readOnly={readOnly} />;
}

function ConversationWorkspace({ readOnly }: { readOnly: boolean }) {
  const { snapshot, refresh: refreshRuntime } = useRuntimeSnapshot(2500);
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const selectedThreadId = searchParams.get('thread') || '';
  const requestedLeadId = searchParams.get('lead') || '';
  const requestedChannel = searchParams.get('channel') === 'email' ? 'email' : 'sms';
  const [threads, setThreads] = useState<ConversationThread[]>([]);
  const [threadCursor, setThreadCursor] = useState<string | null>(null);
  const [threadLoading, setThreadLoading] = useState(true);
  const [threadLoadingMore, setThreadLoadingMore] = useState(false);
  const [threadError, setThreadError] = useState('');
  const [leadThreadError, setLeadThreadError] = useState<{
    leadId: string;
    message: string;
  } | null>(null);
  const [search, setSearch] = useState(() => {
    const handoff = readerSearchHandoff;
    return readOnly && handoff &&
      (handoff.key === location.key || handoff.key === location.state?.inboxReaderReturnKey)
      ? handoff.search
      : '';
  });
  const [operatorFilter, setActiveFilter] = useState<ConversationFilter>(() =>
    searchParams.get('filter') === 'call' ? 'call' : 'all'
  );
  const readerFilter = searchParams.get('filter') || 'all';
  const activeFilter = readOnly
    ? CONVERSATION_FILTERS.has(readerFilter)
      ? (readerFilter as ConversationFilter)
      : 'all'
    : operatorFilter;
  const [compactViewport, setCompactViewport] = useState(
    () => typeof window !== 'undefined' && window.innerWidth <= 760
  );
  const [inspectorOverlay, setInspectorOverlay] = useState(
    () => typeof window !== 'undefined' && window.innerWidth <= 1180
  );

  const [loadedThread, setSelectedThread] = useState<ConversationThread | null>(null);
  const selectedThread = !readOnly || loadedThread?.id === selectedThreadId ? loadedThread : null;
  const [recipientSummary, setRecipientSummary] = useState<{
    phone?: string;
    email?: string;
  } | null>(null);
  const [timeline, setTimeline] = useState<ConversationEvent[]>([]);
  const [timelineCursor, setTimelineCursor] = useState<string | null>(null);
  const [timelineLoading, setTimelineLoading] = useState(false);
  const [timelineLoadingMore, setTimelineLoadingMore] = useState(false);
  const [timelineError, setTimelineError] = useState('');
  const [leadDetail, setLeadDetail] = useState<Record<string, unknown> | null>(null);
  const [leadDetailId, setLeadDetailId] = useState('');
  const [leadLoading, setLeadLoading] = useState(false);
  const [leadError, setLeadError] = useState('');
  const [profileOpen, setProfileOpen] = useState(
    () => !readOnly && typeof window !== 'undefined' && window.innerWidth >= 1180
  );
  const [degradedReason, setDegradedReason] = useState('');
  const [newConversationOpen, setNewConversationOpen] = useState(
    () => searchParams.get('compose') === '1'
  );
  const [composerFocusToken, setComposerFocusToken] = useState(0);

  const [matchThread, setMatchThread] = useState<ConversationThread | null>(null);
  const [leadQuery, setLeadQuery] = useState('');
  const [leadMatches, setLeadMatches] = useState<LeadSearchResult[]>([]);
  const [leadSearchPending, setLeadSearchPending] = useState(false);
  const [mergePendingId, setMergePendingId] = useState('');
  const [mergeError, setMergeError] = useState('');
  const [selectedLeadMatch, setSelectedLeadMatch] = useState<LeadSearchResult | null>(null);
  const inboxRef = useRef<HTMLDivElement>(null);
  const nextMobileFocus = useRef<'thread' | 'list' | null>(null);
  const lastThreadButton = useRef<HTMLElement | null>(null);
  const threadRequestSequence = useRef(0);
  const selectedRequestSequence = useRef(0);
  const selectedThreadIdRef = useRef(selectedThreadId);
  const selectedPollInFlight = useRef(false);
  const readInFlightThreadId = useRef('');
  const matchDialogRef = useRef<HTMLElement>(null);
  const matchReturnFocusRef = useRef<HTMLElement | null>(null);
  const leadSearchSequence = useRef(0);
  const leadThreadResolveSequence = useRef(0);

  useEffect(() => {
    if (!searchParams.has('q')) return;
    const next = new URLSearchParams(searchParams);
    next.delete('q');
    setSearchParams(next, { replace: true, state: location.state });
  }, [location.state, searchParams, setSearchParams]);

  const visibleThreads = useMemo(
    () => normalizeConversationThreads(threads) as ConversationThread[],
    [threads]
  );

  selectedThreadIdRef.current = selectedThreadId;

  useEffect(() => {
    if (!readOnly || !compactViewport) return;
    if (selectedThreadId && nextMobileFocus.current === 'thread') {
      inboxRef.current?.querySelector<HTMLElement>('.pbk-conversation-timeline h2')?.focus();
    } else if (!selectedThreadId && nextMobileFocus.current === 'list') {
      (lastThreadButton.current?.isConnected
        ? lastThreadButton.current
        : inboxRef.current?.querySelector<HTMLElement>('#conversation-search'))?.focus();
    }
    nextMobileFocus.current = null;
  }, [compactViewport, readOnly, selectedThreadId]);

  useEffect(() => {
    const mobileMedia = window.matchMedia('(max-width: 760px)');
    const inspectorMedia = window.matchMedia('(max-width: 1180px)');
    const update = () => {
      setCompactViewport(mobileMedia.matches);
      setInspectorOverlay(inspectorMedia.matches);
    };
    update();
    mobileMedia.addEventListener('change', update);
    inspectorMedia.addEventListener('change', update);
    return () => {
      mobileMedia.removeEventListener('change', update);
      inspectorMedia.removeEventListener('change', update);
    };
  }, []);

  useEffect(() => {
    const viewport = window.visualViewport;
    const updateViewportHeight = () => {
      inboxRef.current?.style.setProperty(
        '--pbk-conversation-viewport-height',
        `${Math.round(viewport?.height || window.innerHeight)}px`
      );
    };
    updateViewportHeight();
    viewport?.addEventListener('resize', updateViewportHeight);
    viewport?.addEventListener('scroll', updateViewportHeight);
    window.addEventListener('resize', updateViewportHeight);
    return () => {
      viewport?.removeEventListener('resize', updateViewportHeight);
      viewport?.removeEventListener('scroll', updateViewportHeight);
      window.removeEventListener('resize', updateViewportHeight);
    };
  }, []);

  const setSelectedThreadInUrl = useCallback(
    (threadId: string) => {
      const next = new URLSearchParams(searchParams);
      if (threadId) {
        next.set('thread', threadId);
        next.delete('lead');
      } else {
        next.delete('thread');
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams]
  );

  const focusComposerChannel = useCallback(
    (channel: 'sms' | 'email') => {
      const next = new URLSearchParams(searchParams);
      if (selectedThreadId) next.set('thread', selectedThreadId);
      next.set('channel', channel);
      next.delete('lead');
      next.delete('compose');
      setSearchParams(next, { replace: true });
      setComposerFocusToken((token) => token + 1);
    },
    [searchParams, selectedThreadId, setSearchParams]
  );

  useEffect(() => {
    if (!requestedLeadId || selectedThreadId) return undefined;
    const requestId = ++leadThreadResolveSequence.current;
    setLeadThreadError(null);
    void fetchConversationsRequest({ leadId: requestedLeadId, limit: 2 })
      .then((response) => {
        if (requestId !== leadThreadResolveSequence.current) return;
        const canonical = readOnly && !response.ok
          ? undefined
          : response.items?.find((candidate) => candidate.leadId === requestedLeadId);
        if (canonical?.id) {
          setSelectedThreadInUrl(canonical.id);
          return;
        }
        setLeadThreadError({
          leadId: requestedLeadId,
          message: 'This seller has no canonical conversation thread yet.',
        });
      })
      .catch((error) => {
        if (requestId !== leadThreadResolveSequence.current) return;
        setLeadThreadError({
          leadId: requestedLeadId,
          message:
            error instanceof Error ? error.message : 'Unable to resolve the seller conversation.',
        });
      });
    return () => {
      leadThreadResolveSequence.current += 1;
    };
  }, [readOnly, requestedLeadId, selectedThreadId, setSelectedThreadInUrl]);

  const loadThreadPage = useCallback(
    async ({ append = false, cursor = '', quiet = false }: { append?: boolean; cursor?: string; quiet?: boolean } = {}) => {
      const requestId = ++threadRequestSequence.current;
      if (append) {
        setThreadLoadingMore(true);
      } else if (!quiet) {
        setThreadLoading(true);
      }
      if (!append && !quiet) setThreadError('');
      try {
        const response = await fetchConversationsRequest(
          buildThreadFilters(search, activeFilter, cursor)
        );
        if (requestId !== threadRequestSequence.current) return;
        if (readOnly && !response.ok) throw new Error('The conversation list is unavailable.');
        const nextItems = response.items || [];
        setThreadError('');
        setThreads((current) => (append ? [...current, ...nextItems] : nextItems));
        setThreadCursor(response.nextCursor || null);
        setDegradedReason(response.result && response.result !== 'postgres' ? response.result : '');
      } catch (error) {
        if (requestId !== threadRequestSequence.current) return;
        const message = error instanceof Error ? error.message : 'Unable to load conversations.';
        if (append) {
          showUiToast({
            tone: 'error',
            title: 'More conversations not loaded',
            desc: message,
          });
        } else if (!quiet) {
          setThreadError(message);
        }
        if (/postgres|database|unavailable/i.test(message)) setDegradedReason(message);
      } finally {
        if (requestId === threadRequestSequence.current) {
          setThreadLoading(false);
          setThreadLoadingMore(false);
        }
      }
    },
    [activeFilter, readOnly, search]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadThreadPage();
    }, 220);
    return () => window.clearTimeout(timer);
  }, [loadThreadPage]);

  const refreshFirstThreadPage = useCallback(async () => {
    if (threadLoading || threadLoadingMore || threads.length > THREAD_PAGE_SIZE) return;
    await loadThreadPage({ quiet: true });
  }, [loadThreadPage, threadLoading, threadLoadingMore, threads.length]);
  useForegroundRefresh(refreshFirstThreadPage, 18_000);

  useEffect(() => {
    if (
      !readOnly &&
      !compactViewport &&
      !threadLoading &&
      !selectedThreadId &&
      !requestedLeadId &&
      visibleThreads[0]?.id
    ) {
      setSelectedThreadInUrl(visibleThreads[0].id);
    }
  }, [
    compactViewport,
    readOnly,
    requestedLeadId,
    selectedThreadId,
    setSelectedThreadInUrl,
    threadLoading,
    visibleThreads,
  ]);

  const loadSelectedThread = useCallback(
    async ({ quiet = false }: { quiet?: boolean } = {}) => {
      if (quiet && selectedPollInFlight.current) return;
      const requestThreadId = selectedThreadId;
      const requestId = ++selectedRequestSequence.current;
      if (!selectedThreadId) {
        setSelectedThread(null);
        setTimeline([]);
        setTimelineCursor(null);
        setTimelineLoading(false);
        setTimelineError('');
        setRecipientSummary(null);
        setLeadDetail(null);
        return;
      }
      selectedPollInFlight.current = true;
      if (!quiet) setTimelineLoading(true);
      if (!quiet) setTimelineError('');
      if (readOnly && !quiet) {
        setTimelineCursor(null);
        setTimelineLoadingMore(false);
      }
      try {
        const [threadResponse, timelineResponse] = await Promise.all([
          fetchConversationRequest(requestThreadId),
          fetchConversationTimelineRequest(requestThreadId, {
            limit: TIMELINE_PAGE_SIZE,
          }),
        ]);
        if (
          requestId !== selectedRequestSequence.current ||
          requestThreadId !== selectedThreadIdRef.current
        ) {
          return;
        }
        const thread = threadResponse.thread || null;
        if (readOnly && (!threadResponse.ok || !timelineResponse.ok || thread?.id !== requestThreadId)) {
          throw new Error('PBK could not verify this conversation. No other thread was opened.');
        }
        setSelectedThread(thread);
        setRecipientSummary(threadResponse.recipientSummary || null);
        setTimeline((current) => {
          if (!quiet) return timelineResponse.items || [];
          const merged = new Map(current.map((event) => [event.id, event]));
          for (const event of timelineResponse.items || []) merged.set(event.id, event);
          return [...merged.values()];
        });
        if (!quiet) setTimelineCursor(timelineResponse.nextCursor || null);
        const result = timelineResponse.result || threadResponse.result || '';
        setDegradedReason(result && result !== 'postgres' ? result : '');
      } catch (error) {
        if (
          requestId !== selectedRequestSequence.current ||
          requestThreadId !== selectedThreadIdRef.current
        ) {
          return;
        }
        const message = error instanceof Error ? error.message : 'Unable to load the timeline.';
        if (!quiet) setTimelineError(message);
        if (readOnly && !quiet) {
          setSelectedThread(null);
          setRecipientSummary(null);
          setTimeline([]);
        }
        if (/postgres|database|unavailable/i.test(message)) setDegradedReason(message);
      } finally {
        if (requestId === selectedRequestSequence.current) {
          selectedPollInFlight.current = false;
        }
        if (!quiet && requestId === selectedRequestSequence.current) setTimelineLoading(false);
      }
    },
    [readOnly, selectedThreadId]
  );

  useEffect(() => {
    void loadSelectedThread();
    if (!selectedThreadId) return undefined;
    const timer = window.setInterval(() => {
      void loadSelectedThread({ quiet: true });
    }, SELECTED_POLL_MS);
    return () => {
      window.clearInterval(timer);
      selectedRequestSequence.current += 1;
      selectedPollInFlight.current = false;
    };
  }, [loadSelectedThread, selectedThreadId]);

  const markSelectedThreadRead = useCallback(async () => {
    const thread = selectedThread;
    if (
      readOnly ||
      !thread ||
      Number(thread.unreadCount || 0) <= 0 ||
      (inspectorOverlay && profileOpen) ||
      document.visibilityState !== 'visible' ||
      thread.id !== selectedThreadIdRef.current ||
      readInFlightThreadId.current === thread.id
    ) {
      return;
    }
    readInFlightThreadId.current = thread.id;
    try {
      await patchConversationRequest(thread.id, { read: true });
      if (thread.id !== selectedThreadIdRef.current) return;
      setThreads((current) =>
        current.map((candidate) =>
          candidate.id === thread.id ? { ...candidate, unreadCount: 0 } : candidate
        )
      );
      setSelectedThread((current) =>
        current?.id === thread.id ? { ...current, unreadCount: 0 } : current
      );
    } catch (readError) {
      showUiToast({
        tone: 'error',
        title: 'Read status not saved',
        desc:
          readError instanceof Error
            ? readError.message
            : 'The timeline loaded, but its read state could not be saved.',
      });
    } finally {
      if (readInFlightThreadId.current === thread.id) readInFlightThreadId.current = '';
    }
  }, [inspectorOverlay, profileOpen, readOnly, selectedThread]);

  useEffect(() => {
    if (readOnly) return undefined;
    const saveVisibleReadState = () => {
      if (document.visibilityState === 'visible') void markSelectedThreadRead();
    };
    document.addEventListener('visibilitychange', saveVisibleReadState);
    window.addEventListener('focus', saveVisibleReadState);
    return () => {
      document.removeEventListener('visibilitychange', saveVisibleReadState);
      window.removeEventListener('focus', saveVisibleReadState);
    };
  }, [markSelectedThreadRead, readOnly]);

  useEffect(() => {
    const leadId = selectedThread?.leadId;
    if (!leadId) {
      setLeadDetail(null);
      setLeadDetailId('');
      setLeadError('');
      return;
    }
    let cancelled = false;
    setLeadLoading(true);
    setLeadError('');
    void fetchLeadFullRequest(leadId)
      .then((result) => {
        if (!cancelled) {
          setLeadDetail(result);
          setLeadDetailId(leadId);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setLeadError(error instanceof Error ? error.message : 'Unable to load seller context.');
        }
      })
      .finally(() => {
        if (!cancelled) setLeadLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedThread?.leadId]);

  const loadEarlierTimeline = async () => {
    if (!selectedThreadId || !timelineCursor) return;
    const requestThreadId = selectedThreadId;
    const requestId = selectedRequestSequence.current;
    setTimelineLoadingMore(true);
    try {
      const response = await fetchConversationTimelineRequest(requestThreadId, {
        cursor: timelineCursor,
        limit: TIMELINE_PAGE_SIZE,
      });
      if (requestThreadId !== selectedThreadIdRef.current) return;
      if (readOnly && requestId !== selectedRequestSequence.current) return;
      if (readOnly && !response.ok) throw new Error('Earlier activity is unavailable.');
      setTimeline((current) => {
        const merged = new Map(current.map((event) => [event.id, event]));
        for (const event of response.items || []) merged.set(event.id, event);
        return [...merged.values()];
      });
      setTimelineCursor(response.nextCursor || null);
    } catch (error) {
      showUiToast({
        tone: 'error',
        title: 'Earlier activity not loaded',
        desc: error instanceof Error ? error.message : 'Unable to load earlier activity.',
      });
    } finally {
      if (requestThreadId === selectedThreadIdRef.current) setTimelineLoadingMore(false);
    }
  };

  const openMatchLead = (thread: ConversationThread) => {
    matchReturnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setMatchThread(thread);
    setLeadQuery(thread.title || '');
    setLeadMatches([]);
    setSelectedLeadMatch(null);
    setMergeError('');
  };

  const closeMatchLead = useCallback(() => {
    leadSearchSequence.current += 1;
    setMatchThread(null);
    setSelectedLeadMatch(null);
    window.setTimeout(() => matchReturnFocusRef.current?.focus(), 0);
  }, []);

  useEffect(() => {
    if (!matchThread) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeMatchLead();
        return;
      }
      if (event.key !== 'Tab' || !matchDialogRef.current) return;
      const focusable = Array.from(
        matchDialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
        )
      );
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [closeMatchLead, matchThread]);

  const searchLeads = async () => {
    if (!leadQuery.trim()) return;
    const requestId = ++leadSearchSequence.current;
    const requestQuery = leadQuery.trim();
    setLeadSearchPending(true);
    setMergeError('');
    try {
      const result = await searchLeadsRequest({ query: requestQuery, limit: 8 });
      if (requestId !== leadSearchSequence.current || requestQuery !== leadQuery.trim()) return;
      setLeadMatches((result.leads || []) as LeadSearchResult[]);
      setSelectedLeadMatch(null);
    } catch (error) {
      if (requestId !== leadSearchSequence.current) return;
      setMergeError(error instanceof Error ? error.message : 'Lead search failed.');
    } finally {
      if (requestId === leadSearchSequence.current) setLeadSearchPending(false);
    }
  };

  const mergeWithLeadThread = async (lead: LeadSearchResult) => {
    if (!matchThread) return;
    const leadId = getLeadResultId(lead);
    if (!leadId) return;
    setMergePendingId(leadId);
    setMergeError('');
    try {
      const candidates = await fetchConversationsRequest({
        leadId,
        limit: 20,
      });
      const canonical = (candidates.items || []).find(
        (thread) => thread.leadId === leadId && thread.id !== matchThread.id
      );
      if (!canonical) {
        throw new Error(
          'This lead has no canonical conversation thread yet. Open the lead portal and start the first message before merging.'
        );
      }
      await mergeConversationThreadsRequest(canonical.id, matchThread.id);
      closeMatchLead();
      setSelectedThreadInUrl(canonical.id);
      await loadThreadPage();
      showUiToast({
        tone: 'success',
        title: 'Conversation matched',
        desc: `${getLeadResultName(lead)} now owns this seller timeline.`,
      });
    } catch (error) {
      setMergeError(error instanceof Error ? error.message : 'Unable to merge the conversation.');
    } finally {
      setMergePendingId('');
    }
  };

  const mobileState = getConversationMobileState({
    threadId: selectedThreadId,
    profileOpen,
  });
  const conversationNotice = degradedReason
    ? `Conversation Postgres is unavailable or degraded. Unified Inbox is blocked until the conversation database is healthy: ${degradedReason}`
    : !selectedThreadId && leadThreadError?.leadId === requestedLeadId
      ? leadThreadError.message
      : '';
  const channelFilter = readOnly && (activeFilter === 'sms' || activeFilter === 'email' || activeFilter === 'call')
    ? activeFilter
    : undefined;

  const updateReaderList = (filter?: ConversationFilter) => {
    const next = new URLSearchParams(searchParams);
    next.delete('q');
    if (filter === 'all') next.delete('filter');
    else if (filter) next.set('filter', filter);
    next.delete('thread');
    next.delete('lead');
    if (next.toString() !== searchParams.toString()) setSearchParams(next, { replace: true });
  };
  const readerReturnParams = new URLSearchParams(searchParams);
  readerReturnParams.delete('q');

  return (
    <div
      ref={inboxRef}
      className={`pbk-unified-inbox ${profileOpen ? 'profile-open' : ''}`}
      data-read-only={readOnly || undefined}
      data-mobile-state={mobileState}
    >
      {readOnly && (
        <nav className="pbk-inbox-reader-bar" aria-label="Conversation reader">
          <div className="pbk-inbox-reader-label">
            <span className="pbk-inbox-reader-badge">Read-only</span>
            <span>Opening a thread does not change unread status.</span>
          </div>
          <div className="pbk-inbox-read-links">
            <Link className="pbk-btn pbk-btn-ghost pbk-btn-sm" to="/inbox">
              Inbox
            </Link>
            <Link
              className="pbk-btn pbk-btn-ghost pbk-btn-sm"
              to="/command-center?view=email-history"
              state={{
                returnTo: `/inbox/conversations?${readerReturnParams}`,
                inboxReaderReturnKey: location.key,
              }}
              onClick={(event) => {
                if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                readerSearchHandoff = { key: location.key, search };
              }}
            >
              <Mail size={14} aria-hidden="true" />
              Email history
            </Link>
          </div>
        </nav>
      )}
      {conversationNotice && (
        <div className="pbk-conversation-degraded" role="status">
          <AlertTriangle size={15} />
          <span>{conversationNotice}</span>
        </div>
      )}

      <div className="pbk-unified-inbox-grid">
        <ConversationThreadRail
          threads={visibleThreads}
          selectedThreadId={selectedThreadId}
          search={search}
          activeFilter={activeFilter}
          loading={threadLoading}
          loadingMore={threadLoadingMore}
          error={threadError}
          hasMore={Boolean(threadCursor)}
          onSearchChange={(value) => {
            threadRequestSequence.current += 1;
            setThreadLoading(true);
            setSearch(value);
            if (readOnly) updateReaderList();
            else setSelectedThreadInUrl('');
          }}
          onFilterChange={(filter) => {
            if (readOnly && activeFilter === filter) return;
            threadRequestSequence.current += 1;
            setThreadLoading(true);
            if (readOnly) updateReaderList(filter);
            else {
              setActiveFilter(filter);
              setSelectedThreadInUrl('');
            }
          }}
          onSelect={(thread) => {
            if (readOnly && compactViewport) {
              nextMobileFocus.current = 'thread';
              lastThreadButton.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            }
            setSelectedThreadInUrl(thread.id);
            if (typeof window !== 'undefined' && window.innerWidth < 1180) setProfileOpen(false);
          }}
          onLoadMore={() => void loadThreadPage({ append: true, cursor: threadCursor || '' })}
          onRetry={() => void loadThreadPage()}
          onMatchUnknown={readOnly ? undefined : openMatchLead}
          onNewConversation={readOnly ? undefined : () => setNewConversationOpen(true)}
        />

        <div className="pbk-conversation-main">
          <div className="pbk-conversation-main-actions">
            <button
              type="button"
              className="mobile-back"
              onClick={() => {
                if (readOnly) nextMobileFocus.current = 'list';
                setSelectedThreadInUrl('');
              }}
              aria-label="Back to conversations"
            >
              <ArrowLeft size={15} />
            </button>
            <button
              type="button"
              onClick={() => void loadSelectedThread()}
              disabled={!selectedThreadId || timelineLoading}
              aria-label="Refresh selected conversation"
            >
              <RefreshCw size={15} className={timelineLoading ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              onClick={() => setProfileOpen((value) => !value)}
              disabled={!selectedThread}
              aria-label={profileOpen ? 'Close seller profile' : 'Open seller profile'}
            >
              {profileOpen ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
            </button>
          </div>
          <ConversationTimeline
            thread={selectedThread}
            recipientSummary={readOnly && !selectedThread ? null : recipientSummary}
            events={readOnly && !selectedThread ? [] : timeline}
            loading={timelineLoading || (readOnly && !!selectedThreadId && !selectedThread && !timelineError)}
            loadingMore={timelineLoadingMore}
            error={timelineError}
            hasMore={Boolean(timelineCursor) && (!readOnly || !!selectedThread)}
            onRetry={() => void loadSelectedThread()}
            onLoadMore={() => void loadEarlierTimeline()}
            onOpenProfile={() => setProfileOpen(true)}
            readOnly={readOnly}
            channelFilter={channelFilter}
            onComposeChannel={readOnly ? undefined : focusComposerChannel}
            onLatestSeen={readOnly ? undefined : () => void markSelectedThreadRead()}
            onEventChanged={readOnly ? undefined : () => void loadSelectedThread()}
          />
          {!readOnly && selectedThread && (
            <ConversationComposer
              key={`${selectedThread.id}:${requestedChannel}`}
              thread={selectedThread}
              lead={leadDetail}
              recipientSummary={recipientSummary}
              events={timeline}
              initialChannel={requestedChannel}
              focusToken={composerFocusToken}
              onSent={() => void loadSelectedThread({ quiet: true })}
            />
          )}
          {!readOnly && <LiveCallPip
            calls={snapshot?.calls || []}
            leadId={selectedThread?.leadId}
            leadName={selectedThread?.title}
            phone={recipientSummary?.phone}
            address={text(
              record(leadDetail).address ||
                record(record(leadDetail).property).address ||
                record(selectedThread?.property).address
            )}
            onChanged={() => {
              void refreshRuntime();
              void loadSelectedThread({ quiet: true });
            }}
          />}
        </div>

        <LeadContextInspector
          open={profileOpen}
          thread={selectedThread}
          lead={readOnly && (!selectedThread?.leadId || selectedThread.leadId !== leadDetailId) ? null : leadDetail}
          loading={leadLoading}
          error={leadError}
          onClose={() => setProfileOpen(false)}
          readOnly={readOnly}
        />
      </div>

      {!readOnly && <NewConversationDialog
        open={newConversationOpen}
        onClose={() => setNewConversationOpen(false)}
        onResolved={(thread, channel) => {
          const next = new URLSearchParams(searchParams);
          next.set('thread', thread.id);
          next.set('channel', channel);
          next.delete('lead');
          next.delete('compose');
          setSearchParams(next, { replace: true });
          setNewConversationOpen(false);
          void loadThreadPage();
        }}
      />}

      {!readOnly && matchThread && (
        <div className="pbk-conversation-match-backdrop" role="presentation">
          <section
            ref={matchDialogRef}
            className="pbk-conversation-match-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="match-lead-title"
          >
            <header>
              <div>
                <div className="pbk-eyebrow">Unknown contact</div>
                <h2 id="match-lead-title">Match this conversation to a lead</h2>
                <p>
                  PBK will merge only after you confirm an existing lead thread. Provider history
                  remains intact.
                </p>
              </div>
              <button type="button" onClick={closeMatchLead} aria-label="Close matching">
                <X size={17} />
              </button>
            </header>
            <div className="pbk-conversation-match-search">
              <Search size={15} aria-hidden="true" />
              <label className="sr-only" htmlFor="conversation-lead-search">
                Search for an existing lead
              </label>
              <input
                id="conversation-lead-search"
                value={leadQuery}
                onChange={(event) => {
                  leadSearchSequence.current += 1;
                  setLeadQuery(event.target.value);
                  setLeadMatches([]);
                  setSelectedLeadMatch(null);
                  setLeadSearchPending(false);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void searchLeads();
                }}
                placeholder="Seller, address, phone, email..."
                autoFocus
              />
              <button type="button" onClick={() => void searchLeads()} disabled={leadSearchPending}>
                {leadSearchPending && <Loader2 size={14} className="animate-spin" />}
                Search
              </button>
            </div>
            {mergeError && (
              <div className="pbk-conversation-match-error" role="alert">
                {mergeError}
              </div>
            )}
            <div className="pbk-conversation-match-results">
              {leadMatches.map((lead) => {
                const leadId = getLeadResultId(lead);
                return (
                  <button
                    key={leadId || getLeadResultName(lead)}
                    type="button"
                    onClick={() => setSelectedLeadMatch(lead)}
                    disabled={!leadId || Boolean(mergePendingId)}
                    aria-pressed={getLeadResultId(selectedLeadMatch || {}) === leadId}
                  >
                    <span>
                      <UserRoundCheck size={16} />
                    </span>
                    <span>
                      <strong>{getLeadResultName(lead)}</strong>
                      <small>{getLeadResultAddress(lead)}</small>
                    </span>
                    <CheckCircle2 size={15} />
                  </button>
                );
              })}
              {!leadSearchPending && leadQuery && !leadMatches.length && !mergeError && (
                <p>No ranked lead matches yet.</p>
              )}
            </div>
            {selectedLeadMatch && (
              <div
                className="pbk-conversation-merge-confirm"
                role="group"
                aria-label="Confirm match"
              >
                <div>
                  <strong>Merge into {getLeadResultName(selectedLeadMatch)}?</strong>
                  <span>
                    This preserves provider history and moves this provisional thread into the
                    lead's canonical timeline.
                  </span>
                </div>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setSelectedLeadMatch(null)}
                  disabled={Boolean(mergePendingId)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void mergeWithLeadThread(selectedLeadMatch)}
                  disabled={Boolean(mergePendingId)}
                >
                  {mergePendingId && <Loader2 size={14} className="animate-spin" />}
                  Confirm merge
                </button>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
