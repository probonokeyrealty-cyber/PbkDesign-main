import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Eye, X } from 'lucide-react';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '../ui/popover';

export function LeadQuickPreview({
  children,
  preview,
  name,
  mobile = false,
  readerAddress,
}: {
  children: ReactNode;
  preview: ReactNode;
  name: string;
  mobile?: boolean;
  readerAddress?: string;
}) {
  const [mode, setMode] = useState<'hover' | 'explicit' | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const restoreFocus = useRef(false);
  const closeButton = useRef<HTMLButtonElement>(null);
  const previewLabel = `Quick preview for ${name}${readerAddress ? ` at ${readerAddress}` : ''}`;

  useEffect(() => () => clearTimeout(timer.current), []);

  function close() {
    clearTimeout(timer.current);
    setMode(null);
  }

  function enter(pointerType: string) {
    if (pointerType !== 'mouse') return;
    clearTimeout(timer.current);
    if (!mode) timer.current = setTimeout(() => setMode('hover'), 180);
  }

  function leave(pointerType: string) {
    if (pointerType !== 'mouse') return;
    clearTimeout(timer.current);
    if (mode === 'hover') timer.current = setTimeout(() => setMode(null), 200);
  }

  function togglePreview() {
    clearTimeout(timer.current);
    if (mode === 'explicit') {
      close();
    } else {
      restoreFocus.current = true;
      setMode('explicit');
      if (readerAddress && mode === 'hover') closeButton.current?.focus({ preventScroll: true });
    }
  }

  return (
    <Popover
      open={mode !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <PopoverAnchor asChild>
        <div
          className="pbk-lead-ledger-header pbk-lead-quick-preview-anchor"
          onPointerEnter={(event) => enter(event.pointerType)}
          onPointerLeave={(event) => leave(event.pointerType)}
          onClickCapture={(event) => {
            if (event.target instanceof Element && event.target.closest('[data-lead-queue-id]')) {
              close();
            }
          }}
        >
          {!readerAddress && children}
          <PopoverTrigger asChild>
            <button
              type="button"
              className={
                readerAddress ? 'pbk-leads-reader-trigger' : 'pbk-lead-quick-preview-trigger'
              }
              aria-label={previewLabel}
              onClick={(event) => {
                event.preventDefault();
                togglePreview();
              }}
            >
              {readerAddress && children}
              <span
                className={readerAddress ? 'pbk-leads-reader-preview-cue' : undefined}
                aria-hidden="true"
              >
                <Eye size={17} />
                {readerAddress && <span>Preview</span>}
              </span>
            </button>
          </PopoverTrigger>
        </div>
      </PopoverAnchor>
      <PopoverContent
        className={`pbk-lead-quick-preview-panel${readerAddress ? ' pbk-leads-reader-preview' : ''}`}
        aria-label={previewLabel}
        align="end"
        collisionPadding={{ top: 12, right: 12, bottom: mobile ? 76 : 12, left: 12 }}
        hideWhenDetached
        onPointerEnter={(event) => enter(event.pointerType)}
        onPointerLeave={(event) => leave(event.pointerType)}
        onOpenAutoFocus={(event) => {
          if (!restoreFocus.current) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          if (!restoreFocus.current) event.preventDefault();
          restoreFocus.current = false;
        }}
        onFocusCapture={() => {
          if (mode === 'hover') {
            clearTimeout(timer.current);
            restoreFocus.current = true;
            setMode('explicit');
          }
        }}
      >
        <div className="pbk-lead-quick-preview-title">
          {readerAddress ? (
            <div className="pbk-leads-reader-preview-identity">
              <span className="pbk-eyebrow">Saved lead preview</span>
              <strong>{name}</strong>
              <span>{readerAddress}</span>
            </div>
          ) : (
            <strong>{name}</strong>
          )}
          <button
            type="button"
            ref={closeButton}
            className="pbk-lead-quick-preview-trigger"
            aria-label="Close quick preview"
            onClick={close}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        {preview}
      </PopoverContent>
    </Popover>
  );
}
