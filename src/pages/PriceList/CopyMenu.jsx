import { useEffect, useLayoutEffect, useRef } from 'react';
import { FaCopy, FaChevronDown } from 'react-icons/fa6';
import { priceCopyText, priceRowCopyText } from '../../utils/priceListCopy.js';
import styles from './PriceList.module.css';

const VIEWPORT_MARGIN = 8;
const TRIGGER_GAP = 6;

// Place the menu under the trigger (right-aligned) and flip it above when there is no room below.
// Returns false when the trigger has left the viewport.
function placeMenu(menu, trigger) {
  if (!menu || !trigger) return true;
  const anchor = trigger.getBoundingClientRect();
  if (anchor.bottom < 0 || anchor.top > window.innerHeight) return false;
  const width = menu.offsetWidth;
  const height = menu.offsetHeight;
  let top = anchor.bottom + TRIGGER_GAP;
  let placement = 'bottom';
  if (top + height > window.innerHeight - VIEWPORT_MARGIN && anchor.top - TRIGGER_GAP - height >= VIEWPORT_MARGIN) {
    top = anchor.top - TRIGGER_GAP - height;
    placement = 'top';
  }
  const left = Math.min(anchor.right - width, window.innerWidth - width - VIEWPORT_MARGIN);
  menu.style.top = `${Math.round(top)}px`;
  menu.style.left = `${Math.round(Math.max(VIEWPORT_MARGIN, left))}px`;
  menu.dataset.placement = placement;
  menu.dataset.placed = 'true';
  return true;
}

function buildEntries(item, rate) {
  return [
    { key: 'price', label: 'Giá gồm VAT', value: priceCopyText(item), hint: priceCopyText(item), message: `Đã chép giá gồm VAT · ${item.model}` },
    { key: 'price-net', label: `Giá chưa VAT (${rate}%)`, value: priceCopyText(item, { net: true, rate }), hint: priceCopyText(item, { net: true, rate }), message: `Đã chép giá chưa VAT ${rate}% · ${item.model}` },
    { key: 'separator' },
    { key: 'row', label: 'Dòng gồm VAT', value: priceRowCopyText(item), hint: 'model – tên – giá', message: `Đã chép dòng gồm VAT · ${item.model}` },
    { key: 'row-net', label: `Dòng chưa VAT (${rate}%)`, value: priceRowCopyText(item, { net: true, rate }), hint: 'model – tên – giá', message: `Đã chép dòng chưa VAT ${rate}% · ${item.model}` },
  ];
}

/**
 * "Chép ▾" button with a menu of the four copy variants.
 * The menu is position: fixed so the table's overflow container never clips it.
 */
export default function CopyMenu({ item, rate, open, onOpen, onClose, onCopy }) {
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const entries = buildEntries(item, rate);
  const menuId = `price-copy-menu-${item.id}`;

  const enabledItems = () => [...(menuRef.current?.querySelectorAll('[role="menuitem"]:not(:disabled)') ?? [])];

  useLayoutEffect(() => {
    if (!open) return;
    placeMenu(menuRef.current, triggerRef.current);
    enabledItems()[0]?.focus({ preventScroll: true });
  }, [open]);

  // Scrolling or resizing keeps the menu attached to its button; it closes only once the button is off screen.
  useEffect(() => {
    if (!open) return undefined;
    const handlePointerDown = (event) => {
      if (menuRef.current?.contains(event.target) || triggerRef.current?.contains(event.target)) return;
      onClose();
    };
    const handleReflow = () => {
      if (!placeMenu(menuRef.current, triggerRef.current)) onClose();
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('scroll', handleReflow, true);
    window.addEventListener('resize', handleReflow);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('scroll', handleReflow, true);
      window.removeEventListener('resize', handleReflow);
    };
  }, [open, onClose]);

  const closeAndFocusTrigger = () => {
    onClose();
    triggerRef.current?.focus({ preventScroll: true });
  };

  const handleMenuKeyDown = (event) => {
    const items = enabledItems();
    const index = items.indexOf(document.activeElement);
    let next = null;
    if (event.key === 'ArrowDown') next = items[(index + 1) % items.length];
    else if (event.key === 'ArrowUp') next = items[(index - 1 + items.length) % items.length];
    else if (event.key === 'Home') next = items[0];
    else if (event.key === 'End') next = items.at(-1);
    else if (event.key === 'Escape' || event.key === 'Tab') {
      if (event.key === 'Escape') event.preventDefault();
      closeAndFocusTrigger();
      return;
    } else return;
    event.preventDefault();
    next?.focus();
  };

  const handleTriggerKeyDown = (event) => {
    if (event.key === 'ArrowDown' && !open) {
      event.preventDefault();
      onOpen();
    }
  };

  const select = (entry) => {
    closeAndFocusTrigger();
    onCopy(entry.value, entry.message);
  };

  return (
    <div className={styles.copyMenu}>
      <button
        ref={triggerRef}
        type="button"
        className={styles.iconButton}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`Chép giá ${item.model}`}
        onClick={() => (open ? onClose() : onOpen())}
        onKeyDown={handleTriggerKeyDown}
      >
        <FaCopy aria-hidden="true" /> Chép <FaChevronDown aria-hidden="true" className={styles.chevron} />
      </button>
      {open && (
        <div ref={menuRef} id={menuId} role="menu" aria-label={`Chép ${item.model}`} className={styles.menu} onKeyDown={handleMenuKeyDown}>
          {entries.map((entry) => (entry.key === 'separator'
            ? <div key={entry.key} role="separator" className={styles.menuSeparator} />
            : (
              <button
                key={entry.key}
                type="button"
                role="menuitem"
                className={styles.menuItem}
                disabled={entry.value == null}
                onClick={() => select(entry)}
              >
                <span>{entry.label}</span>
                <span className={styles.menuHint}>{entry.value == null ? '—' : entry.hint}</span>
              </button>
            )))}
        </div>
      )}
    </div>
  );
}
