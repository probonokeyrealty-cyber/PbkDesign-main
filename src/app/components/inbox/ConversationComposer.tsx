import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Loader2,
  Mail,
  MessageSquare,
  Mic,
  Send,
  SlidersHorizontal,
  Sparkles,
  Square,
  UserRoundPen,
  WandSparkles,
} from 'lucide-react';
import { getSmsSegmentInfo } from '../../routes/inboxRuntimeLogic.js';
import { beginInboxSubmission, isInboxSubmissionHeld } from './inboxSubmission';
import { conversationDraftNamespace, createMemoryDraftNamespaces } from './conversationDraftStore';
import { useConversationDraft } from './useConversationDraft';
import {
  fetchReplyTemplatesRequest,
  fetchSenderIdentitiesRequest,
  fetchSenderRecommendationRequest,
  getRuntimeConfig,
  getRuntimeTeamSession,
  refineConversationDraftRequest,
  RuntimeBridgeError,
  sendConversationMessageRequest,
  syncSenderIdentitiesRequest,
  type CommunicationSenderIdentity,
  type ConversationEvent,
  type ConversationThread,
  type ManualSendOutbox,
  type ReplyTemplateRecord,
} from '../../utils/runtimeBridge';
import { fetchPhoneInventory } from '../../utils/phoneDialerApi';
import { showUiToast } from '../../utils/uiFeedback';
import {
  getSenderRestrictionReason,
  isConversationApprovalRequired,
} from '../../routes/conversationRuntimeLogic.js';
import { SenderIdentitySelect } from './SenderIdentitySelect';

type Channel = 'sms' | 'email';

type ConversationComposerProps = {
  thread: ConversationThread;
  lead?: Record<string, unknown> | null;
  recipientSummary?: { phone?: string; email?: string } | null;
  events: ConversationEvent[];
  initialChannel?: Channel;
  focusToken?: number;
  onSent: () => void;
};

type SpeechRecognitionResultEvent = Event & {
  results: SpeechRecognitionResultList;
};

type SpeechRecognitionLike = EventTarget & {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: Event & { error?: string }) => void) | null;
  onresult: ((event: SpeechRecognitionResultEvent) => void) | null;
  start: () => void;
  stop: () => void;
};

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

type ComposerOutcome = {
  tone: 'success' | 'warning' | 'error';
  title: string;
  detail: string;
  source?: string;
  actionLabel?: string;
};

function getOutboxSendTone(outbox?: ManualSendOutbox): ComposerOutcome['tone'] | null {
  if (!outbox) return null;
  const status = String(outbox.status || outbox.timelineStatus || '').toLowerCase();
  if (status === 'sent') return 'success';
  if (status === 'failed') return 'error';
  if (outbox.retryable) return 'warning';
  return null;
}

function buildOutboxSendOutcome({
  outbox,
  channel,
  fallbackResult = '',
}: {
  outbox?: ManualSendOutbox;
  channel: Channel;
  fallbackResult?: string;
}): ComposerOutcome | null {
  const tone = getOutboxSendTone(outbox);
  if (!tone || !outbox) return null;
  if (tone === 'success') {
    return {
      tone,
      title: channel === 'sms' ? 'SMS accepted for sending' : 'Email accepted for sending',
      detail: 'The sending service accepted the message. Delivery is not confirmed.',
      source: outbox.provider,
    };
  }
  const reason = outbox.error || fallbackResult || 'Delivery was not confirmed.';
  return {
    tone,
    title: 'Send unconfirmed',
    detail: `${reason} Check the conversation before sending another message.`,
  };
}

function speechRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined') return null;
  const speechWindow = window as typeof window & {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition || null;
}

function record(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown, fallback = '') {
  return String(value ?? fallback).trim();
}

function getLeadProfile(payload?: Record<string, unknown> | null) {
  const root = record(payload);
  return record(root.lead || root.profile || root);
}

function getRecipient(
  thread: ConversationThread,
  lead: Record<string, unknown> | null | undefined,
  recipientSummary: { phone?: string; email?: string } | null | undefined,
  channel: Channel
) {
  const identityType = channel === 'sms' ? 'phone' : 'email';
  const identity = thread.identities?.find((candidate) => candidate.identityType === identityType);
  const profile = getLeadProfile(lead);
  const seller = record(profile.seller);
  return text(
    identity?.displayValue ||
      identity?.normalizedValue ||
      identity?.value ||
      recipientSummary?.[channel === 'sms' ? 'phone' : 'email'] ||
      profile[channel === 'sms' ? 'phone' : 'email'] ||
      seller[channel === 'sms' ? 'phone' : 'email']
  );
}

function latestInboundBody(events: ConversationEvent[]) {
  return [...events]
    .sort((left, right) => Date.parse(right.occurredAt) - Date.parse(left.occurredAt))
    .find((event) => text(event.direction).toLowerCase() === 'inbound')?.body;
}

function normalizeTemplates(response: {
  selected?: ReplyTemplateRecord;
  templates?: Record<string, ReplyTemplateRecord>;
}) {
  const values = [
    ...(response.selected ? [response.selected] : []),
    ...Object.values(response.templates || {}),
  ];
  const seen = new Set<string>();
  return values.filter((template) => {
    const body = text(template.text || template.html);
    if (!body || seen.has(body)) return false;
    seen.add(body);
    return true;
  });
}

function dncBlocked(lead?: Record<string, unknown> | null) {
  const profile = getLeadProfile(lead);
  const compliance = record(profile.compliance);
  const status = text(profile.dncStatus || compliance.dncStatus).toLowerCase();
  return profile.dnc === true || /blocked|dnc|do_not_contact|do not contact/.test(status);
}

function explainRecommendationGuard(reasonCodes: string[]) {
  if (reasonCodes.includes('dnc_blocked')) return 'This seller is marked do not contact.';
  if (reasonCodes.some((reasonCode) => reasonCode.startsWith('consent_'))) {
    return 'Verified SMS consent is required before PBK can recommend a sender.';
  }
  if (reasonCodes.includes('no_eligible_sender')) {
    return 'No eligible sender is connected for this channel.';
  }
  return reasonCodes.length
    ? `No sender was approved: ${reasonCodes.join(', ').replace(/_/g, ' ')}.`
    : 'No sender was approved for this channel.';
}

function ComposerOutcomeBanner({
  outcome,
  label,
  onDismiss,
  onAction,
}: {
  outcome: ComposerOutcome;
  label: string;
  onDismiss: () => void;
  onAction?: () => void;
}) {
  const OutcomeIcon = outcome.tone === 'success' ? CheckCircle2 : AlertTriangle;
  return (
    <div
      className={`pbk-composer-outcome ${outcome.tone}`}
      role={outcome.tone === 'error' ? 'alert' : 'status'}
    >
      <OutcomeIcon size={15} />
      <span>
        <strong>{outcome.title}</strong>
        <small>{outcome.detail}</small>
        {outcome.source && (
          <details>
            <summary>Source details</summary>
            <small>{outcome.source}</small>
          </details>
        )}
      </span>
      {outcome.actionLabel && onAction && (
        <button type="button" onClick={onAction}>
          {outcome.actionLabel}
        </button>
      )}
      <button type="button" onClick={onDismiss} aria-label={`Dismiss ${label}`}>
        Dismiss
      </button>
    </div>
  );
}

export function ConversationComposer(props: ConversationComposerProps) {
  const [, refreshContext] = useState(0);
  const config = getRuntimeConfig();
  const sessionToken = getRuntimeTeamSession()?.token || '';
  const credential = config.apiKey || sessionToken ? JSON.stringify([config.apiKey || '', sessionToken]) : '';
  const context = JSON.stringify([config.endpoint || '', credential]);
  const [resolved, setResolved] = useState<{ context: string; namespace: string } | null>(null);
  const [memoryNamespaces] = useState(createMemoryDraftNamespaces);
  useEffect(() => {
    const refresh = () => refreshContext(value => value + 1);
    window.addEventListener('storage', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener('storage', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, []);
  useEffect(() => {
    let current = true;
    conversationDraftNamespace(config.endpoint || '', credential)
      .catch(() => null)
      .then(namespace => { if (current) setResolved({ context, namespace: namespace || memoryNamespaces.get(context) }); });
    return () => { current = false; };
  }, [context, config.endpoint, credential, memoryNamespaces]);
  if (resolved?.context !== context) {
    return <section className="pbk-conversation-composer" aria-label="Message composer" aria-busy="true">Preparing your draft...</section>;
  }
  return <ScopedConversationComposer key={resolved.namespace} {...props} draftNamespace={resolved.namespace} />;
}

function ScopedConversationComposer({
  thread,
  lead,
  recipientSummary,
  events,
  initialChannel = 'sms',
  focusToken = 0,
  onSent,
  draftNamespace,
}: ConversationComposerProps & { draftNamespace: string }) {
  const [channel, setChannel] = useState<Channel>(initialChannel);
  const [senderIdentities, setSenderIdentities] = useState<CommunicationSenderIdentity[]>([]);
  const [senderIdentityId, setSenderIdentityId] = useState('');
  const [recommendedId, setRecommendedId] = useState('');
  const [senderLoading, setSenderLoading] = useState(false);
  const [refining, setRefining] = useState(false);
  const [sending, setSending] = useState(false);
  const [listening, setListening] = useState(false);
  const [templates, setTemplates] = useState<ReplyTemplateRecord[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);
  const [notice, setNotice] = useState<ComposerOutcome | null>(null);
  const [sendOutcome, setSendOutcome] = useState<ComposerOutcome | null>(null);
  const [recommendationGuard, setRecommendationGuard] = useState('');
  const sendingRef = useRef(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const senderRequestSequence = useRef(0);
  const senderSyncAttempted = useRef(false);
  const templateRequestSequence = useRef(0);
  const composerTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const profile = getLeadProfile(lead);
  const seller = record(profile.seller);
  const property = record(profile.property);
  const templateLeadName = text(profile.leadName || profile.name || seller.name || thread.title);
  const templateAddress = text(profile.address || property.address || property.propertyAddress);
  const templateInboundBody = useMemo(() => latestInboundBody(events) || '', [events]);
  const recipient = getRecipient(thread, lead, recipientSummary, channel);
  const { store: draftStore, snapshot: draftSnapshot, reviewRequired, confirmRecipient } = useConversationDraft({
    namespace: draftNamespace, threadId: thread.id, leadId: thread.leadId || '', channel, recipient,
  });
  const { body, subject, sendLater, scheduledFor } = draftSnapshot.draft;
  const setBody = (value: string) => draftStore.update({ body: value });
  const setSubject = (value: string) => draftStore.update({ subject: value });
  const setSendLater = (value: boolean) => draftStore.update({ sendLater: value });
  const setScheduledFor = (value: string) => draftStore.update({ scheduledFor: value });
  const draftStoreRef = useRef(draftStore);
  draftStoreRef.current = draftStore;
  const mounted = useRef(true);
  const bodyRef = useRef(body);
  const subjectRef = useRef(subject);
  const channelRef = useRef(channel);
  bodyRef.current = body;
  subjectRef.current = subject;
  channelRef.current = channel;
  const selectedSender =
    senderIdentities.find((identity) => identity.id === senderIdentityId) || null;
  const senderRestriction = selectedSender ? getSenderRestrictionReason(selectedSender) : '';
  const recipientRepairHref = thread.leadId
    ? `/leads/${encodeURIComponent(thread.leadId)}`
    : '/leads?new=1';
  const senderMatchesChannel = selectedSender?.channel === channel;
  const blockedByDnc = dncBlocked(lead);
  const segmentInfo = useMemo(() => getSmsSegmentInfo(body), [body]);
  const scheduleInvalid =
    sendLater && (!scheduledFor || new Date(scheduledFor).getTime() <= Date.now());
  const sendFingerprint = JSON.stringify({
    threadId: thread.id,
    channel,
    senderIdentityId,
    recipient,
    subject: channel === 'email' ? subject.trim() : '',
    body: body.trim(),
    scheduledFor: sendLater ? scheduledFor : '',
  });
  const exactMessageAlreadyQueued = isInboxSubmissionHeld(sendFingerprint) || draftStore.isSubmissionHeld();
  const sendDisabledReason = blockedByDnc
    ? 'This seller is marked do not contact.'
    : recommendationGuard
      ? recommendationGuard
      : !recipient
        ? `Add ${channel === 'sms' ? 'a phone number' : 'an email address'} to this lead.`
        : senderLoading
          ? 'Connected senders are still loading.'
          : !senderIdentityId
            ? `Choose an eligible ${channel === 'sms' ? 'texting number' : 'email account'}.`
            : !senderMatchesChannel
              ? 'Choose a sender that matches the active channel.'
              : senderRestriction
                ? senderRestriction
                : !body.trim()
                  ? 'Write a message to enable Send.'
                  : scheduleInvalid
                    ? 'Choose a future schedule time.'
                    : exactMessageAlreadyQueued
                      ? 'This draft was already submitted. Check the conversation before sending another message.'
                      : draftSnapshot.warning || (reviewRequired
                        ? 'Review the recovered draft and confirm its recipient before sending.' : '');
  const canSend =
    Boolean(recipient && body.trim() && senderIdentityId && senderMatchesChannel) &&
    !senderLoading &&
    !senderRestriction &&
    !blockedByDnc &&
    !recommendationGuard &&
    !reviewRequired &&
    !scheduleInvalid &&
    !exactMessageAlreadyQueued &&
    !sending;
  const showSendGuard = Boolean(
    draftSnapshot.warning || reviewRequired ||
    blockedByDnc ||
    recommendationGuard ||
    !recipient ||
    senderLoading ||
    !senderIdentityId ||
    !senderMatchesChannel ||
    senderRestriction ||
    scheduleInvalid ||
    exactMessageAlreadyQueued
  );

  const loadSenders = useCallback(async () => {
    const requestId = ++senderRequestSequence.current;
    setSenderLoading(true);
    setNotice(null);
    setRecommendationGuard('');
    try {
      const [initialInventory, phoneInventory] = await Promise.all([
        fetchSenderIdentitiesRequest({ channel }),
        channel === 'sms' ? fetchPhoneInventory() : Promise.resolve(null),
      ]);
      let inventory = initialInventory;
      if (!(inventory.items || []).length && !senderSyncAttempted.current) {
        senderSyncAttempted.current = true;
        const sync = await syncSenderIdentitiesRequest();
        inventory = await fetchSenderIdentitiesRequest({ channel });
        const unavailableProviders = Object.entries(record(sync.providers))
          .filter(([, value]) => record(value).ok === false)
          .map(([provider]) => provider);
        if (unavailableProviders.length) {
          setNotice({
            tone: 'warning',
            title: 'Some senders need attention',
            detail: `${unavailableProviders.join(' and ')} could not refresh. Available connected identities are still shown.`,
          });
        }
      }
      const recommendation = await fetchSenderRecommendationRequest(thread.id, channel);
      if (requestId !== senderRequestSequence.current) return;
      const numbers = new Set(
        phoneInventory?.lines
          .filter((line) => line.provider === 'telnyx' && line.sms?.sendingAllowed)
          .map((line) => line.phoneNumber)
      );
      const identities = (inventory.items || []).filter(
        (identity) =>
          channel !== 'sms' || numbers.has(identity.normalizedAddress || identity.address)
      );
      const recommended = recommendation.recommended || null;
      setSenderIdentities(identities);
      setRecommendedId(recommended?.id || '');
      if (!recommended) {
        setRecommendationGuard(explainRecommendationGuard(recommendation.reasonCodes || []));
      } else if (channel === 'sms' && !identities.length) {
        setRecommendationGuard('No connected numbers are enabled for outgoing texts.');
      } else if (recommendation.reasonCodes?.includes('approval_required')) {
        setNotice({
          tone: 'warning',
          title: 'SMS approval required',
          detail:
            'Consent needs review. You can draft and submit this message, but PBK will not send it until an operator approves it.',
        });
      }
      setSenderIdentityId((current) => {
        if (!recommended) return '';
        if (identities.some((identity) => identity.id === current)) return current;
        if (
          recommended &&
          identities.some((identity) => identity.id === recommended.id) &&
          !getSenderRestrictionReason(recommended)
        ) {
          return recommended.id;
        }
        return '';
      });
    } catch (error) {
      if (requestId !== senderRequestSequence.current) return;
      setSenderIdentities([]);
      setSenderIdentityId('');
      setRecommendationGuard('Sender eligibility could not be verified.');
      setNotice({
        tone: 'error',
        title: 'Sender inventory unavailable',
        detail: error instanceof Error ? error.message : 'Unable to load connected senders.',
      });
    } finally {
      if (requestId === senderRequestSequence.current) setSenderLoading(false);
    }
  }, [channel, thread.id]);

  useEffect(() => {
    void loadSenders();
    return () => {
      senderRequestSequence.current += 1;
    };
  }, [loadSenders]);

  useEffect(() => {
    const requestId = ++templateRequestSequence.current;
    setTemplatesLoading(true);
    void fetchReplyTemplatesRequest({
      channel,
      leadName: templateLeadName,
      address: templateAddress,
      body: templateInboundBody,
    })
      .then((response) => {
        if (requestId === templateRequestSequence.current) {
          setTemplates(normalizeTemplates(response).slice(0, 4));
        }
      })
      .catch(() => {
        if (requestId === templateRequestSequence.current) setTemplates([]);
      })
      .finally(() => {
        if (requestId === templateRequestSequence.current) setTemplatesLoading(false);
      });
    return () => {
      templateRequestSequence.current += 1;
    };
  }, [channel, templateAddress, templateInboundBody, templateLeadName]);

  useEffect(
    () => {
      mounted.current = true;
      return () => {
        mounted.current = false;
        const recognition = recognitionRef.current;
        if (recognition) {
          recognition.onresult = null;
          recognition.onstart = null;
          recognition.onend = null;
          recognition.onerror = null;
          try { recognition.stop(); } catch { /* Already stopped. */ }
        }
      };
    },
    []
  );

  useEffect(() => {
    if (!focusToken) return;
    const node = composerTextareaRef.current;
    if (!node) return;
    node.focus({ preventScroll: true });
    node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [focusToken]);

  const startListening = () => {
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }
    const SpeechRecognition = speechRecognitionConstructor();
    if (!SpeechRecognition) {
      showUiToast({
        tone: 'warning',
        title: 'Voice dictation unavailable',
        desc: 'This browser does not expose speech recognition.',
      });
      return;
    }
    const recognition = new SpeechRecognition();
    let dictationRevision = draftStore.getSnapshot().revision;
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.lang = 'en-US';
    recognition.onstart = () => setListening(true);
    recognition.onend = () => setListening(false);
    recognition.onerror = (event) => {
      setListening(false);
      showUiToast({
        tone: 'error',
        title: 'Voice dictation stopped',
        desc: event.error || 'Speech recognition could not continue.',
      });
    };
    recognition.onresult = (event) => {
      if (!mounted.current || draftStoreRef.current !== draftStore || draftStore.getSnapshot().revision !== dictationRevision) return;
      const transcript = Array.from(event.results)
        .map((result) => result[0]?.transcript || '')
        .join(' ')
        .trim();
      if (transcript) {
        setBody(transcript);
        dictationRevision = draftStore.getSnapshot().revision;
      }
    };
    recognitionRef.current = recognition;
    recognition.start();
  };

  const refineDraft = async () => {
    if (!body.trim() || refining) return;
    const requestedChannel = channel;
    const requestedBody = body;
    const requestedSubject = subject;
    const requestedStore = draftStore;
    const requestedRevision = draftStore.getSnapshot().revision;
    setRefining(true);
    setNotice(null);
    try {
      const response = await refineConversationDraftRequest(thread.id, {
        channel,
        draft: requestedBody,
        subject: requestedSubject,
      });
      if (!response.refinedDraft) throw new Error(response.error || 'Ava returned no revision.');
      if (
        mounted.current && draftStoreRef.current === requestedStore &&
        requestedStore.getSnapshot().revision === requestedRevision &&
        channelRef.current === requestedChannel &&
        bodyRef.current === requestedBody &&
        subjectRef.current === requestedSubject
      ) {
        setBody(response.refinedDraft);
        setNotice({
          tone: response.degraded ? 'warning' : 'success',
          title: response.degraded ? 'Original draft preserved' : 'Ava refinement ready',
          detail: 'Review and edit the draft before sending. Nothing was sent automatically.',
        });
      } else {
        setNotice({
          tone: 'warning',
          title: 'Newer draft preserved',
          detail:
            'The message changed while Ava was working. Run Refine again on the current text.',
        });
      }
    } catch (error) {
      setNotice({
        tone: 'error',
        title: 'Ava refinement unavailable',
        detail: error instanceof Error ? error.message : 'Unable to refine this draft.',
      });
    } finally {
      setRefining(false);
    }
  };

  const sendMessage = async () => {
    if (sendingRef.current || !canSend) return;
    const finish = beginInboxSubmission(sendFingerprint);
    if (!finish) return;
    const submission = draftStore.beginSubmission();
    if (!submission) { finish(false); return; }
    sendingRef.current = true;
    const submittedChannel = channel;
    const submittedBody = body.trim();
    const submittedSubject = channel === 'email' ? subject.trim() : '';
    setSending(true);
    setSendOutcome(null);
    let hold = true;
    let clearAcceptedRevision = false;
    try {
      const response = await sendConversationMessageRequest(thread.id, {
        channel,
        senderIdentityId,
        body: submittedBody,
        subject: channel === 'email' ? submittedSubject : undefined,
        scheduledFor: sendLater ? new Date(scheduledFor).toISOString() : undefined,
        actor: 'PBK operator',
        requestedBy: 'unified-inbox-manual',
        source: 'unified_inbox_manual',
        manual: true,
        manualSend: true,
      });
      const approvalRequired = isConversationApprovalRequired(response);
      const outboxOutcome = buildOutboxSendOutcome({
        outbox: response.outbox,
        channel: submittedChannel,
        fallbackResult: String(response.error || response.result || ''),
      });
      const providerAccepted =
        response.ok !== false &&
        (outboxOutcome?.tone === 'success' || response.providerDeliveryClaimed === true);
      hold = approvalRequired || Boolean(response.scheduled) || !providerAccepted;
      setSendOutcome({
        source: outboxOutcome?.source,
        tone:
          approvalRequired || response.scheduled
            ? 'warning'
            : providerAccepted
              ? 'success'
              : 'error',
        title: approvalRequired
          ? 'Awaiting approval'
          : response.scheduled
            ? 'Message scheduled'
            : outboxOutcome?.title || (providerAccepted ? 'Accepted for sending' : 'Send unconfirmed'),
        detail: approvalRequired
          ? 'This message will not send unless it is approved.'
          : response.scheduled
            ? `Scheduled for ${new Date(response.scheduledFor || scheduledFor).toLocaleString()}.`
            : outboxOutcome?.detail ||
              (providerAccepted
                ? 'Acceptance for sending does not confirm delivery.'
                : 'No sending confirmation was returned. Check the conversation before sending another message.'),
      });
      clearAcceptedRevision = !hold;
      onSent();
    } catch (error) {
      if (error instanceof RuntimeBridgeError && error.code === 'draft_only') {
        hold = false;
        setSendOutcome({ tone: 'warning', title: 'Not sent', detail: error.message });
        return;
      }
      setSendOutcome({
        tone: 'error',
        title: 'Send unconfirmed',
        detail:
          `Check the conversation before sending another message. ${error instanceof Error ? error.message : ''}`.trim(),
      });
      onSent();
    } finally {
      submission.finish(hold, clearAcceptedRevision);
      finish(hold);
      sendingRef.current = false;
      setSending(false);
    }
  };

  return (
    <section className="pbk-conversation-composer" aria-label="Message composer">
      <div className="pbk-composer-scroll-body">
        <div className="pbk-composer-topline">
          <div className="pbk-composer-channel" aria-label="Message channel">
            <button
              type="button"
              className={channel === 'sms' ? 'active' : ''}
              aria-pressed={channel === 'sms'}
              onClick={() => {
                setChannel('sms');
                setNotice(null);
              }}
            >
              <MessageSquare size={14} />
              SMS
            </button>
            <button
              type="button"
              className={channel === 'email' ? 'active' : ''}
              aria-pressed={channel === 'email'}
              onClick={() => {
                setChannel('email');
                setNotice(null);
              }}
            >
              <Mail size={14} />
              Email
            </button>
          </div>
          <span className="pbk-composer-recipient" title={recipient || undefined}>
            To: {recipient || `No ${channel === 'sms' ? 'phone number' : 'email address'}`}
          </span>
        </div>

        <SenderIdentitySelect
          identities={senderIdentities}
          selectedId={senderIdentityId}
          recommendedId={recommendedId}
          loading={senderLoading}
          disabled={sending}
          onChange={(identityId) => {
            setSenderIdentityId(identityId);
            setNotice(null);
          }}
        />

        {channel === 'email' && (
          <label className="pbk-composer-subject">
            <span>Subject</span>
            <input
              id="conversation-email-subject"
              name="subject"
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
              placeholder="Seller follow-up"
            />
          </label>
        )}

        <div className={`pbk-composer-advanced ${mobileToolsOpen ? 'open' : ''}`}>
          <div className="pbk-composer-smart-replies" aria-label="Ava smart replies">
            <span>
              <Sparkles size={12} />
              Smart replies
            </span>
            {templatesLoading && <Loader2 size={13} className="animate-spin" />}
            {templates.map((template, index) => (
              <button
                key={`${template.templateKey || 'reply'}-${index}`}
                type="button"
                onClick={() => {
                  setBody(text(template.text || template.html));
                  if (channel === 'email' && template.subject) setSubject(template.subject);
                }}
                title={text(template.text || template.html)}
              >
                {text(template.text || template.html).slice(0, 52)}
              </button>
            ))}
          </div>

          <div className="pbk-composer-tools">
            <button
              type="button"
              className={listening ? 'active listening' : ''}
              onClick={startListening}
              aria-pressed={listening}
            >
              {listening ? <Square size={13} /> : <Mic size={14} />}
              {listening ? 'Stop dictation' : 'Ava mic'}
            </button>
            <button
              type="button"
              onClick={() => void refineDraft()}
              disabled={!body.trim() || refining}
            >
              {refining ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <WandSparkles size={14} />
              )}
              Refine with Ava
            </button>
            <label className="pbk-composer-schedule-toggle">
              <input
                id="conversation-send-later"
                name="sendLater"
                type="checkbox"
                checked={sendLater}
                onChange={(event) => setSendLater(event.target.checked)}
              />
              <CalendarClock size={14} />
              Send later
            </label>
            {sendLater && (
              <input
                id="conversation-scheduled-for"
                name="scheduledFor"
                type="datetime-local"
                value={scheduledFor}
                onChange={(event) => setScheduledFor(event.target.value)}
                aria-label="Scheduled send time"
              />
            )}
            <span className="pbk-composer-count">
              {channel === 'sms'
                ? `${segmentInfo.segments} segment${segmentInfo.segments === 1 ? '' : 's'} · ${segmentInfo.encoding}`
                : `${body.length} characters`}
            </span>
          </div>
        </div>

        {showSendGuard && !canSend && sendDisabledReason && !sending && (
          <div
            id="conversation-send-requirement"
            className={`pbk-composer-guard ${
              blockedByDnc || recommendationGuard || senderRestriction || scheduleInvalid
                ? ''
                : 'neutral'
            }`}
            role={blockedByDnc || recommendationGuard ? 'alert' : 'status'}
          >
            <span>{sendDisabledReason}</span>
            {!recipient && (
              <Link to={recipientRepairHref}>
                <UserRoundPen size={13} aria-hidden="true" />
                {thread.leadId ? 'Add contact info' : 'Create lead'}
              </Link>
            )}
          </div>
        )}

        {notice && (
          <ComposerOutcomeBanner
            outcome={notice}
            label="composer notice"
            onDismiss={() => setNotice(null)}
          />
        )}
        {draftSnapshot.warning && (
          <div className="pbk-composer-guard" role="alert"><span>{draftSnapshot.warning}</span></div>
        )}
        {reviewRequired && (
          <div className="pbk-composer-guard pbk-composer-draft-recovery neutral" role="status">
            <span>Draft recovered for {channel === 'sms' ? 'SMS' : 'email'} to {recipient}.</span>
            <button type="button" className="pbk-btn pbk-btn-ghost pbk-btn-sm" onClick={confirmRecipient}>Confirm recipient</button>
          </div>
        )}
        {sendOutcome && (
          <ComposerOutcomeBanner
            outcome={sendOutcome}
            label="send result"
            onDismiss={() => setSendOutcome(null)}
          />
        )}
      </div>

      <div className="pbk-composer-send-row">
        <div className="pbk-composer-draft-shell">
          <button
            type="button"
            className="pbk-composer-mobile-tools-toggle"
            aria-expanded={mobileToolsOpen}
            aria-label={mobileToolsOpen ? 'Hide message tools' : 'Open message tools'}
            onClick={() => setMobileToolsOpen((open) => !open)}
          >
            <SlidersHorizontal size={16} />
            <span>Message tools</span>
          </button>
          <label className="pbk-composer-body">
            <span className="sr-only">Message body</span>
            <textarea
              ref={composerTextareaRef}
              id="conversation-message-body"
              name="body"
              value={body}
              onChange={(event) => setBody(event.target.value)}
              placeholder={
                channel === 'sms'
                  ? 'Write a clear seller text...'
                  : 'Write a thoughtful seller email...'
              }
              rows={2}
            />
          </label>
          <button
            type="button"
            className="pbk-composer-send-button"
            onClick={() => void sendMessage()}
            disabled={!canSend}
            aria-label={sendLater ? 'Schedule message' : 'Send message'}
            aria-describedby={
              showSendGuard && !canSend && sendDisabledReason && !sending
                ? 'conversation-send-requirement'
                : undefined
            }
          >
            {sending ? <Loader2 size={17} className="animate-spin" /> : <Send size={17} />}
            <span>{sendLater ? 'Schedule' : 'Send'}</span>
          </button>
        </div>
        <span className="pbk-composer-send-assurance">
          Ava edits the draft. Review the recipient before you press{' '}
          {sendLater ? 'Schedule' : 'Send'}. Required checks and approvals still apply.
        </span>
      </div>
    </section>
  );
}
