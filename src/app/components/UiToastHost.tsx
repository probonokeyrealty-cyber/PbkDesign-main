import { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import {
  discardToastAction,
  runToastRetry,
  runToastUndo,
  type UiToastPayload,
} from '../utils/uiFeedback';

type ToastRecord = UiToastPayload & { id: number };

function staysVisible(toast: UiToastPayload) {
  return toast.critical || toast.tone === 'error' || toast.retryId || toast.undoId;
}

function ToastCard({ toast, dismiss }: { toast: ToastRecord; dismiss: (id: number) => void }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const actionRunning = useRef(false);
  const { id, critical, tone = 'info' } = toast;
  const persistent = Boolean(staysVisible(toast));
  const Icon = tone === 'success' ? CheckCircle2 : tone === 'info' ? Info : AlertCircle;

  useEffect(() => {
    if (persistent || hovered || focused) return;
    const timeout = window.setTimeout(() => dismiss(id), 8000);
    return () => window.clearTimeout(timeout);
  }, [dismiss, focused, hovered, id, persistent]);

  async function act() {
    if (actionRunning.current) return;
    actionRunning.current = true;
    setFailed(false);
    setPending(true);
    try {
      if (toast.undoId) await runToastUndo(toast.undoId);
      else if (toast.retryId) await runToastRetry(toast.retryId);
      dismiss(id);
    } catch {
      setFailed(true);
    } finally {
      actionRunning.current = false;
      setPending(false);
    }
  }

  return (
    <li
      className={`ui-toast ui-toast-${tone}${critical ? ' ui-toast-critical' : ''}`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
    >
      <Icon className="ui-toast-icon" size={18} aria-hidden="true" />
      <div className="ui-toast-content">
        <div className="ui-toast-title">{toast.title}</div>
        {toast.desc && <div className="ui-toast-desc">{toast.desc}</div>}
        {(toast.retryId || toast.undoId) && toast.actionLabel && (
          <button type="button" className="ui-toast-action" disabled={pending} onClick={act}>
            {pending ? 'Working…' : toast.actionLabel}
          </button>
        )}
        {failed && (
          <div className="ui-toast-desc" role="alert">
            We couldn’t complete that action. Check the current status before trying again.
          </div>
        )}
      </div>
      <button
        type="button"
        className="ui-toast-dismiss"
        aria-label={`Dismiss notification: ${toast.title}`}
        disabled={pending}
        onClick={() => dismiss(id)}
      >
        <X size={16} aria-hidden="true" />
      </button>
    </li>
  );
}

export function UiToastHost() {
  const [toasts, setToasts] = useState<ToastRecord[]>([]);
  const [status, setStatus] = useState<ToastRecord>();
  const [alert, setAlert] = useState<ToastRecord>();
  const nextId = useRef(0);
  const records = useRef<ToastRecord[]>([]);

  const dismiss = useRef((id: number) => {
    const toast = records.current.find((item) => item.id === id);
    if (toast) discardToastAction(toast);
    records.current = records.current.filter((item) => item.id !== id);
    setToasts(records.current);
  }).current;

  useEffect(() => {
    function onToast(event: Event) {
      const detail = (event as CustomEvent<UiToastPayload>).detail;
      const toast = { ...detail, id: ++nextId.current };
      let routineCount = 0;
      records.current = [toast, ...records.current].filter(
        (item) => staysVisible(item) || ++routineCount <= 4
      );
      setToasts(records.current);
      if (toast.critical) setAlert(toast);
      else setStatus(toast);
    }

    window.addEventListener('pbk:ui-toast', onToast);
    return () => {
      window.removeEventListener('pbk:ui-toast', onToast);
      records.current.forEach(discardToastAction);
    };
  }, []);

  return (
    <>
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {status && <span key={status.id}>{status.title} {status.desc}</span>}
      </div>
      <div className="sr-only" aria-live="assertive" aria-atomic="true">
        {alert && <span key={alert.id}>{alert.title} {alert.desc}</span>}
      </div>
      {toasts.length > 0 && (
        <ul className="ui-toast-stack" aria-label="Notifications">
          {toasts.map((toast) => <ToastCard key={toast.id} toast={toast} dismiss={dismiss} />)}
        </ul>
      )}
    </>
  );
}
