import test from 'node:test';
import assert from 'node:assert/strict';
import { FEATURED_BRAND_LIMIT, filterBrands, splitBrands } from '../src/utils/priceListBrands.js';

const brand = (name, count) => ({ brand: name, item_count: count, latest_price_date: null });

test('a short brand list stays whole, in the order given', () => {
  const brands = [brand('Bosch', 1), brand('IRWIN', 1), brand('Tanaka', '1')];
  assert.deepEqual(splitBrands(brands), { featured: brands, others: [] });
  const fourteen = Array.from({ length: FEATURED_BRAND_LIMIT + 2 }, (_, index) => brand(`B${index}`, index));
  assert.equal(splitBrands(fourteen).others.length, 0);
});

test('a long list keeps the brands with the most items as chips and the rest A→Z', () => {
  const brands = [
    brand('Yunica', 33), brand('Makita', 6928), brand('ASEA', 1), brand('SATA', '4360'), brand('Hồng Ký', 14),
    brand('Asaki', 1454), brand('Bosch', 1249), brand('Đông Á', 2), brand('Best', 1), brand('King Tony', 2856),
  ];
  const { featured, others } = splitBrands(brands, 4);
  assert.deepEqual(featured.map((item) => item.brand), ['Makita', 'SATA', 'King Tony', 'Asaki']);
  assert.deepEqual(others.map((item) => item.brand), ['ASEA', 'Best', 'Bosch', 'Đông Á', 'Hồng Ký', 'Yunica']);
});

test('ties in item count fall back to the brand name', () => {
  const brands = Array.from({ length: 20 }, (_, index) => brand(`Z${String(20 - index).padStart(2, '0')}`, 5));
  const { featured } = splitBrands(brands, 3);
  assert.deepEqual(featured.map((item) => item.brand), ['Z01', 'Z02', 'Z03']);
});

test('bad input yields empty lists', () => {
  assert.deepEqual(splitBrands(null), { featured: [], others: [] });
  assert.deepEqual(splitBrands([null, { brand: '' }]), { featured: [], others: [] });
});

test('filterBrands matches part of the name, ignoring accents and case', () => {
  const brands = [brand('Hồng Ký', 14), brand('Hioki', 4), brand('Yunica', 33)];
  assert.deepEqual(filterBrands(brands, 'hong ky').map((item) => item.brand), ['Hồng Ký']);
  assert.deepEqual(filterBrands(brands, 'HI').map((item) => item.brand), ['Hioki']);
  assert.deepEqual(filterBrands(brands, '  '), brands);
  assert.deepEqual(filterBrands(brands, 'xyz'), []);
});
