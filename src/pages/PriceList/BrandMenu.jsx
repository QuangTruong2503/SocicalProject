import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { FaChevronDown, FaMagnifyingGlass } from 'react-icons/fa6';
import { formatNumber } from '../../utils/formatters.js';
import { filterBrands } from '../../utils/priceListBrands.js';
import { placeMenu } from './menuPlacement.js';
import styles from './PriceList.module.css';

/**
 * "Hãng khác ▾" chip: the brands that are not chips, in a popover with a search box.
 * When the selected brand is one of them, the chip shows that brand (pressed).
 * The popover is position: fixed so the chip row's horizontal scroll on mobile never clips it.
 */
export default function BrandMenu({ brands, selected, onSelect }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const triggerRef = useRef(null);
  const panelRef = useRef(null);
  const inputRef = useRef(null);
  const panelId = useId();
  const current = brands.find((item) => item.brand === selected);
  const matches = filterBrands(brands, query);

  const close = (focusTrigger = true) => {
    setOpen(false);
    setQuery('');
    if (focusTrigger) triggerRef.current?.focus({ preventScroll: true });
  };

  useLayoutEffect(() => {
    if (!open) return;
    placeMenu(panelRef.current, triggerRef.current, 'start');
    inputRef.current?.focus({ preventScroll: true });
  }, [open]);

  // Filtering changes the panel height: keep it attached (and flipped above if needed).
  useLayoutEffect(() => {
    if (open) placeMenu(panelRef.current, triggerRef.current, 'start');
  }, [open, matches.length]);

  useEffect(() => {
    if (!open) return undefined;
    const handlePointerDown = (event) => {
      if (panelRef.current?.contains(event.target) || triggerRef.current?.contains(event.target)) return;
      setOpen(false);
      setQuery('');
    };
    const handleReflow = (event) => {
      if (event.type === 'scroll' && panelRef.current?.contains(event.target)) return;
      if (!placeMenu(panelRef.current, triggerRef.current, 'start')) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('scroll', handleReflow, true);
    window.addEventListener('resize', handleReflow);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('scroll', handleReflow, true);
      window.removeEventListener('resize', handleReflow);
    };
  }, [open]);

  if (!brands.length) return null;

  const options = () => [...(panelRef.current?.querySelectorAll('[data-brand-option]') ?? [])];

  const choose = (value) => {
    close();
    onSelect(value);
  };

  const handlePanelKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === 'Tab') {
      close(false);
      return;
    }
    const items = options();
    if (!items.length) return;
    const index = items.indexOf(document.activeElement);
    let next = null;
    if (event.key === 'ArrowDown') next = items[(index + 1) % items.length];
    else if (event.key === 'ArrowUp') next = index <= 0 ? inputRef.current : items[index - 1];
    else if (event.key === 'Home' && index >= 0) next = items[0];
    else if (event.key === 'End' && index >= 0) next = items.at(-1);
    else return;
    event.preventDefault();
    next?.focus();
  };

  const handleInputKeyDown = (event) => {
    if (event.key === 'Enter' && matches.length) {
      event.preventDefault();
      choose(matches[0].brand);
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={styles.chip}
        aria-pressed={Boolean(current)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => (open ? close() : setOpen(true))}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && !open) {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        {current
          ? <>{current.brand}<span>{formatNumber(current.item_count)}</span></>
          : <>Hãng khác<span>{formatNumber(brands.length)} hãng</span></>}
        <FaChevronDown aria-hidden="true" className={styles.chevron} />
      </button>
      {open && (
        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-label="Chọn hãng khác"
          className={`${styles.menu} ${styles.brandPanel}`}
          onKeyDown={handlePanelKeyDown}
        >
          <label className={styles.brandSearch}>
            <FaMagnifyingGlass aria-hidden="true" />
            <span className={styles.srOnly}>Tìm hãng</span>
            <input
              ref={inputRef}
              type="text"
              inputMode="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={handleInputKeyDown}
              placeholder={`Tìm trong ${formatNumber(brands.length)} hãng…`}
              autoComplete="off"
            />
          </label>
          <div className={styles.brandList} role="group" aria-label="Hãng khác">
            {matches.length ? matches.map((item) => (
              <button
                key={item.brand}
                type="button"
                data-brand-option
                className={styles.menuItem}
                aria-pressed={item.brand === selected}
                onClick={() => choose(item.brand)}
              >
                <span>{item.brand}</span>
                <span className={styles.menuHint}>{formatNumber(item.item_count)}</span>
              </button>
            )) : <p className={styles.brandEmpty}>Không có hãng nào khớp.</p>}
          </div>
        </div>
      )}
    </>
  );
}
