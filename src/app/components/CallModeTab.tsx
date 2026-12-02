import { useCallback, useEffect, useRef, useState } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import { Link } from 'react-router';
import '../../styles/call-workbench.css';
import { DealData, PBKPath } from '../types';
import { LiveCallInputs } from './LiveCallInputs';
import { LiveDealTrackerPanel } from './LiveDealTrackerPanel';
import { ScriptPanel } from './ScriptPanel';
import { InvestorYield } from './InvestorYield';
import { getLiveInputPath, getPathLabel, getPathOptions } from '../utils/pbk';
import type { AgentDealContext } from '../utils/agentDealContext';
import {
  patchLeadRequest,
  saveLeadNoteRequest,
  scheduleAppointmentRequest,
  sendOfferEmailRequest,
} from '../utils/runtimeBridge';
import { showUiToast } from '../utils/uiFeedback';

type ScriptVariant = 'owner' | 'agent';

interface CallModeTabProps {
  deal: DealData;
  onDealChange: (updates: Partial<DealData>) => void;
  selectedPath: PBKPath;
  onSelectPath: (path: PBKPath) => void;
  onPushScriptToAgent?: (context: AgentDealContext) => void | Promise<void>;
}

function getForcedVariant(path: PBKPath): ScriptVariant | null {
  if (path === 'cf' || path === 'mt') return 'agent';
  if (path === 'rbp') return 'owner';
  if (path === 'land-agent') return 'agent';
  if (path === 'land-owner' || path === 'rbp-land') return 'owner';
  return null;
}

function isCoCPath(path: PBKPath): path is 'cf' | 'mt' {
  return path === 'cf' || path === 'mt';
}

function normalizePhone(value = '') {
  return String(value || '').replace(/\D/g, '');
}

function getDealLeadId(deal: DealData) {
  return String(deal.leadId || (deal as DealData & { lead_id?: string }).lead_id || '').trim();
}

function getDealLeadName(deal: DealData) {
  return deal.sellerName || 'Seller';
}

function getTomorrowMorningIso() {
  const next = new Date();
  next.setDate(next.getDate() + 1);
  next.setHours(9, 0, 0, 0);
  return next.toISOString();
}

function buildOfferEmailBody(deal: DealData, selectedPath: PBKPath, callNotes = '') {
  const sellerName = deal.sellerName?.trim() || 'there';
  const address = deal.address?.trim() || 'your property';
  const pathLabel = getPathLabel(selectedPath);
  const offerLine =
    deal.agreedPrice || deal.offer || deal.mao60
      ? `We can review an offer range around $${Math.round(deal.agreedPrice || deal.offer || deal.mao60).toLocaleString()}.`
      : 'We can review the cleanest offer path once the remaining details are confirmed.';
  return [
    `Hi ${sellerName},`,
    '',
    `Following up on our conversation about ${address}. Based on the ${pathLabel} path, PBK can keep the next step simple and transparent.`,
    offerLine,
    callNotes.trim() ? `Call notes: ${callNotes.trim()}` : '',
    '',
    'If you want to keep moving, reply with the best time to talk through the next step.',
    '',
    'PBK Team',
  ]
    .filter(Boolean)
    .join('\n');
}

function getMissingLeadSyncMessage(action: string) {
  return `Create or sync this lead before ${action}.`;
}

export function CallModeTab({
  deal,
  onDealChange,
  selectedPath: activePath,
  onSelectPath,
  onPushScriptToAgent,
}: CallModeTabProps) {
  const [callNotes, setCallNotes] = useState(deal.notes || '');
  const [lastSavedNotes, setLastSavedNotes] = useState(deal.notes || '');
  const [postCallStatus, setPostCallStatus] = useState('');
  const [pendingPostCallAction, setPendingPostCallAction] = useState('');
  const [callView, setCallView] = useState('talk');
  const noteScope = getDealLeadId(deal) || deal.address;
  const previousNoteScope = useRef(noteScope);
  const [scriptVariant, setScriptVariant] = useState<ScriptVariant>(
    deal.contact === 'realtor' ? 'agent' : 'owner'
  );
  const pathOptions = getPathOptions({ type: deal.type, contact: deal.contact });
  const forcedVariant = getForcedVariant(activePath);
  const activeScriptVariant = forcedVariant ?? scriptVariant;

  useEffect(() => {
    setScriptVariant(deal.contact === 'realtor' ? 'agent' : 'owner');
  }, [deal.contact]);

  useEffect(() => {
    if (forcedVariant) {
      setScriptVariant(forcedVariant);
    }
  }, [forcedVariant]);

  useEffect(() => {
    if (previousNoteScope.current === noteScope) return;
    previousNoteScope.current = noteScope;
    setCallNotes(deal.notes || '');
    setLastSavedNotes(deal.notes || '');
  }, [noteScope, deal.notes]);

  const saveCallNotes = useCallback(async () => {
    const note = callNotes.trim();
    if (!note || note === lastSavedNotes.trim()) return;
    const leadId = getDealLeadId(deal);
    if (!leadId) {
      setPostCallStatus(getMissingLeadSyncMessage('saving call notes'));
      return;
    }
    try {
      const response = await saveLeadNoteRequest({
        leadId,
        leadName: getDealLeadName(deal),
        address: deal.address,
        email: deal.sellerEmail || '',
        phone: deal.sellerPhone || '',
        note,
        actor: 'Call Mode',
        source: 'deal-view-call-mode',
      });
      if (response.ok === false) throw new Error('The call notes could not be saved.');
      setLastSavedNotes(note);
      setPostCallStatus('Call notes saved for your team.');
    } catch (error) {
      showUiToast({
        tone: 'error',
        title: 'Call notes not saved',
        desc: error instanceof Error ? error.message : 'The call notes could not be saved.',
      });
    }
  }, [callNotes, deal, lastSavedNotes]);

  const handleScheduleFollowUp = async () => {
    const leadId = getDealLeadId(deal);
    if (!leadId) {
      showUiToast({
        tone: 'warning',
        title: 'Save this lead first',
        desc: getMissingLeadSyncMessage('scheduling a follow-up'),
      });
      return;
    }
    setPendingPostCallAction('schedule');
    setPostCallStatus('');
    try {
      const startTime = getTomorrowMorningIso();
      await scheduleAppointmentRequest({
        leadId,
        leadName: getDealLeadName(deal),
        address: deal.address,
        email: deal.sellerEmail || '',
        phone: deal.sellerPhone || '',
        startTime,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York',
        source: 'deal-view-call-mode',
        actor: 'Call Mode',
        notes: callNotes.trim() || `Follow-up for ${getPathLabel(activePath)} path.`,
      });
      setPostCallStatus(`Callback added to PBK for ${new Date(startTime).toLocaleString()}. A calendar booking has not been confirmed.`);
      showUiToast({
        tone: 'success',
        title: 'Callback added to PBK',
        desc: 'The callback is on your PBK list. A calendar booking has not been confirmed.',
      });
    } catch (error) {
      showUiToast({
        tone: 'error',
        title: 'Follow-up failed',
        desc: error instanceof Error ? error.message : 'The callback could not be added to PBK.',
      });
    } finally {
      setPendingPostCallAction('');
    }
  };

  const handleSendOfferEmail = async () => {
    const leadId = getDealLeadId(deal);
    if (!leadId) {
      showUiToast({
        tone: 'warning',
        title: 'Save this lead first',
        desc: getMissingLeadSyncMessage('sending an offer email'),
      });
      return;
    }
    if (!deal.sellerEmail?.includes('@')) {
      showUiToast({
        tone: 'error',
        title: 'Email blocked',
        desc: 'Add a valid seller email before sending an offer email.',
      });
      return;
    }
    setPendingPostCallAction('email');
    setPostCallStatus('');
    try {
      const subject = `Offer next steps for ${deal.address || 'your property'}`;
      const body = buildOfferEmailBody(deal, activePath, callNotes);
      const result = await sendOfferEmailRequest({
        leadId,
        leadName: getDealLeadName(deal),
        address: deal.address,
        email: deal.sellerEmail,
        phone: deal.sellerPhone || '',
        subject,
        body,
        selectedPath: activePath,
        selectedPathLabel: getPathLabel(activePath),
        source: 'call_floor_manual',
        manual: true,
        manualSend: true,
      });
      const status = String(result.result || result.status || '').toLowerCase();
      const queued =
        status.includes('approval') ||
        status.includes('queued') ||
        Boolean(result.approval || result.approvalId);
      setPostCallStatus(
        queued ? 'Offer email queued for approval.' : 'Offer email request submitted; delivery is not confirmed.'
      );
      showUiToast({
        tone: queued ? 'info' : 'success',
        title: queued ? 'Offer email queued for approval' : 'Offer email request submitted',
        desc: queued
          ? 'Your approval is required before the email can be sent.'
          : 'Check the lead timeline for send and delivery confirmation.',
      });
    } catch (error) {
      showUiToast({
        tone: 'error',
        title: 'Offer email failed',
        desc: error instanceof Error ? error.message : 'The offer email request was not accepted.',
      });
    } finally {
      setPendingPostCallAction('');
    }
  };

  const handleAddToCrm = async () => {
    const leadId = getDealLeadId(deal);
    if (!leadId) {
      showUiToast({
        tone: 'warning',
        title: 'Save this lead first',
        desc: getMissingLeadSyncMessage('updating lead details'),
      });
      return;
    }
    setPendingPostCallAction('crm');
    setPostCallStatus('');
    try {
      const result = await patchLeadRequest(leadId, {
        name: getDealLeadName(deal),
        address: deal.address,
        email: deal.sellerEmail || '',
        phone: normalizePhone(deal.sellerPhone || ''),
        selected_path: activePath,
        selectedPathLabel: getPathLabel(activePath),
        motivation_score: deal.motivationScore || 0,
        notes: callNotes.trim() || deal.notes || '',
        summary: callNotes.trim() || deal.notes || '',
        message: `Call Mode synced ${deal.address || getDealLeadName(deal)} to CRM after ${getPathLabel(activePath)} call review.`,
        source: 'deal_view_call_mode_manual',
        actor: 'Call Mode',
      });
      const status = String(result.result || result.status || '').replace(/_/g, ' ') || 'submitted';
      setPostCallStatus(`Lead profile ${status}.`);
      showUiToast({
        tone: 'success',
        title: 'Lead update submitted',
        desc: 'Review the lead record to confirm the latest details.',
      });
    } catch (error) {
      showUiToast({
        tone: 'error',
        title: 'Lead update failed',
        desc: error instanceof Error ? error.message : 'The lead update was not accepted.',
      });
    } finally {
      setPendingPostCallAction('');
    }
  };

  return (
    <div className="pbk-analyzer-main pbk-call-workbench">
      <header className="pbk-call-context-header">
        <div>
          <strong>{deal.sellerName || 'Seller'}</strong>
          <span>{deal.address || 'Property not selected'}</span>
        </div>
        {deal.leadId && (
          <Link
            className="pbk-btn pbk-btn-ghost pbk-btn-sm"
            to={`/leads/${encodeURIComponent(deal.leadId)}`}
          >
            Open lead
          </Link>
        )}
      </header>
      <Tabs.Root value={callView} onValueChange={setCallView} activationMode="manual">
        <Tabs.List className="pbk-call-view-tabs" aria-label="Call workbench views">
          <Tabs.Trigger value="talk">Talk</Tabs.Trigger>
          <Tabs.Trigger value="numbers">Numbers</Tabs.Trigger>
          <Tabs.Trigger value="followup">Follow-up</Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content
          value="talk"
          forceMount
          hidden={callView !== 'talk'}
          className="pbk-call-view-panel"
        >
          <section
            aria-labelledby="call-path-heading"
            className="pbk-analyzer-card pbk-analyzer-workbench-section"
          >
            <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
              <h2 id="call-path-heading" className="pbk-analyzer-section-title">
                Path selector
              </h2>
              <span className="pbk-call-active-path">
                Active packet: {getPathLabel(activePath)}
              </span>
            </div>

            <div className="pbk-call-path-grid" role="group" aria-label="Deal path">
              {pathOptions.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={option.id === activePath}
                  onClick={() => onSelectPath(option.id)}
                  className="pbk-btn pbk-btn-ghost"
                >
                  {option.label}
                </button>
              ))}
            </div>
          </section>

          <ScriptPanel
            key={JSON.stringify([noteScope, activePath, activeScriptVariant])}
            deal={deal}
            activePath={activePath}
            scriptVariant={activeScriptVariant}
            forcedVariant={forcedVariant}
            onScriptVariantChange={setScriptVariant}
            onPushScriptToAgent={onPushScriptToAgent}
          />

          <section
            aria-labelledby="call-notes-heading"
            className="pbk-analyzer-card pbk-analyzer-workbench-section"
          >
            <h2 id="call-notes-heading" className="pbk-analyzer-section-title mb-3">
              Call notes
            </h2>

            <textarea
              aria-label="Call notes"
              value={callNotes}
              onChange={(event) => {
                setCallNotes(event.target.value);
                onDealChange({ notes: event.target.value });
              }}
              onBlur={() => void saveCallNotes()}
              placeholder="Take notes during your call..."
              className="w-full h-32 px-3 py-2 border border-gray-200 dark:border-slate-700 rounded-lg bg-gray-50 dark:bg-slate-900 text-gray-900 dark:text-gray-100 text-[12.5px] outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all resize-vertical"
            />
          </section>
        </Tabs.Content>
        <Tabs.Content
          value="numbers"
          forceMount
          hidden={callView !== 'numbers'}
          className="pbk-call-view-panel"
        >
          {isCoCPath(activePath) ? (
            <div className="mb-3">
              <InvestorYield deal={deal} onDealChange={onDealChange} activePath={activePath} />
            </div>
          ) : null}
          <LiveDealTrackerPanel deal={deal} activePath={activePath} />
          <LiveCallInputs
            deal={deal}
            onDealChange={onDealChange}
            selectedPath={getLiveInputPath(activePath)}
            canonicalPath={activePath}
          />
        </Tabs.Content>
        <Tabs.Content
          value="followup"
          forceMount
          hidden={callView !== 'followup'}
          className="pbk-call-view-panel"
        >
          <section
            aria-labelledby="call-actions-heading"
            className="pbk-analyzer-card pbk-analyzer-workbench-section"
          >
            <h2 id="call-actions-heading" className="pbk-analyzer-section-title mb-3">
              Post-call actions
            </h2>

            <div className="space-y-2">
              {postCallStatus && (
                <div
                  role="status"
                  className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-[11px] text-sky-800 dark:border-sky-700 dark:bg-sky-950/30 dark:text-sky-200"
                >
                  {postCallStatus}
                </div>
              )}
              <button
                type="button"
                disabled={Boolean(pendingPostCallAction)}
                onClick={() => void handleScheduleFollowUp()}
                className="w-full px-4 py-2 rounded-lg bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-700 text-green-800 dark:text-green-300 text-[12px] font-medium text-left hover:bg-green-100 dark:hover:bg-green-900/30 transition-all disabled:cursor-wait disabled:opacity-60"
              >
                {pendingPostCallAction === 'schedule' ? 'Scheduling...' : 'Schedule Follow-up Call'}
              </button>
              <button
                type="button"
                disabled={Boolean(pendingPostCallAction)}
                onClick={() => void handleSendOfferEmail()}
                className="w-full px-4 py-2 rounded-lg bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-700 text-blue-800 dark:text-blue-300 text-[12px] font-medium text-left hover:bg-blue-100 dark:hover:bg-blue-900/30 transition-all disabled:cursor-wait disabled:opacity-60"
              >
                {pendingPostCallAction === 'email' ? 'Sending...' : 'Send Offer Email'}
              </button>
              <button
                type="button"
                disabled={Boolean(pendingPostCallAction)}
                onClick={() => void handleAddToCrm()}
                className="w-full px-4 py-2 rounded-lg bg-gray-50 dark:bg-slate-900 border border-gray-200 dark:border-slate-700 text-gray-800 dark:text-gray-300 text-[12px] font-medium text-left hover:bg-gray-100 dark:hover:bg-slate-800 transition-all disabled:cursor-wait disabled:opacity-60"
              >
                {pendingPostCallAction === 'crm' ? 'Syncing...' : 'Add to CRM'}
              </button>
            </div>
          </section>
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}
