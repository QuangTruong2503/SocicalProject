import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FaClockRotateLeft, FaSpinner, FaXmark } from 'react-icons/fa6';
import { useDebouncedValue } from '../../hooks/useDebouncedValue.js';
import { searchCustomers } from '../../services/quotationService.js';
import styles from '../../pages/Quotation/Quotation.module.css';

const SEARCH_DEBOUNCE_MS = 250;
const EMPTY_RESPONSE = { key: null, items: [], error: '' };

function placePopover(anchorEl, popoverEl) {
  const rect = anchorEl.getBoundingClientRect();
  const vw = window.innerWidth || 1024;
  const vh = window.innerHeight || 768;
  const width = Math.min(Math.max(rect.width, 280), vw - 16);
  const left = Math.max(8, Math.min(rect.left, vw - width - 8));
  const spaceBelow = vh - rect.bottom;
  const spaceAbove = rect.top;
  const placeAbove = spaceBelow < 220 && spaceAbove > spaceBelow;
  popoverEl.style.left = `${left}px`;
  popoverEl.style.width = `${width}px`;
  popoverEl.style.maxHeight = `${Math.min(320, Math.max(140, (placeAbove ? spaceAbove : spaceBelow) - 12))}px`;
  if (placeAbove) {
    popoverEl.style.top = '';
    popoverEl.style.bottom = `${vh - rect.top + 4}px`;
  } else {
    popoverEl.style.bottom = '';
    popoverEl.style.top = `${rect.bottom + 4}px`;
  }
  return rect;
}

/**
 * Customer name input with suggestions from saved customers (ARIA combobox).
 * Focusing the empty field lists the most recent customers; typing searches.
 * Typing calls onChange(name); picking a suggestion calls onSelect(customer).
 * The list is rendered in a portal so cards and sticky headers never clip it.
 */
export default function CustomerCombobox({ value, onChange, onSelect, disabled, invalid, describedBy, placeholder }) {
  const listId = useId();
  const anchorRef = useRef(null);
  const inputRef = useRef(null);
  const popoverRef = useRef(null);
  const requestSeqRef = useRef(0);
  const [typed, setTyped] = useState(false);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [response, setResponse] = useState(EMPTY_RESPONSE);

  const text = String(value || '').trim();
  const debounced = useDebouncedValue(text, SEARCH_DEBOUNCE_MS);
  // '' = recent customers (empty field); a string = search typed by the user; null = nothing to ask.
  // While the first keystrokes are debounced the recent list stays up instead of flickering.
  let term = null;
  if (!text) term = '';
  else if (typed) term = debounced;
  const active = open && !disabled && term !== null;
  const loading = active && response.key !== term;
  const items = response.key === term ? response.items : (loading ? response.items : []);
  const recent = term === '';
  const showPopover = active && (loading
    || items.length > 0
    || Boolean(response.key === term && response.error)
    || (!recent && response.key === term));

  useEffect(() => {
    if (!active) return undefined;
    let cancelled = false;
    const seq = ++requestSeqRef.current;
    searchCustomers(term)
      .then((found) => {
        if (cancelled || seq !== requestSeqRef.current) return;
        setResponse({ key: term, items: Array.isArray(found) ? found : [], error: '' });
        setActiveIndex(-1);
      })
      .catch((error) => {
        if (cancelled || seq !== requestSeqRef.current) return;
        setResponse({ key: term, items: [], error: error?.message || 'Không thể tìm khách hàng.' });
      });
    return () => { cancelled = true; };
  }, [active, term]);

  useLayoutEffect(() => {
    if (!showPopover) return undefined;
    if (anchorRef.current && popoverRef.current) placePopover(anchorRef.current, popoverRef.current);
    let frame = 0;
    const update = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        if (!anchorRef.current || !popoverRef.current) return;
        const rect = placePopover(anchorRef.current, popoverRef.current);
        const vh = window.innerHeight || 768;
        if (rect.bottom < 0 || rect.top > vh) setOpen(false);
      });
    };
    window.addEventListener('scroll', update, { capture: true, passive: true });
    window.addEventListener('resize', update);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', update, { capture: true });
      window.removeEventListener('resize', update);
    };
  }, [showPopover, items.length, loading]);

  useEffect(() => {
    if (!showPopover || activeIndex < 0) return;
    document.getElementById(`${listId}-${activeIndex}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex, listId, showPopover]);

  function pick(customer) {
    requestSeqRef.current += 1;
    onSelect(customer);
    setOpen(false);
    setTyped(false);
    setActiveIndex(-1);
    setResponse(EMPTY_RESPONSE);
  }

  function clear() {
    onChange('');
    setTyped(false);
    setActiveIndex(-1);
    setOpen(true);
    inputRef.current?.focus();
  }

  function handleKeyDown(event) {
    if (event.key === 'Escape') {
      if (showPopover) {
        event.stopPropagation();
        setOpen(false);
      }
      return;
    }
    if (event.key === 'Tab') {
      setOpen(false);
      return;
    }
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !open) {
      event.preventDefault();
      setOpen(true);
      return;
    }
    if (!showPopover || !items.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActiveIndex((index) => (index < 0 && step < 0 ? items.length - 1 : (index + step + items.length) % items.length));
    } else if (event.key === 'Enter' && activeIndex >= 0 && items[activeIndex]) {
      event.preventDefault();
      pick(items[activeIndex]);
    }
  }

  const status = loading && !items.length
    ? 'Đang tìm…'
    : response.key === term && response.error
      ? response.error
      : !items.length && !recent
        ? 'Chưa có khách đã lưu khớp — khách mới sẽ được lưu khi lưu báo giá.'
        : '';

  return (
    <div className={styles.combo} ref={anchorRef}>
      <input
        ref={inputRef}
        role="combobox"
        aria-expanded={showPopover}
        aria-controls={showPopover ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={showPopover && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        autoComplete="off"
        placeholder={placeholder}
        value={value || ''}
        disabled={disabled}
        className={value && !disabled ? styles.comboInputWithClear : undefined}
        onChange={(event) => {
          setTyped(true);
          setOpen(true);
          setActiveIndex(-1);
          onChange(event.target.value);
        }}
        onKeyDown={handleKeyDown}
        onBlur={(event) => {
          if (popoverRef.current?.contains(event.relatedTarget)) return;
          setOpen(false);
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
      />
      {loading && <span className={styles.comboSpinner} aria-hidden="true"><FaSpinner className={styles.spin}/></span>}
      {value && !disabled && (
        <button
          type="button"
          className={styles.comboClear}
          aria-label="Xóa tên khách hàng"
          title="Xóa tên khách hàng"
          onMouseDown={(event) => event.preventDefault()}
          onClick={clear}
        >
          <FaXmark aria-hidden="true"/>
        </button>
      )}
      {showPopover && createPortal(
        <div ref={popoverRef} className={styles.comboPopover}>
          {recent && <div className={styles.comboHeader}><FaClockRotateLeft aria-hidden="true"/> Khách hàng gần đây</div>}
          {status && <div className={styles.comboState} role={response.error ? 'alert' : 'status'}>{status}</div>}
          {items.length > 0 && (
            <ul
              id={listId}
              role="listbox"
              className={`${styles.comboList} ${loading ? styles.comboListBusy : ''}`}
              aria-label={recent ? 'Khách hàng gần đây' : 'Khách hàng đã lưu'}
              aria-busy={loading}
            >
              {items.map((customer, index) => (
                <li
                  key={customer.id}
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={index === activeIndex}
                  className={index === activeIndex ? styles.comboActive : undefined}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => pick(customer)}
                >
                  <strong>{customer.name}</strong>
                  <small>{[customer.tax_code && `MST ${customer.tax_code}`, customer.phone, customer.contact_name].filter(Boolean).join(' · ') || 'Khách hàng đã lưu'}</small>
                </li>
              ))}
            </ul>
          )}
        </div>,
        document.body,
      )}
    </div>
  );
}
