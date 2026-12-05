import { useEffect, useId, useRef, useState, type InputHTMLAttributes } from 'react';
import { Loader2 } from 'lucide-react';
import * as Popover from '@radix-ui/react-popover';
import { fetchAddressSuggestions, type AttomPreviewAddress } from '../utils/runtimeBridge';
import '../../styles/property-intelligence.css';

export function formatAddress(address: AttomPreviewAddress) {
  return `${address.street}, ${address.city}, ${address.state} ${address.zip}`;
}

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onSelect'> & {
  value: string;
  onChange: (value: string) => void;
  onSelect?: (address: AttomPreviewAddress) => void;
};

export function AddressSearchField({
  value,
  onChange,
  onSelect,
  disabled = false,
  readOnly = false,
  onFocus,
  onBlur,
  onKeyDown,
  onCompositionStart,
  onCompositionEnd,
  ...inputProps
}: Props) {
  const generatedId = useId();
  const listId = `${generatedId}-addresses`;
  const statusId = `${generatedId}-status`;
  const input = useRef<HTMLInputElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const latest = useRef({ value, onChange, onSelect });
  latest.current = { value, onChange, onSelect };
  const mounted = useRef(true);
  const focusedNow = useRef(false);
  const typed = useRef(false);
  const session = useRef('');
  const queryRequest = useRef<AbortController | null>(null);
  const detailRequest = useRef<AbortController | null>(null);
  const detailRevision = useRef(0);
  const detailValue = useRef('');
  const [focused, setFocused] = useState(false);
  const [composing, setComposing] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [suggestions, setSuggestions] = useState<{ id: string; label: string }[]>([]);
  const [searching, setSearching] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [notice, setNotice] = useState('');

  const blocked = () =>
    !input.current || input.current.matches(':disabled') || input.current.readOnly;

  function cancelSelection() {
    detailRevision.current++;
    detailRequest.current?.abort();
    detailRequest.current = null;
    setSelecting(false);
  }

  function dismiss() {
    focusedNow.current = false;
    typed.current = false;
    session.current = '';
    queryRequest.current?.abort();
    setFocused(false);
    setOpen(false);
    setSuggestions([]);
    setActive(-1);
    setSearching(false);
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      queryRequest.current?.abort();
      detailRequest.current?.abort();
      session.current = '';
    };
  }, []);

  useEffect(() => {
    if (disabled || readOnly || (detailRequest.current && detailValue.current !== value)) {
      cancelSelection();
      dismiss();
    }
  }, [disabled, readOnly, value]);

  useEffect(() => {
    let current = true;
    const controller = new AbortController();
    queryRequest.current = controller;
    setSuggestions([]);
    setActive(-1);
    setOpen(false);
    setSearching(false);
    const query = value.trim();
    if (
      !focused ||
      !typed.current ||
      disabled ||
      readOnly ||
      composing ||
      query.length < 4 ||
      query.length > 200
    ) {
      return () => {
        current = false;
        controller.abort();
      };
    }
    const timer = setTimeout(() => {
      if (
        !current ||
        controller.signal.aborted ||
        !typed.current ||
        blocked() ||
        !focusedNow.current
      ) return;
      if (!session.current) session.current = crypto.randomUUID();
      setSearching(true);
      void fetchAddressSuggestions({ query, sessionToken: session.current }, controller.signal)
        .then((result) => {
          if (
            !current ||
            controller.signal.aborted ||
            !focusedNow.current ||
            blocked() ||
            latest.current.value !== value
          )
            return;
          const rows =
            result.status === 'matched' && Array.isArray(result.suggestions)
              ? result.suggestions
                  .filter((row) => typeof row.id === 'string' && typeof row.label === 'string')
                  .slice(0, 5)
              : [];
          setSuggestions(rows);
          setOpen(rows.length > 0);
          setNotice(
            rows.length
              ? ''
              : result.status === 'matched'
                ? 'No addresses found.'
                : 'Address search is unavailable.'
          );
        })
        .catch(() => {
          if (current && !controller.signal.aborted && focusedNow.current) {
            setOpen(false);
            setNotice('Address search is temporarily unavailable.');
          }
        })
        .finally(() => {
          if (current && !controller.signal.aborted) setSearching(false);
        });
    }, 350);
    return () => {
      current = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [value, focused, disabled, readOnly, composing]);

  async function select(id: string) {
    if (blocked() || !session.current) return;
    cancelSelection();
    const version = detailRevision.current;
    const controller = new AbortController();
    detailRequest.current = controller;
    const expected = latest.current.value;
    detailValue.current = expected;
    const token = session.current;
    session.current = '';
    typed.current = false;
    setOpen(false);
    setFocused(false);
    setSearching(false);
    setSelecting(true);
    setNotice('');
    input.current?.focus({ preventScroll: true });
    try {
      const result = await fetchAddressSuggestions(
        { placeId: id, sessionToken: token },
        controller.signal
      );
      if (
        !mounted.current ||
        controller.signal.aborted ||
        version !== detailRevision.current ||
        blocked() ||
        latest.current.value !== expected
      )
        return;
      const address = result.address;
      if (
        result.status !== 'matched' ||
        !address ||
        ![address.street, address.city, address.state, address.zip].every(
          (part) => typeof part === 'string' && part.trim()
        ) ||
        !/^[A-Z]{2}$/.test(address.state) ||
        !/^\d{5}(?:-\d{4})?$/.test(address.zip)
      ) {
        setNotice('A complete street address was not returned.');
        return;
      }
      detailRequest.current = null;
      if (latest.current.onSelect) latest.current.onSelect(address);
      else latest.current.onChange(formatAddress(address));
      setSuggestions([]);
      setActive(-1);
    } catch {
      if (mounted.current && !controller.signal.aborted && version === detailRevision.current) {
        setNotice('Address search is temporarily unavailable.');
      }
    } finally {
      if (mounted.current && version === detailRevision.current) {
        detailRequest.current = null;
        setSelecting(false);
      }
    }
  }

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) dismiss();
      }}
    >
      <div className="pbk-address-picker pbk-address-search">
        <Popover.Anchor asChild>
          <div className="pbk-address-search-input">
            <input
              {...inputProps}
              ref={input}
              id={inputProps.id || generatedId}
              type="text"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={open}
              aria-controls={open ? listId : undefined}
              aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
              aria-describedby={
                [inputProps['aria-describedby'], notice ? statusId : '']
                  .filter(Boolean)
                  .join(' ') || undefined
              }
              aria-busy={searching || selecting}
              autoComplete="off"
              value={value}
              disabled={disabled}
              readOnly={readOnly}
              onFocus={(event) => {
                focusedNow.current = true;
                setFocused(true);
                onFocus?.(event);
              }}
              onBlur={(event) => {
                onBlur?.(event);
                if (
                  event.relatedTarget instanceof Node &&
                  popup.current?.contains(event.relatedTarget)
                )
                  return;
                cancelSelection();
                dismiss();
              }}
              onChange={(event) => {
                cancelSelection();
                queryRequest.current?.abort();
                typed.current = true;
                focusedNow.current = true;
                setFocused(true);
                setOpen(false);
                setSuggestions([]);
                setNotice('');
                latest.current.onChange(event.target.value);
              }}
              onCompositionStart={(event) => {
                setComposing(true);
                onCompositionStart?.(event);
              }}
              onCompositionEnd={(event) => {
                setComposing(false);
                onCompositionEnd?.(event);
              }}
              onKeyDown={(event) => {
                onKeyDown?.(event);
                if (event.defaultPrevented || event.nativeEvent.isComposing) return;
                if (event.key === 'Escape' && (open || selecting || searching)) {
                  event.preventDefault();
                  event.stopPropagation();
                  cancelSelection();
                  dismiss();
                  return;
                }
                if (event.key === 'Enter') {
                  event.preventDefault();
                  event.stopPropagation();
                  if (open && active >= 0) void select(suggestions[active].id);
                  return;
                }
                if (!open) return;
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  event.preventDefault();
                  setActive((index) =>
                    event.key === 'ArrowDown'
                      ? Math.min(index + 1, suggestions.length - 1)
                      : Math.max(0, index - 1)
                  );
                }
              }}
            />
            {(searching || selecting) && (
              <Loader2
                className="pbk-address-search-spinner animate-spin"
                size={16}
                aria-hidden="true"
              />
            )}
          </div>
        </Popover.Anchor>
        <Popover.Portal>
          <Popover.Content
            ref={popup}
            className="pbk-address-suggestions"
            role="presentation"
            align="start"
            sideOffset={4}
            collisionPadding={{ top: 12, right: 12, bottom: 88, left: 12 }}
            onOpenAutoFocus={(event) => event.preventDefault()}
            onCloseAutoFocus={(event) => event.preventDefault()}
            onEscapeKeyDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
              cancelSelection();
              dismiss();
            }}
            onInteractOutside={(event) => {
              if (event.target === input.current) event.preventDefault();
            }}
          >
            <ul id={listId} role="listbox" aria-label="Suggested addresses">
              {suggestions.map((row, index) => (
                <li
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={index === active}
                  key={row.id}
                >
                  <button
                    type="button"
                    tabIndex={-1}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => void select(row.id)}
                  >
                    {row.label}
                  </button>
                </li>
              ))}
            </ul>
            <div className="pbk-places-attribution" translate="no">
              Google Maps
            </div>
          </Popover.Content>
        </Popover.Portal>
        {notice && (
          <p id={statusId} role="status" aria-live="polite" className="pbk-address-notice">
            {notice}
          </p>
        )}
      </div>
    </Popover.Root>
  );
}
