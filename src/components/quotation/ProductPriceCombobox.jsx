import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FaPlus, FaRotateRight, FaSpinner, FaTag } from 'react-icons/fa6';
import { useDebouncedValue } from '../../hooks/useDebouncedValue.js';
import { suggestPriceList } from '../../services/priceListService.js';
import { formatCurrency } from '../../utils/numberFormat.js';
import {
  extractFirstLineQuery,
  highlightMatchSegments,
  rankPriceSuggestions,
} from '../../utils/priceListSuggestions.js';
import styles from './ProductPriceCombobox.module.css';

const MIN_QUERY_LENGTH = 2;
const SEARCH_DEBOUNCE_MS = 220;
const MAX_VISIBLE_SUGGESTIONS = 8;
const ADD_LABEL_MAX_CHARS = 40;

function shortenQuery(value) {
  return value.length > ADD_LABEL_MAX_CHARS ? `${value.slice(0, ADD_LABEL_MAX_CHARS - 1).trimEnd()}…` : value;
}

function formatShortDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || '');
  return match ? `${match[3]}/${match[2]}/${match[1]}` : '';
}

function HighlightedText({ text, query }) {
  const segments = useMemo(() => highlightMatchSegments(text, query), [text, query]);
  return segments.map((segment, index) => (
    segment.matched
      ? <mark key={index}>{segment.text}</mark>
      : <span key={index}>{segment.text}</span>
  ));
}

function formatRetailLabel(item) {
  if (item.price_retail != null) return `${formatCurrency(item.price_retail)} ₫`;
  return item.price_label || 'Liên hệ';
}

function applyPopoverPosition(anchorEl, popoverEl) {
  const rect = anchorEl.getBoundingClientRect();
  const vw = window.innerWidth || 1024;
  const vh = window.innerHeight || 768;

  const maxAllowedWidth = Math.max(240, vw - 16);
  const width = Math.min(Math.max(rect.width || 0, 460), maxAllowedWidth);
  const left = Math.max(8, Math.min(rect.left, Math.max(8, vw - width - 8)));
  const spaceBelow = vh - rect.bottom;
  const spaceAbove = rect.top;
  const placeAbove = spaceBelow < 240 && spaceAbove > spaceBelow;
  const maxHeight = Math.min(360, Math.max(160, (placeAbove ? spaceAbove : spaceBelow) - 12));

  popoverEl.style.left = `${left}px`;
  popoverEl.style.width = `${width}px`;
  popoverEl.style.maxHeight = `${maxHeight}px`;
  if (placeAbove) {
    popoverEl.style.top = '';
    popoverEl.style.bottom = `${vh - rect.top + 6}px`;
  } else {
    popoverEl.style.bottom = '';
    popoverEl.style.top = `${rect.bottom + 6}px`;
  }
  return rect;
}

/**
 * Product name input/textarea with live price-list autocomplete rendered via React Portal.
 * In `multiline` mode (KNM), suggestions are active only while editing line 1.
 * With `onRequestAddNew(query)`, the popover also offers to add the typed product to the price list
 * (the parent opens the quick-add dialog); without it the popover is unchanged.
 */
export default function ProductPriceCombobox({
  value = '',
  onChange,
  onSelect,
  onRequestAddNew,
  multiline = false,
  tone = 'minh-triet',
  preferredBrand = '',
  disabled = false,
  invalid = false,
  placeholder = '',
  ariaLabel,
  className = '',
}) {
  const listId = useId();
  const anchorRef = useRef(null);
  const inputRef = useRef(null);
  const popoverRef = useRef(null);
  const requestSeqRef = useRef(0);

  const [typed, setTyped] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [retryToken, setRetryToken] = useState(0);
  const [response, setResponse] = useState({
    key: '',
    query: '',
    items: [],
    hasMore: false,
    error: '',
  });

  const debouncedQuery = useDebouncedValue(searchQuery, SEARCH_DEBOUNCE_MS);
  const trimmedActive = searchQuery.trim();
  const hasEnoughChars = trimmedActive.length >= MIN_QUERY_LENGTH;
  const activeQuery = typed && !disabled && debouncedQuery.trim().length >= MIN_QUERY_LENGTH
    ? debouncedQuery.trim()
    : '';
  const requestKey = activeQuery ? `${activeQuery}\u0000${retryToken}` : '';

  // Derived loading/error keeps previous items visible while refining and avoids setState in effects.
  const loading = Boolean(requestKey) && response.key !== requestKey;
  const error = response.key === requestKey ? response.error : '';

  const rankedItems = useMemo(
    () => rankPriceSuggestions(response.items, response.query, {
      preferredBrand,
      maxItems: MAX_VISIBLE_SUGGESTIONS,
    }),
    [response.items, response.query, preferredBrand],
  );

  const hasOverflow = response.hasMore || response.items.length > MAX_VISIBLE_SUGGESTIONS;
  const showPopover = Boolean(
    open
    && !disabled
    && hasEnoughChars
    && (loading || error || rankedItems.length > 0 || response.key === requestKey),
  );

  useEffect(() => {
    if (!requestKey) return undefined;

    let active = true;
    const seq = ++requestSeqRef.current;

    suggestPriceList({ q: activeQuery }).then((result) => {
      if (!active || seq !== requestSeqRef.current) return;
      if (result.error) {
        setResponse((prev) => ({
          key: requestKey,
          query: activeQuery,
          items: prev.items,
          hasMore: false,
          error: result.error,
        }));
        setActiveIndex(-1);
        setOpen(true);
        return;
      }
      setResponse({
        key: requestKey,
        query: activeQuery,
        items: result.data.items,
        hasMore: result.data.hasMore,
        error: '',
      });
      setActiveIndex(-1);
      setOpen(true);
    });

    return () => { active = false; };
  }, [activeQuery, requestKey]);

  useLayoutEffect(() => {
    if (!showPopover) return undefined;
    if (anchorRef.current && popoverRef.current) {
      applyPopoverPosition(anchorRef.current, popoverRef.current);
    }

    let rafId = 0;
    const scheduleUpdate = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        const anchorEl = anchorRef.current;
        const popoverEl = popoverRef.current;
        if (!anchorEl || !popoverEl) return;
        const rect = applyPopoverPosition(anchorEl, popoverEl);
        const vh = window.innerHeight || 768;
        if (rect.height > 0 && (rect.bottom < 0 || rect.top > vh)) {
          setOpen(false);
        }
      });
    };

    window.addEventListener('scroll', scheduleUpdate, { capture: true, passive: true });
    window.addEventListener('resize', scheduleUpdate);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', scheduleUpdate, { capture: true });
      window.removeEventListener('resize', scheduleUpdate);
    };
  }, [showPopover, rankedItems.length, error, loading]);

  useEffect(() => {
    if (!showPopover) return undefined;
    const handlePointerDown = (event) => {
      if (anchorRef.current?.contains(event.target)) return;
      if (popoverRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [showPopover]);

  useEffect(() => {
    if (!showPopover || activeIndex < 0) return;
    const optionEl = document.getElementById(`${listId}-${activeIndex}`);
    optionEl?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex, listId, showPopover]);

  const syncMultilineCaret = (nextValue, selectionStart) => {
    const firstLine = extractFirstLineQuery(nextValue, selectionStart);
    if (firstLine === null) {
      setOpen(false);
      setActiveIndex(-1);
      setSearchQuery('');
      return null;
    }
    return firstLine;
  };

  const handleValueChange = (event) => {
    const nextValue = event.target.value;
    onChange(nextValue);

    const queryCandidate = multiline
      ? syncMultilineCaret(nextValue, event.target.selectionStart)
      : nextValue;

    if (queryCandidate === null) return;

    setTyped(true);
    setSearchQuery(queryCandidate);
    if (queryCandidate.trim().length < MIN_QUERY_LENGTH) {
      requestSeqRef.current += 1;
      setOpen(false);
      setActiveIndex(-1);
      setResponse({ key: '', query: '', items: [], hasMore: false, error: '' });
    } else {
      setOpen(true);
    }
  };

  const handleCaretCheck = (event) => {
    if (!multiline) return;
    const firstLine = extractFirstLineQuery(event.currentTarget.value, event.currentTarget.selectionStart);
    if (firstLine === null) {
      setOpen(false);
      setActiveIndex(-1);
    }
  };

  const pick = (item, priceTier = 'retail') => {
    requestSeqRef.current += 1;
    setOpen(false);
    setTyped(false);
    setActiveIndex(-1);
    setSearchQuery('');
    setResponse({ key: '', query: '', items: [], hasMore: false, error: '' });
    onSelect(item, priceTier);
  };

  const requestAddNew = () => {
    const query = trimmedActive;
    // Same reset as pick(): after the dialog the row holds the new item, not a stale search.
    requestSeqRef.current += 1;
    setOpen(false);
    setTyped(false);
    setActiveIndex(-1);
    setSearchQuery('');
    setResponse({ key: '', query: '', items: [], hasMore: false, error: '' });
    onRequestAddNew(query);
  };

  const handleKeyDown = (event) => {
    if (event.key === 'Tab') {
      setOpen(false);
      return;
    }

    if (!showPopover) return;

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      return;
    }

    if (rankedItems.length === 0) return;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((index) => (index < 0 ? 0 : (index + 1) % rankedItems.length));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((index) => (index <= 0 ? rankedItems.length - 1 : index - 1));
    } else if (event.key === 'Enter' && activeIndex >= 0 && rankedItems[activeIndex]) {
      event.preventDefault();
      pick(rankedItems[activeIndex], 'retail');
    } else if (multiline && event.key === 'Enter') {
      // Allow natural newline in KNM textarea and dismiss suggestions on line 2+.
      setOpen(false);
      setActiveIndex(-1);
    }
  };

  const handleFocus = (event) => {
    if (disabled) return;
    if (multiline) {
      const firstLine = extractFirstLineQuery(event.currentTarget.value, event.currentTarget.selectionStart);
      if (firstLine === null) return;
    }
    if (typed && hasEnoughChars && (rankedItems.length > 0 || error)) {
      setOpen(true);
    }
  };

  const handleBlur = (event) => {
    if (popoverRef.current?.contains(event.relatedTarget)) return;
    setOpen(false);
  };

  const fieldProps = {
    ref: inputRef,
    role: 'combobox',
    'aria-expanded': showPopover,
    'aria-controls': showPopover ? listId : undefined,
    'aria-autocomplete': 'list',
    'aria-activedescendant': showPopover && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined,
    'aria-invalid': invalid || undefined,
    'aria-label': ariaLabel,
    autoComplete: 'off',
    placeholder,
    value: value ?? '',
    disabled,
    className: `${styles.anchorInput}${className ? ` ${className}` : ''}`,
    onChange: handleValueChange,
    onKeyDown: handleKeyDown,
    onKeyUp: handleCaretCheck,
    onClick: handleCaretCheck,
    onFocus: handleFocus,
    onBlur: handleBlur,
  };

  const toneClass = tone === 'knm'
    ? styles.toneKnm
    : tone === 'minh-tam'
      ? styles.toneMinhTam
      : styles.toneMinhTriet;

  return (
    <div className={styles.anchor} ref={anchorRef}>
      {multiline ? <textarea {...fieldProps} /> : <input {...fieldProps} />}
      {loading && (
        <span
          className={`${styles.spinner} ${multiline ? styles.spinnerMultiline : ''}`}
          aria-hidden="true"
        >
          <FaSpinner className={styles.spin} />
        </span>
      )}

      {showPopover && typeof document !== 'undefined' && createPortal(
        <div
          ref={popoverRef}
          className={`${styles.popover} ${toneClass}`}
        >
          <div className={styles.popoverHeader}>
            <span className={styles.headerTitle}>
              <FaTag aria-hidden="true" /> Bảng giá
            </span>
            <span className={styles.headerMeta}>
              {loading && <FaSpinner className={styles.spin} aria-hidden="true" />}
              {loading && rankedItems.length === 0
                ? 'Đang tìm…'
                : rankedItems.length > 0
                  ? (hasOverflow ? `${rankedItems.length}+ gợi ý — gõ thêm để lọc` : `${rankedItems.length} gợi ý`)
                  : null}
            </span>
          </div>

          {error ? (
            <div className={styles.stateBox} role="alert">
              <span>{error}</span>
              <button
                type="button"
                className={styles.retryBtn}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  setOpen(true);
                  setRetryToken((token) => token + 1);
                }}
              >
                <FaRotateRight aria-hidden="true" /> Thử lại
              </button>
            </div>
          ) : rankedItems.length === 0 && loading ? (
            <div className={styles.stateBox}>Đang tìm sản phẩm trong bảng giá…</div>
          ) : rankedItems.length === 0 ? (
            <div className={styles.stateBox}>
              <span>Không có trong bảng giá — bạn vẫn có thể nhập tự do.</span>
              {onRequestAddNew && (
                <button
                  type="button"
                  className={styles.addNewBtn}
                  title={`Thêm "${trimmedActive}" vào bảng giá`}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={requestAddNew}
                >
                  <FaPlus aria-hidden="true" /> Thêm "{shortenQuery(trimmedActive)}" vào bảng giá
                </button>
              )}
            </div>
          ) : (
            <ul
              id={listId}
              role="listbox"
              aria-label="Đề xuất sản phẩm từ bảng giá"
              aria-busy={loading}
              className={`${styles.list} ${loading ? styles.listBusy : ''}`}
            >
              {rankedItems.map((item, index) => {
                const updatedDate = formatShortDate(item.price_date);
                const metaParts = [
                  item.unit ? `ĐVT: ${item.unit}` : '',
                  updatedDate ? `Cập nhật ${updatedDate}` : '',
                ].filter(Boolean);

                return (
                  <li
                    key={item.id}
                    id={`${listId}-${index}`}
                    role="option"
                    aria-selected={index === activeIndex}
                    className={`${styles.option} ${index === activeIndex ? styles.optionActive : ''}`}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => pick(item, 'retail')}
                  >
                    <div className={styles.optionMain}>
                      <div className={styles.optionBadges}>
                        <span className={styles.model}>
                          <HighlightedText text={item.model} query={response.query} />
                        </span>
                        {item.brand && <span className={styles.brandChip}>{item.brand}</span>}
                        {item.sku && (
                          <span className={styles.skuTag}>
                            <HighlightedText text={item.sku} query={response.query} />
                          </span>
                        )}
                      </div>
                      <div className={styles.name}>
                        <HighlightedText text={item.name} query={response.query} />
                      </div>
                      {metaParts.length > 0 && (
                        <div className={styles.meta}>{metaParts.join(' · ')}</div>
                      )}
                    </div>

                    <div className={styles.optionPriceCol}>
                      <span className={item.price_retail == null ? styles.contactPrice : styles.retailPrice}>
                        {formatRetailLabel(item)}
                      </span>
                      {item.vat_included === true && item.price_retail != null && (
                        <span className={styles.vatHint}>Đã gồm VAT</span>
                      )}
                      {item.price_wholesale != null && (
                        <button
                          type="button"
                          className={styles.wholesalePill}
                          title="Chọn đơn giá sỉ"
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={(event) => {
                            event.stopPropagation();
                            pick(item, 'wholesale');
                          }}
                        >
                          Sỉ: {formatCurrency(item.price_wholesale)} ₫
                          {item.wholesale_min_qty ? ` (≥${item.wholesale_min_qty})` : ''}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {rankedItems.length > 0 && !error && (
            <div className={`${styles.popoverFooter}${onRequestAddNew ? '' : ` ${styles.popoverFooterHintsOnly}`}`}>
              <span className={styles.footerHint}>↑↓ Chọn · Enter Điền · Esc Đóng</span>
              {multiline && <span className={styles.footerHint}>Dòng 2+ tự ẩn để nhập mô tả</span>}
              {onRequestAddNew && (
                <button
                  type="button"
                  className={styles.footerAddBtn}
                  title={`Thêm "${trimmedActive}" vào bảng giá`}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={requestAddNew}
                >
                  <FaPlus aria-hidden="true" /> Thêm mã mới
                </button>
              )}
            </div>
          )}
        </div>,
        document.body,
      )}
    </div>
  );
}
