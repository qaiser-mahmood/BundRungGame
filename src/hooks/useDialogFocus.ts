import { useEffect, useRef, type RefObject } from 'react';

/** Focus is trapped only in the uppermost modal and returned to its opener on close. */
export function useDialogFocus(ref: RefObject<HTMLElement | null>, enabled = true, onClose?: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const dialog = ref.current;
    if (!enabled || !dialog) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const controls = () => [...Array.from(dialog.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])')), ...Array.from(document.querySelectorAll<HTMLElement>('[data-table-notices] button:not(:disabled), [data-table-utilities] button:not(:disabled)'))].filter(el => el.getClientRects().length > 0);
    const frame = requestAnimationFrame(() => (controls()[0] || dialog).focus());
    const handleKey = (event: KeyboardEvent) => {
      const modals = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      if (modals[modals.length - 1] !== dialog) return;
      if (event.key === 'Escape' && close.current) { event.preventDefault(); close.current(); }
      if (event.key !== 'Tab') return;
      const items = controls();
      event.preventDefault();
      if (!items.length) { dialog.focus(); return; }
      const index = items.indexOf(document.activeElement as HTMLElement);
      const next = index < 0 ? (event.shiftKey ? items.length - 1 : 0) : (index + (event.shiftKey ? -1 : 1) + items.length) % items.length;
      items[next].focus();
    };
    document.addEventListener('keydown', handleKey);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', handleKey);
      if ((dialog.contains(document.activeElement) || document.activeElement === document.body) && previous?.isConnected) previous.focus();
    };
  }, [ref, enabled]);
}
