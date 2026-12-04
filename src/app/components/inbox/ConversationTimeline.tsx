import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock3,
  Download,
  FileSignature,
  Lightbulb,
  Loader2,
  Mail,
  MessageSquare,
  MoreHorizontal,
  Phone,
  Play,
  RefreshCw,
  ShieldCheck,
  StickyNote,
  Copy,
  Flag,
  LineChart,
  Trash2,
  UserRound,
} from 'lucide-react';
import {
  bridgeRequest,
  patchConversationEventRequest,
  reportConversationEventSpamRequest,
  restoreConversationEventRequest,
  type ConversationEvent,
  type ConversationThread,
} from '../../utils/runtimeBridge';
import { showUiToast, toastUndo } from '../../utils/uiFeedback';
import { downloadTextFile } from '../../utils/fileExport';
import { groupConversationEventsByDay } from '../../routes/conversationRuntimeLogic.js';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../ui/alert-dialog';

type ConversationTimelineProps = {
  thread?: ConversationThread | null;
  recipientSummary?: { phone?: string; email?: string } | null;
  events: ConversationEvent[];
  loading: boolean;
  loadingMore: boolean;
  error: string;
  hasMore: boolean;
  onRetry: () => void;
  onLoadMore: () => void;
  onOpenProfile: () => void;
  onComposeChannel?: (channel: 'sms' | 'email') => void;
  onLatestSeen?: () => void;
  onEventChanged?: () => void;
  channelFilter?: 'sms' | 'email' | 'call';
  readOnly?: boolean;
};

function record(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown, fallback = '') {
  return String(value ?? fallback).trim();
}

function formatTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function threadContactValue(
  thread: ConversationThread | null | undefined,
  recipientSummary: { phone?: string; email?: string } | null | undefined,
  kind: 'phone' | 'email'
) {
  const identity = thread?.identities?.find((candidate) => candidate.identityType === kind);
  const seller = record(thread?.seller);
  const metadata = record(thread?.metadata);
  return text(
    identity?.displayValue ||
      identity?.normalizedValue ||
      identity?.value ||
      recipientSummary?.[kind] ||
      seller[kind] ||
      metadata[kind]
  );
}

function eventKind(event: ConversationEvent) {
  const kind = text(event.eventType).toLowerCase();
  const payload = record(event.payload);
  const activityKind = text(
    payload.category || payload.type || payload.source || payload.metadata
  ).toLowerCase();
  if (event.channel === 'sms' || kind.includes('sms')) return 'sms';
  if (event.channel === 'email' || kind.includes('email')) return 'email';
  if (kind.includes('transcript')) return 'transcript';
  if (event.channel === 'call' || kind.includes('call') || kind.includes('recording'))
    return 'call';
  if (kind.includes('docusign') || kind.includes('contract') || kind.includes('envelope'))
    return 'contract';
  if (kind.includes('approval')) return 'approval';
  if (kind.includes('note')) return 'note';
  if (kind.includes('coaching') || activityKind.includes('coaching')) return 'coaching';
  return 'system';
}

function EventIcon({ kind }: { kind: ReturnType<typeof eventKind> }) {
  const icons = {
    sms: MessageSquare,
    email: Mail,
    transcript: Bot,
    call: Phone,
    contract: FileSignature,
    approval: ShieldCheck,
    note: StickyNote,
    coaching: Lightbulb,
    system: Clock3,
  };
  const Icon = icons[kind];
  return <Icon size={15} aria-hidden="true" />;
}

function getRecordingUrl(event: ConversationEvent) {
  const payload = record(event.payload);
  return text(
    payload.recordingUrl ||
      payload.recording_url ||
      payload.audioUrl ||
      payload.audio_url ||
      payload.mediaUrl
  );
}

function getTranscriptSegments(event: ConversationEvent) {
  const payload = record(event.payload);
  const candidates = [payload.segments, payload.transcriptSegments, payload.words];
  const source = candidates.find(Array.isArray);
  if (!Array.isArray(source)) return [];
  return source
    .map((entry) => record(entry))
    .map((entry) => ({
      text: text(entry.text || entry.word || entry.transcript),
      start: Number(entry.start ?? entry.startTime ?? entry.offset ?? 0),
    }))
    .filter((entry) => entry.text);
}

function getCallTranscript(event: ConversationEvent, isTranscriptEvent: boolean) {
  const payload = record(event.payload);
  const deepgram = record(record(payload.deepgram).summary).transcript;
  const transcript = payload.transcript;
  const saved = Array.isArray(transcript)
    ? transcript
        .map((entry) => {
          if (typeof entry === 'string') return entry.trim();
          const turn = record(entry);
          const content = text(turn.text || turn.body || turn.content || turn.transcript);
          const speaker = text(turn.speaker);
          return content && speaker ? `${speaker}: ${content}` : content;
        })
        .filter(Boolean)
        .join('\n')
    : typeof transcript === 'string'
      ? transcript.trim()
      : '';
  return (
    (isTranscriptEvent ? text(event.body) : '') ||
    (typeof deepgram === 'string' ? deepgram.trim() : '') ||
    text(payload.transcriptText || payload.transcript_text) ||
    saved ||
    getTranscriptSegments(event)
      .map((segment) => segment.text)
      .join('\n')
  );
}

function formatCallDuration(seconds: unknown) {
  const duration = Math.max(0, Number(seconds || 0));
  if (!Number.isFinite(duration) || duration <= 0) return 'Duration pending';
  const minutes = Math.floor(duration / 60);
  const remainder = Math.round(duration % 60);
  return minutes ? `${minutes}m ${String(remainder).padStart(2, '0')}s` : `${remainder}s`;
}

function getCallSentiment(value: unknown) {
  const numeric = Number(value);
  if (Number.isFinite(numeric)) {
    const normalized = Math.abs(numeric) <= 1 ? numeric : numeric / 100;
    if (normalized >= 0.2) return { label: 'Positive', tone: 'positive' };
    if (normalized <= -0.2) return { label: 'Concerned', tone: 'negative' };
    return { label: 'Neutral', tone: 'neutral' };
  }
  const label = text(value, 'Not scored');
  const normalized = label.toLowerCase();
  return {
    label,
    tone: /positive|warm|happy|good/.test(normalized)
      ? 'positive'
      : /negative|angry|upset|concern|frustrat/.test(normalized)
        ? 'negative'
        : 'neutral',
  };
}

function getCallPresentation(event: ConversationEvent) {
  const payload = record(event.payload);
  return {
    duration: formatCallDuration(payload.durationSeconds || payload.duration_seconds),
    sentiment: getCallSentiment(
      payload.sentiment || payload.sentimentScore || payload.sentiment_score
    ),
    summary: text(
      payload.summary || payload.callSummary || payload.call_summary || event.body || event.subject,
      'Call completed. A summary will appear when the provider or coaching pipeline returns it.'
    ),
  };
}

type RecordingPlayback =
  | { key: string; status: 'loading' | 'unavailable' }
  | { key: string; status: 'ready'; url: string };

type RecordingOwner = { stop: () => void };
type TimelinePlayback = { active: RecordingOwner | null };

function playAudio(audio: HTMLAudioElement, onUnavailable: () => void) {
  void audio.play().catch((error: unknown) => {
    if (error instanceof DOMException && ['AbortError', 'NotAllowedError'].includes(error.name)) {
      // Autoplay policy can still require a click on the native player after signing.
      return;
    }
    onUnavailable();
  });
}

function ConversationEventRow({
  event,
  onEventChanged,
  timelinePlayback,
  readOnly,
}: {
  event: ConversationEvent & { sourceId?: string };
  onEventChanged?: () => void;
  timelinePlayback: TimelinePlayback;
  readOnly: boolean;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const kind = eventKind(event);
  const message = kind === 'sms' || kind === 'email';
  const outbound = text(event.direction).toLowerCase() === 'outbound';
  const spamEligible = message && !outbound;
  const [expanded, setExpanded] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmSpam, setConfirmSpam] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [actionPending, setActionPending] = useState(false);
  const [playback, setPlayback] = useState<RecordingPlayback | null>(null);
  const pendingLookup = useRef<symbol | null>(null);
  const sourceUrl = getRecordingUrl(event);
  const payload = record(event.payload);
  const storagePath = text(payload.storagePath || payload.storage_path || payload.recordingPath);
  const archiveKey = text(record(payload.s3Archive).key);
  const messageId = text(payload.recordingMessageId || event.sourceId);
  const signPath =
    messageId && (storagePath || archiveKey)
      ? `/api/recordings/${encodeURIComponent(messageId)}?expiresIn=3600${storagePath ? '' : '&source=s3'}`
      : '';
  const recordingKey = JSON.stringify([
    event.threadId,
    event.id,
    sourceUrl,
    signPath,
    storagePath,
    archiveKey,
  ]);
  const owner = useMemo<RecordingOwner>(
    () => ({
      stop() {
        pendingLookup.current = null;
        audioRef.current?.pause();
        setPlayback((current) =>
          current?.key === recordingKey && current.status === 'loading' ? null : current
        );
      },
    }),
    [recordingKey]
  );
  const claimPlayback = () => {
    const previous = timelinePlayback.active;
    if (previous === owner) return;
    timelinePlayback.active = owner;
    previous?.stop();
  };
  const activePlayback = playback?.key === recordingKey ? playback : null;
  const readyPlayback = activePlayback?.status === 'ready' ? activePlayback : null;
  const recordingUnavailable = activePlayback?.status === 'unavailable';
  const loadingRecording = activePlayback?.status === 'loading';
  const recordingUrl = readyPlayback?.url || (activePlayback ? '' : sourceUrl);
  const transcriptSegments = getTranscriptSegments(event);
  const transcript =
    kind === 'transcript' || kind === 'call' ? getCallTranscript(event, kind === 'transcript') : '';
  const showRecordingActions =
    kind === 'transcript' ||
    (kind === 'call' &&
      (transcript || /(?:^|[._-])(?:completed|recording)$/.test(event.eventType.toLowerCase())));
  const body = text(event.body || event.subject, 'Activity recorded');
  const callPresentation = kind === 'call' ? getCallPresentation(event) : null;

  useLayoutEffect(
    () => () => {
      pendingLookup.current = null;
      if (timelinePlayback.active === owner) timelinePlayback.active = null;
    },
    [owner, timelinePlayback]
  );

  useLayoutEffect(() => {
    const audio = audioRef.current;
    return () => audio?.pause();
  }, [recordingKey, recordingUrl]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!readyPlayback || !audio || timelinePlayback.active !== owner) return;
    playAudio(audio, () => {
      if (audioRef.current === audio)
        setPlayback({ key: readyPlayback.key, status: 'unavailable' });
    });
  }, [owner, readyPlayback, timelinePlayback]);

  const openRecording = async () => {
    if (pendingLookup.current) return;
    claimPlayback();
    if (!signPath) {
      setPlayback(
        sourceUrl
          ? { key: recordingKey, status: 'ready', url: sourceUrl }
          : { key: recordingKey, status: 'unavailable' }
      );
      return;
    }

    const lookup = Symbol();
    pendingLookup.current = lookup;
    setPlayback({ key: recordingKey, status: 'loading' });
    try {
      const response = await bridgeRequest<{ ok?: boolean; signedUrl?: string; url?: string }>({
        path: signPath,
      });
      if (pendingLookup.current !== lookup || timelinePlayback.active !== owner) return;
      const url = text(response?.signedUrl || response?.url);
      if (response?.ok === false || !/^https?:\/\//i.test(url)) {
        setPlayback({ key: recordingKey, status: 'unavailable' });
        return;
      }
      setPlayback({ key: recordingKey, status: 'ready', url });
    } catch {
      if (pendingLookup.current === lookup)
        setPlayback({ key: recordingKey, status: 'unavailable' });
    } finally {
      if (pendingLookup.current === lookup) pendingLookup.current = null;
    }
  };

  const seekRecording = (seconds: number) => {
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(seconds)) return;
    claimPlayback();
    audio.currentTime = Math.max(0, seconds);
    playAudio(audio, () => {
      if (audioRef.current === audio) setPlayback({ key: recordingKey, status: 'unavailable' });
    });
  };

  const exportTranscript = () => {
    try {
      const id = event.id.replace(/[^a-z0-9_-]/gi, '-');
      downloadTextFile(transcript, `call-${id}.txt`);
    } catch {
      showUiToast({ tone: 'error', title: 'Transcript download failed' });
    }
  };

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const startLongPress = () => {
    if (readOnly) return;
    clearLongPress();
    longPressTimerRef.current = window.setTimeout(() => {
      setMenuOpen(true);
      longPressTimerRef.current = null;
    }, 550);
  };

  useEffect(
    () => () => {
      clearLongPress();
    },
    []
  );

  const copyEvent = async () => {
    try {
      await navigator.clipboard.writeText(
        [event.subject, event.body]
          .map((value) => text(value))
          .filter(Boolean)
          .join('\n')
      );
      showUiToast({ tone: 'success', title: 'Copied to clipboard' });
    } catch {
      showUiToast({ tone: 'error', title: 'Copy failed' });
    }
  };

  const markImportant = async () => {
    if (readOnly) return;
    setActionPending(true);
    try {
      await patchConversationEventRequest(event.id, { important: true });
      onEventChanged?.();
      showUiToast({ tone: 'success', title: 'Marked important' });
    } catch (error) {
      showUiToast({
        tone: 'error',
        title: 'Could not mark important',
        desc: error instanceof Error ? error.message : 'The bridge rejected the update.',
      });
    } finally {
      setActionPending(false);
    }
  };

  const softDelete = async () => {
    if (readOnly) return;
    setActionPending(true);
    try {
      await patchConversationEventRequest(event.id, { hidden: true });
      onEventChanged?.();
      toastUndo({
        title: 'Activity removed from this timeline',
        desc: 'The event is soft-deleted and can be restored.',
        undo: async () => {
          await restoreConversationEventRequest(event.id);
          onEventChanged?.();
        },
      });
    } catch (error) {
      showUiToast({
        tone: 'error',
        title: 'Could not remove activity',
        desc: error instanceof Error ? error.message : 'The bridge rejected the update.',
      });
    } finally {
      setActionPending(false);
    }
  };

  const reportSpam = async () => {
    if (readOnly || !spamEligible) return;
    setActionPending(true);
    try {
      await reportConversationEventSpamRequest(event.id, {
        reason: 'Reported by PBK operator from unified inbox',
        actor: 'PBK operator',
      });
      onEventChanged?.();
      showUiToast({
        tone: 'warning',
        title: 'Reported as spam',
        desc: 'PBK recorded the report. Explicit opt-outs are also added to DNC.',
      });
    } catch (error) {
      showUiToast({
        tone: 'error',
        title: 'Spam report failed',
        desc: error instanceof Error ? error.message : 'The bridge rejected the report.',
      });
    } finally {
      setActionPending(false);
      setConfirmSpam(false);
    }
  };

  const eventMenu = (
    <>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="pbk-conversation-event-menu-trigger"
            aria-label="Open activity actions"
          >
            {actionPending ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <MoreHorizontal size={15} />
            )}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="pbk-conversation-event-menu">
          <DropdownMenuItem onSelect={() => void copyEvent()}>
            <Copy />
            Copy
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void markImportant()}>
            <Flag />
            Mark important
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {spamEligible && (
            <DropdownMenuItem onSelect={() => setConfirmSpam(true)}>
              <ShieldCheck />
              Report spam
            </DropdownMenuItem>
          )}
          <DropdownMenuItem variant="destructive" onSelect={() => setConfirmDelete(true)}>
            <Trash2 />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {spamEligible && (
        <AlertDialog open={confirmSpam} onOpenChange={setConfirmSpam}>
          <AlertDialogContent className="pbk-conversation-confirm-dialog">
            <AlertDialogHeader>
              <AlertDialogTitle>Report this inbound message as spam?</AlertDialogTitle>
              <AlertDialogDescription>
                PBK will keep an audit record. If this message contains an explicit opt-out, the
                seller phone is added to DNC.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction onClick={() => void reportSpam()}>
                <ShieldCheck size={14} />
                Report spam
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent className="pbk-conversation-confirm-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this activity from the seller timeline?</AlertDialogTitle>
            <AlertDialogDescription>
              PBK will soft-delete the event and keep the provider record intact. You can undo the
              removal from the confirmation toast.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep activity</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirmDelete(false);
                void softDelete();
              }}
            >
              <Trash2 size={14} />
              Remove activity
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );

  const deleteButton = (
    <button
      type="button"
      className="pbk-conversation-event-delete"
      onClick={(clickEvent) => {
        clickEvent.stopPropagation();
        setConfirmDelete(true);
      }}
      disabled={actionPending}
      aria-label="Delete activity from timeline"
      title="Delete activity"
    >
      {actionPending ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
    </button>
  );

  if (message) {
    return (
      <article
        className={`pbk-conversation-bubble ${outbound ? 'outbound' : 'inbound'}`}
        aria-label={`${outbound ? 'Outbound' : 'Inbound'} ${kind}`}
        onPointerDown={startLongPress}
        onPointerUp={clearLongPress}
        onPointerCancel={clearLongPress}
        onPointerMove={clearLongPress}
      >
        {!readOnly && eventMenu}
        {event.subject && <div className="pbk-conversation-subject">{event.subject}</div>}
        <div className="pbk-conversation-body">{body}</div>
        <div className="pbk-conversation-event-meta">
          <span>{formatTime(event.occurredAt)}</span>
          <span>{text(event.provider, kind)}</span>
          <span className={`status ${text(event.status).toLowerCase()}`}>
            {text(event.status, outbound ? (readOnly ? 'Unconfirmed' : 'sent') : 'received').replace(/_/g, ' ')}
          </span>
          {!readOnly && deleteButton}
        </div>
      </article>
    );
  }

  return (
    <article
      className={`pbk-conversation-event-row ${kind}`}
      onPointerDown={startLongPress}
      onPointerUp={clearLongPress}
      onPointerCancel={clearLongPress}
      onPointerMove={clearLongPress}
    >
      {!readOnly && eventMenu}
      <span className="pbk-conversation-event-icon">
        <EventIcon kind={kind} />
      </span>
      <div className="pbk-conversation-event-content">
        <div className="pbk-conversation-event-heading">
          <strong>{text(event.eventType, 'System activity').replace(/_/g, ' ')}</strong>
          <span className="pbk-conversation-event-time-actions">
            <span>{formatTime(event.occurredAt)}</span>
            {!readOnly && deleteButton}
          </span>
        </div>
        {kind === 'call' && callPresentation ? (
          <div className="pbk-conversation-call-summary">
            <div className="pbk-conversation-call-facts">
              <span>
                <Clock3 size={12} aria-hidden="true" />
                {callPresentation.duration}
              </span>
              <span className={`sentiment ${callPresentation.sentiment.tone}`}>
                {callPresentation.sentiment.label}
              </span>
            </div>
            <p>{callPresentation.summary}</p>
          </div>
        ) : kind === 'coaching' ? (
          <div className="pbk-conversation-coaching-tip">
            <Lightbulb size={15} aria-hidden="true" />
            <span>
              <strong>{text(event.subject, 'Post-call coaching')}</strong>
              <small>{body}</small>
            </span>
          </div>
        ) : kind === 'transcript' ? (
          <>
            <button
              type="button"
              className="pbk-conversation-transcript-toggle"
              onClick={() => setExpanded((value) => !value)}
              aria-expanded={expanded}
            >
              {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              {expanded ? 'Collapse transcript' : 'Open transcript'}
            </button>
            <p className={expanded ? '' : 'clamped'}>{body}</p>
            {expanded && transcriptSegments.length > 0 && (
              <div className="pbk-conversation-transcript-segments">
                {transcriptSegments.map((segment, index) => (
                  <button
                    key={`${segment.start}-${index}`}
                    type="button"
                    onClick={() => seekRecording(segment.start)}
                    disabled={!recordingUrl}
                    title={recordingUrl ? `Play at ${segment.start.toFixed(1)} seconds` : undefined}
                  >
                    <Play size={10} aria-hidden="true" />
                    {segment.text}
                  </button>
                ))}
              </div>
            )}
          </>
        ) : (
          <p>{body}</p>
        )}
        <div className="pbk-conversation-event-meta">
          <span>{text(event.actorName || event.provider, 'PBK runtime')}</span>
          <span className={`status ${text(event.status).toLowerCase()}`}>
            {text(event.status, 'recorded').replace(/_/g, ' ')}
          </span>
        </div>
        {showRecordingActions && (
          <div className="flex flex-wrap items-center gap-2">
            {!recordingUrl && (
              <button
                type="button"
                className="pbk-btn pbk-btn-ghost"
                aria-label="Play recording"
                disabled={loadingRecording}
                onClick={() => void openRecording()}
              >
                <Play size={14} aria-hidden="true" />
                {loadingRecording ? 'Loading recording...' : 'Play'}
              </button>
            )}
            {transcript && (
              <button type="button" className="pbk-btn pbk-btn-ghost" onClick={exportTranscript}>
                <Download size={14} aria-hidden="true" />
                Download transcript (.txt)
              </button>
            )}
          </div>
        )}
        {recordingUnavailable && <p role="status">Recording unavailable</p>}
        {recordingUrl && (
          <audio
            key={recordingKey}
            ref={audioRef}
            controls
            preload={readOnly || readyPlayback ? 'none' : 'metadata'}
            src={recordingUrl}
            onPlay={(event) => {
              if (!event.currentTarget.paused) claimPlayback();
            }}
            onError={() => setPlayback({ key: recordingKey, status: 'unavailable' })}
          >
            Your browser does not support audio playback.
          </audio>
        )}
      </div>
    </article>
  );
}

export function ConversationTimeline({
  thread,
  recipientSummary,
  events,
  loading,
  loadingMore,
  error,
  hasMore,
  onRetry,
  onLoadMore,
  onOpenProfile,
  onComposeChannel,
  onLatestSeen,
  onEventChanged,
  channelFilter,
  readOnly = false,
}: ConversationTimelineProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const timelinePlayback = useRef<TimelinePlayback>({ active: null }).current;
  const atBottomRef = useRef(true);
  const previousThreadIdRef = useRef('');
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const groups = useMemo(
    () =>
      groupConversationEventsByDay(
        channelFilter
          ? events.filter((event) => {
              const kind = eventKind(event);
              return kind === channelFilter || (channelFilter === 'call' && kind === 'transcript');
            })
          : events,
        { timeZone }
      ) as Array<{
        key: string;
        label: string;
        events: ConversationEvent[];
      }>,
    [channelFilter, events, timeZone]
  );
  const latestEventId = useMemo(() => {
    let latest: ConversationEvent | null = null;
    for (const event of events) {
      if (!latest || Date.parse(event.occurredAt) > Date.parse(latest.occurredAt)) latest = event;
    }
    return latest?.id || '';
  }, [events]);
  const leadId = text(thread?.leadId);
  const phone = threadContactValue(thread, recipientSummary, 'phone');
  const email = threadContactValue(thread, recipientSummary, 'email');
  const property = record(thread?.property);
  const propertyAddress = text(property.address || property.propertyAddress || property.line1);
  const contactLine = [phone, email, propertyAddress].filter(Boolean).join(' · ');
  const analyzeHref = leadId ? `/deal/${encodeURIComponent(leadId)}` : '/analyzer';

  useEffect(() => {
    if (!thread?.id || !latestEventId || !scrollRef.current) return undefined;
    const threadChanged = previousThreadIdRef.current !== thread.id;
    previousThreadIdRef.current = thread.id;
    if (!threadChanged && !atBottomRef.current) return undefined;
    const frame = window.requestAnimationFrame(() => {
      const node = scrollRef.current;
      if (!node) return;
      node.scrollTop = node.scrollHeight;
      atBottomRef.current = true;
      onLatestSeen?.();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [latestEventId, onLatestSeen, thread?.id]);

  return (
    <section className="pbk-conversation-timeline" aria-label="Conversation timeline">
      <header className="pbk-conversation-timeline-head">
        <div className="pbk-conversation-title-block">
          <div className="pbk-eyebrow">Unified seller timeline</div>
          <h2 tabIndex={readOnly ? -1 : undefined}>{thread?.title || 'Choose a conversation'}</h2>
          {thread && (
            <p className="pbk-conversation-contact-line">
              {contactLine || 'No canonical phone or email on this seller yet'}
            </p>
          )}
          <p>
            {thread
              ? `${thread.unreadCount || 0} unread · ${thread.status || 'open'}`
              : 'Select a seller thread to view messages, calls, contracts, and approvals.'}
          </p>
          {thread && channelFilter && (
            <p className="pbk-reader-channel">
              Showing {channelFilter === 'sms' ? 'SMS' : channelFilter === 'call' ? 'calls' : 'email'} only
            </p>
          )}
        </div>
        {thread && (
          <div className="pbk-conversation-quick-actions" aria-label="Seller quick actions">
            {!readOnly && (phone ? (
              <a
                className="pbk-conversation-quick-action"
                data-thread-action="call"
                href={`tel:${phone}`}
                aria-label={`Call ${thread.title || phone}`}
              >
                <Phone size={14} />
                <span>Call</span>
              </a>
            ) : (
              <button
                type="button"
                className="pbk-conversation-quick-action"
                data-thread-action="call"
                disabled
                title="Add a phone number before calling"
              >
                <Phone size={14} />
                <span>Call</span>
              </button>
            ))}
            {!readOnly && <button
              type="button"
              className="pbk-conversation-quick-action"
              data-thread-action="sms"
              disabled={!phone}
              onClick={() => onComposeChannel?.('sms')}
              title={phone ? 'Write an SMS to this seller' : 'Add a phone number before texting'}
            >
              <MessageSquare size={14} />
              <span>SMS</span>
            </button>}
            {!readOnly && <button
              type="button"
              className="pbk-conversation-quick-action"
              data-thread-action="email"
              disabled={!email}
              onClick={() => onComposeChannel?.('email')}
              title={email ? 'Write an email to this seller' : 'Add an email before sending'}
            >
              <Mail size={14} />
              <span>Email</span>
            </button>}
            {leadId ? (
              <Link
                className="pbk-conversation-quick-action"
                data-thread-action="lead"
                to={`/leads/${encodeURIComponent(leadId)}`}
              >
                <UserRound size={14} />
                <span>Lead</span>
              </Link>
            ) : (
              <button
                type="button"
                className="pbk-conversation-quick-action"
                data-thread-action="lead"
                onClick={onOpenProfile}
              >
                <UserRound size={14} />
                <span>Lead</span>
              </button>
            )}
            {(leadId || !readOnly) && <Link
              className="pbk-conversation-quick-action"
              data-thread-action="analyze"
              to={analyzeHref}
            >
              <LineChart size={14} />
              <span>Analyze</span>
            </Link>}
          </div>
        )}
      </header>

      <div
        ref={scrollRef}
        className="pbk-conversation-timeline-scroll"
        onScroll={(event) => {
          const node = event.currentTarget;
          const atBottom = node.scrollHeight - node.scrollTop - node.clientHeight < 32;
          atBottomRef.current = atBottom;
          if (atBottom) onLatestSeen?.();
        }}
      >
        {loading &&
          Array.from({ length: 5 }, (_, index) => (
            <div key={index} className="pbk-conversation-bubble-skeleton" aria-hidden="true" />
          ))}

        {!loading && error && (
          <div className="pbk-conversation-inline-state error" role="alert">
            <AlertCircle size={18} />
            <strong>Timeline unavailable</strong>
            <span>{error}</span>
            <button type="button" onClick={onRetry}>
              <RefreshCw size={14} />
              Retry
            </button>
          </div>
        )}

        {!loading &&
          !error &&
          groups.map((group) => (
            <div key={group.key} className="pbk-conversation-day-group">
              <div className="pbk-conversation-day-label">
                <span>{group.label}</span>
              </div>
              {group.events.map((event) => (
                <ConversationEventRow
                  key={event.id}
                  event={event}
                  onEventChanged={onEventChanged}
                  timelinePlayback={timelinePlayback}
                  readOnly={readOnly}
                />
              ))}
            </div>
          ))}

        {!loading && !error && thread && !groups.length && (
          <div className="pbk-conversation-inline-state">
            <CheckCircle2 size={18} />
            <strong>{channelFilter ? 'No matching activity' : 'No activity yet'}</strong>
            <span>{channelFilter
              ? (hasMore ? 'Load earlier activity to look for more matches.' : 'No events match this channel.')
              : 'The seller thread exists, but no provider events have landed.'}</span>
          </div>
        )}

        {!loading && !error && !thread && (
          <div className="pbk-conversation-inline-state">
            <MessageSquare size={18} />
            <strong>Select a seller</strong>
            <span>The full cross-channel timeline will open here.</span>
          </div>
        )}

        {hasMore && !loading && !error && (
          <button
            type="button"
            className="pbk-conversation-load-more"
            onClick={onLoadMore}
            disabled={loadingMore}
          >
            {loadingMore && <Loader2 size={14} className="animate-spin" />}
            {loadingMore ? 'Loading history' : 'Load earlier activity'}
          </button>
        )}
      </div>
    </section>
  );
}
