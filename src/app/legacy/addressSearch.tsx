import type { InputHTMLAttributes } from 'react';
// @ts-expect-error -- Existing React entrypoints have no installed react-dom declarations.
import { flushSync } from 'react-dom';
// @ts-expect-error -- Keep the legacy adapter isolated from dependency/configuration changes.
import { createRoot } from 'react-dom/client';
import { AddressSearchField, formatAddress } from '../components/AddressSearchField';

type Address = Parameters<typeof formatAddress>[0];
const modalSelector = '.pbk-form-modal[data-pbk-address-search="true"]';
const mounted = new WeakSet<HTMLElement>();

function enhanceModal(modal: HTMLElement) {
  if (!modal.matches(modalSelector) || !modal.isConnected || mounted.has(modal)) return;
  const original = modal.querySelector<HTMLInputElement>('input[data-field-name="address"]');
  if (!original || original.type !== 'text') return;
  const hadFocus = document.activeElement === original;
  const selection = [
    original.selectionStart,
    original.selectionEnd,
    original.selectionDirection,
  ] as const;

  const label = original.closest('.pbk-form-field')?.querySelector('label');
  const id = original.id || label?.htmlFor || `pbk-legacy-address-${crypto.randomUUID()}`;
  const host = document.createElement('div');
  host.style.minWidth = '0';
  host.style.width = '100%';
  const submit = modal.querySelector<HTMLButtonElement>('button[type="submit"]');
  const city = modal.querySelector<HTMLInputElement>('[data-field-name="city"]');
  const state = modal.querySelector<HTMLInputElement>('[data-field-name="state"]');
  const zip = modal.querySelector<HTMLInputElement>('[data-field-name="zip"]');
  const split = Boolean(city && state && zip);
  const props: InputHTMLAttributes<HTMLInputElement> = {
    id,
    type: original.type,
    name: original.name || undefined,
    placeholder: original.placeholder,
    required: original.required,
    readOnly: original.readOnly,
    className: original.className || undefined,
    inputMode: original.inputMode as InputHTMLAttributes<HTMLInputElement>['inputMode'],
    min: original.min || undefined,
    max: original.max || undefined,
    step: original.step || undefined,
  };
  let value = original.value;
  let pending = Boolean(submit?.disabled);
  let generation = 0;
  let closed = false;
  const root = createRoot(host);
  mounted.add(modal);
  original.replaceWith(host);
  if (label) label.htmlFor = id;

  const input = () => host.querySelector<HTMLInputElement>('input[data-field-name="address"]');
  const canUpdate = (version: number) =>
    !closed &&
    modal.isConnected &&
    version === generation &&
    !pending &&
    !submit?.disabled &&
    !original.disabled &&
    !original.readOnly;
  const notify = (fields: (HTMLInputElement | null)[]) => {
    // All DOM values are committed before delegated validation reads the form.
    for (const field of fields) {
      field?.dispatchEvent(new Event('input', { bubbles: true }));
      field?.dispatchEvent(new Event('change', { bubbles: true }));
    }
  };
  const render = () => {
    const version = generation;
    flushSync(() =>
      root.render(
        <AddressSearchField
          {...props}
          key={version}
          data-field-name="address"
          value={value}
          disabled={original.disabled || pending}
          onChange={(next: string) => {
            if (!canUpdate(version)) return;
            value = next;
            render();
            notify([input()]);
          }}
          onSelect={(address: Address) => {
            if (!canUpdate(version)) return;
            value = split ? address.street : formatAddress(address);
            if (split) {
              city!.value = address.city;
              state!.value = address.state;
              zip!.value = address.zip;
            }
            render();
            notify(split ? [input(), city, state, zip] : [input()]);
          }}
        />
      )
    );
    // Preserve native/custom constraints without replacing the picker's combobox ARIA.
    const replacement = input();
    for (const attribute of Array.from(original.attributes)) {
      if (['value', 'disabled', 'id'].includes(attribute.name) || !replacement) continue;
      if (!replacement.hasAttribute(attribute.name))
        replacement.setAttribute(attribute.name, attribute.value);
    }
  };
  const onPending = (event: Event) => {
    value = input()?.value ?? value;
    pending = Boolean((event as CustomEvent<boolean>).detail);
    // Remounting cancels the shared picker's work; the generation rejects late callbacks after retry.
    generation++;
    render();
  };
  const close = () => {
    if (closed) return;
    closed = true;
    generation++;
    modal.removeEventListener('pbk:form-close', close);
    modal.removeEventListener('pbk:form-pending', onPending);
    flushSync(() => root.unmount());
  };
  modal.addEventListener('pbk:form-close', close);
  modal.addEventListener('pbk:form-pending', onPending);
  render();
  if (hadFocus && !pending) {
    const replacement = input();
    replacement?.focus({ preventScroll: true });
    replacement?.setSelectionRange(selection[0], selection[1], selection[2] || undefined);
  }
}

document.addEventListener('pbk:form-open', (event) => {
  if (event.target instanceof HTMLElement) enhanceModal(event.target);
});
// Module loading may finish after a form was opened. Detached/closed forms are never enhanced.
document.querySelectorAll<HTMLElement>(modalSelector).forEach(enhanceModal);
