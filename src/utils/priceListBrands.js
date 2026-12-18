import { stripVietnameseAccents } from './priceListCsv.js';

/** Brands shown as chips on /bang-gia; the rest sit behind "Hãng khác". */
export const FEATURED_BRAND_LIMIT = 12;

const countOf = (item) => Number(item?.item_count) || 0;
const byName = (a, b) => a.brand.localeCompare(b.brand, 'vi', { sensitivity: 'base' });
const fold = (text) => stripVietnameseAccents(String(text || '')).toLowerCase().trim();

/**
 * Splits the brand list into chips (the brands with the most items, most first) and the
 * rest (A→Z). A short list stays whole: hiding one or two brands behind a menu helps no one.
 * @param {{ brand: string, item_count: number | string }[]} brands
 * @returns {{ featured: typeof brands, others: typeof brands }}
 */
export function splitBrands(brands, limit = FEATURED_BRAND_LIMIT) {
  const list = Array.isArray(brands) ? brands.filter((item) => item?.brand) : [];
  if (list.length <= limit + 2) return { featured: list, others: [] };
  const ranked = [...list].sort((a, b) => countOf(b) - countOf(a) || byName(a, b));
  return { featured: ranked.slice(0, limit), others: ranked.slice(limit).sort(byName) };
}

/** Brands whose name contains the query, accents and case ignored. */
export function filterBrands(brands, query) {
  const needle = fold(query);
  if (!needle) return brands;
  return brands.filter((item) => fold(item.brand).includes(needle));
}
