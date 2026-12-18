#!/usr/bin/env node
// Đồng bộ bang-gia.csv lên Supabase (docs/price-list.md).
//   npm run sync:price-list -- --dry-run
//   npm run sync:price-list [-- --file <path>] [--allow-large-deactivation]
import { readFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { parsePriceListCsv } from '../src/utils/priceListCsv.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_FILE = 'C:\\Users\\admin\\Documents\\Zalo_NoiBo\\bang-gia.csv';
const BATCH_SIZE = 1000;

function parseArgs(argv) {
  const options = { file: DEFAULT_FILE, dryRun: false, allowLargeDeactivation: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--allow-large-deactivation') options.allowLargeDeactivation = true;
    else if (arg === '--file') {
      options.file = argv[index + 1];
      index += 1;
      if (!options.file) throw new Error('Thiếu đường dẫn sau --file.');
    } else if (arg.startsWith('--file=')) options.file = arg.slice('--file='.length);
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`Không hiểu tham số: ${arg}`);
  }
  return options;
}

// Node does not load .env files like Vite: read KEY=VALUE lines without overriding real env vars.
function loadEnvFile(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!match || process.env[match[1]] !== undefined) continue;
    process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

function printStats(rows) {
  const byBrand = new Map();
  for (const row of rows) byBrand.set(row.brand, (byBrand.get(row.brand) || 0) + 1);
  const standardUnits = new Set(['cái', 'bộ', 'cây', 'cục', 'đôi', 'lưỡi', 'hộp', 'cuộn', 'viên', 'vĩ', 'chiếc', 'sợi', 'tấm', 'kg', 'm', 'mét']);
  const oddUnits = new Map();
  for (const row of rows) if (row.unit && !standardUnits.has(row.unit)) oddUnits.set(row.unit, (oddUnits.get(row.unit) || 0) + 1);

  console.log(`\nTổng: ${rows.length} dòng, ${byBrand.size} hãng`);
  for (const [brand, count] of [...byBrand].sort((a, b) => b[1] - a[1])) console.log(`  ${brand.padEnd(14)} ${count}`);
  console.log(`Không có giá (trống):   ${rows.filter((row) => row.price_retail === null && !row.price_label).length}`);
  console.log(`Nhãn giá (vd "Liên hệ"): ${rows.filter((row) => row.price_label).length}`);
  console.log(`Có giá sỉ:              ${rows.filter((row) => row.price_wholesale !== null).length}`);
  console.log(`Có mã hàng (sku):       ${rows.filter((row) => row.sku).length}`);
  console.log(`Thiếu ngày cập nhật:    ${rows.filter((row) => !row.price_date).length}`);
  console.log(`Thiếu ĐVT:              ${rows.filter((row) => !row.unit).length}`);
  if (oddUnits.size) console.log(`ĐVT đặc biệt:           ${[...oddUnits].map(([unit, count]) => `${unit} (${count})`).join(', ')}`);
}

const priceFormatter = new Intl.NumberFormat('vi-VN');
const manualPrice = (price, label) => (price === null || price === undefined ? (label || 'trống') : priceFormatter.format(price));

/** Rows an admin edited on /admin/bang-gia: the sync leaves them alone and lists where the CSV differs. */
function printManualRows(skipped, diffs, log = console.log) {
  if (!skipped) return;
  log(`\nGiữ nguyên vì nhập tay trên web: ${skipped} dòng (bấm "Theo lại CSV" ở /admin/bang-gia để CSV cập nhật lại)`);
  if (!diffs.length) return;
  log(`Khác với CSV (${diffs.length} dòng${diffs.length > 20 ? ', hiện 20' : ''}):`);
  for (const diff of diffs.slice(0, 20)) {
    const code = diff.sku ? ` [${diff.sku}]` : '';
    const parts = [`web ${manualPrice(diff.web_price, diff.web_label)} · CSV ${manualPrice(diff.csv_price, diff.csv_label)}`];
    if (diff.web_name !== diff.csv_name) parts.push(`tên CSV: ${diff.csv_name}`);
    if (diff.web_active === false) parts.push('đang ngưng bán trên web');
    log(`  ${diff.brand} ${diff.model}${code}: ${parts.join(' · ')}`);
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log('Cách dùng: npm run sync:price-list -- [--dry-run] [--file <path>] [--allow-large-deactivation]');
    return;
  }

  const started = Date.now();
  const file = path.resolve(options.file);
  console.log(`Đọc ${file}`);
  const { rows, errors, warnings, duplicates } = parsePriceListCsv(await readFile(file, 'utf8'));

  for (const warning of warnings.slice(0, 20)) console.warn(`  Cảnh báo dòng ${warning.line}: ${warning.message}`);
  if (errors.length || duplicates.length) {
    for (const error of errors.slice(0, 30)) console.error(`  Lỗi dòng ${error.line}: ${error.message}`);
    for (const dup of duplicates.slice(0, 30)) {
      console.error(`  Trùng khóa dòng ${dup.line} (lần đầu dòng ${dup.firstLine}): ${dup.brand} / ${dup.model}${dup.sku ? ` / ${dup.sku}` : ''}`);
    }
    throw new Error(`CSV không hợp lệ: ${errors.length} lỗi, ${duplicates.length} khóa trùng. Không ghi gì lên DB.`);
  }
  if (rows.length === 0) throw new Error('CSV không có dòng dữ liệu nào. Không ghi gì lên DB.');

  printStats(rows);
  if (options.dryRun) {
    console.log('\n--dry-run: không ghi gì lên DB.');
    return;
  }

  loadEnvFile(path.join(ROOT, '.env.local'));
  loadEnvFile(path.join(ROOT, '.env'));
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!url) throw new Error('Thiếu SUPABASE_URL (hoặc VITE_SUPABASE_URL) trong .env.local / .env.');
  if (!secretKey) throw new Error('Thiếu SUPABASE_SECRET_KEY trong .env.local (xem docs/price-list.md).');

  const supabase = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const { data: sync, error: syncError } = await supabase
    .from('price_list_syncs')
    .insert({ source_file: path.basename(file), status: 'running', total_rows: rows.length })
    .select('id')
    .single();
  if (syncError) throw new Error(`Không tạo được phiên đồng bộ: ${syncError.message}`);

  const totals = { inserted: 0, updated: 0, unchanged: 0, manualSkipped: 0 };
  const manualDiffs = [];
  try {
    for (let offset = 0; offset < rows.length; offset += BATCH_SIZE) {
      const batch = rows.slice(offset, offset + BATCH_SIZE);
      const { data, error } = await supabase.rpc('price_list_import_batch', { p_sync_id: sync.id, p_rows: batch });
      if (error) throw new Error(`Lô ${offset + 1}–${offset + batch.length}: ${error.message}`);
      totals.inserted += data.inserted;
      totals.updated += data.updated;
      totals.unchanged += data.unchanged;
      totals.manualSkipped += data.manual_skipped ?? 0;
      manualDiffs.push(...(data.manual_diffs ?? []));
      const manualNote = data.manual_skipped ? `, ${data.manual_skipped} nhập tay` : '';
      console.log(`  Lô ${offset + 1}–${offset + batch.length}: +${data.inserted} mới, ${data.updated} đổi, ${data.unchanged} giữ nguyên${manualNote}`);
    }

    const { data: summary, error } = await supabase.rpc('price_list_finish_sync', {
      p_sync_id: sync.id,
      p_total_rows: rows.length,
      p_inserted: totals.inserted,
      p_updated: totals.updated,
      p_unchanged: totals.unchanged,
      p_allow_large_deactivation: options.allowLargeDeactivation,
      p_manual_skipped: totals.manualSkipped,
    });
    if (error) {
      const failure = new Error(error.message);
      // Exit code 3 lets Cap_Nhat_Bang_Gia.bat offer a confirmed rerun with --allow-large-deactivation.
      if (String(error.message).includes('allow-large-deactivation')) failure.exitCode = 3;
      throw failure;
    }

    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    console.log(`\nĐồng bộ xong trong ${seconds}s`);
    console.log(`  total_rows:  ${summary.total_rows}`);
    console.log(`  inserted:    ${summary.inserted}`);
    console.log(`  updated:     ${summary.updated}`);
    console.log(`  unchanged:   ${summary.unchanged}`);
    console.log(`  deactivated: ${summary.deactivated}`);
    printManualRows(totals.manualSkipped, manualDiffs);
  } catch (error) {
    await supabase
      .from('price_list_syncs')
      .update({ status: 'failed', error_message: String(error.message).slice(0, 2000), finished_at: new Date().toISOString() })
      .eq('id', sync.id);
    throw error;
  }
}

main().catch((error) => {
  console.error(`\nLỗi: ${error.message}`);
  process.exitCode = error.exitCode || 1;
});
