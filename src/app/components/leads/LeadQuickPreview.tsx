import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Eye, X } from 'lucide-react';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '../ui/popover';

export function LeadQuickPreview({
  children,
  preview,
  name,
  mobile = false,
}: {
  children: ReactNode;
  preview: ReactNode;
  name: string;
  mobile?: boolean;
}) {
  const [mode, setMode] = useState<'hover' | 'explicit' | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const restoreFocus = useRef(false);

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
          {children}
          <PopoverTrigger asChild>
            <button
              type="button"
              className="pbk-lead-quick-preview-trigger"
              aria-label={`Quick preview for ${name}`}
              onClick={(event) => {
                event.preventDefault();
                clearTimeout(timer.current);
                if (mode === 'explicit') close();
                else {
                  restoreFocus.current = true;
                  setMode('explicit');
                }
              }}
            >
              <Eye size={17} aria-hidden="true" />
            </button>
          </PopoverTrigger>
        </div>
      </PopoverAnchor>
      <PopoverContent
        className="pbk-lead-quick-preview-panel"
        aria-label={`Quick preview for ${name}`}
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
          <strong>{name}</strong>
          <button
            type="button"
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
