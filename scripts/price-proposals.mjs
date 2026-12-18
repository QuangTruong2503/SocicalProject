#!/usr/bin/env node
// Tổng hợp giá đã bán trong nhóm lên đơn (Zalo_NoiBo) và gửi đề xuất giá lên Supabase (docs/price-list.md mục 6).
//   npm run price:proposals -- --dry-run
//   npm run price:proposals [-- --date YYYY-MM-DD] [--days 30] [--reports <dir>] [--json]
import { readFile, readdir } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { parsePriceListCsv } from '../src/utils/priceListCsv.js';
import {
  BASIS_SOURCE_LABELS, DEFAULT_WINDOW_DAYS, PROPOSAL_REASON_LABELS, buildCandidates, buildItemIndex, extractObservations,
  formatGap, proposalGap,
} from '../src/utils/priceProposals.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_REPORTS = 'C:\\Users\\admin\\Documents\\Zalo_NoiBo\\reports';
const DEFAULT_CSV = 'C:\\Users\\admin\\Documents\\Zalo_NoiBo\\bang-gia.csv';
const PAGE = 1000;
const REPORT_PATTERN = /^noibo-(\d{4}-\d{2}-\d{2})\.json$/;
const ITEM_COLUMNS = 'id, brand, model, sku, name, unit, price_retail, price_label, is_active';

function todayInVietnam() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
}

function addDays(date, days) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function parseArgs(argv) {
  const options = { date: todayInVietnam(), days: DEFAULT_WINDOW_DAYS, reports: DEFAULT_REPORTS, dryRun: false, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const [flag, inline] = arg.includes('=') ? arg.split(/=(.*)/s) : [arg, undefined];
    const take = () => {
      if (inline !== undefined) return inline;
      index += 1;
      if (!argv[index]) throw new Error(`Thiếu giá trị sau ${flag}.`);
      return argv[index];
    };
    if (flag === '--dry-run') options.dryRun = true;
    else if (flag === '--json') options.json = true;
    else if (flag === '--date') options.date = take();
    else if (flag === '--days') options.days = Number(take());
    else if (flag === '--reports') options.reports = take();
    else if (flag === '--help' || flag === '-h') options.help = true;
    else throw new Error(`Không hiểu tham số: ${arg}`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(options.date) || Number.isNaN(Date.parse(options.date))) {
    throw new Error(`Ngày không hợp lệ: ${options.date} (cần YYYY-MM-DD).`);
  }
  if (!Number.isInteger(options.days) || options.days < 1 || options.days > 366) throw new Error('--days phải là số nguyên từ 1 đến 366.');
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

function connect() {
  loadEnvFile(path.join(ROOT, '.env.local'));
  loadEnvFile(path.join(ROOT, '.env'));
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secretKey) return null;
  return createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function readReports(dir, from, to) {
  const names = (await readdir(dir)).filter((name) => {
    const match = name.match(REPORT_PATTERN);
    return match && match[1] >= from && match[1] <= to;
  }).sort();
  const reports = [];
  for (const name of names) {
    const data = JSON.parse(await readFile(path.join(dir, name), 'utf8'));
    reports.push({ date: data.date || name.match(REPORT_PATTERN)[1], orders: Array.isArray(data.orders) ? data.orders : [] });
  }
  return { names, reports };
}

async function loadItemsFromDb(supabase) {
  const items = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from('price_list_items').select(ITEM_COLUMNS).order('id').range(from, from + PAGE - 1);
    if (error) throw new Error(`Không đọc được bảng giá: ${error.message}`);
    items.push(...data);
    if (data.length < PAGE) return items;
  }
}

/** Offline dry-run: the CSV rows, numbered as fake ids. */
async function loadItemsFromCsv() {
  const { rows } = parsePriceListCsv(await readFile(DEFAULT_CSV, 'utf8'));
  return rows.map((row, index) => ({ ...row, id: index + 1, is_active: true }));
}

const money = (value) => (value === null || value === undefined ? '—' : new Intl.NumberFormat('vi-VN').format(value));

function printSummary({ names, stats, observations, candidates }, log) {
  log(`Báo cáo: ${names.length} file (${names[0] ?? '—'} → ${names.at(-1) ?? '—'})`);
  log(`Đơn: ${stats.orders} · dòng hàng: ${stats.lines} · không giá: ${stats.no_price} · không mã: ${stats.no_code}`);
  log(`Khớp bảng giá: ${stats.matched} · chưa có: ${stats.unmatched} · trùng nhiều mã: ${stats.ambiguous}`);
  const bySource = {};
  for (const obs of observations) bySource[obs.basis_source] = (bySource[obs.basis_source] || 0) + 1;
  log(`Căn cứ VAT: ${Object.entries(BASIS_SOURCE_LABELS).map(([key, label]) => `${label} ${bySource[key] || 0}`).join(' · ')}`);
  const byReason = {};
  for (const candidate of candidates) byReason[candidate.reason_code] = (byReason[candidate.reason_code] || 0) + 1;
  log(`Đề xuất: ${candidates.length} (${Object.entries(byReason).map(([key, count]) => `${PROPOSAL_REASON_LABELS[key]} ${count}`).join(', ') || 'không có'})`);
}

function printCandidates(candidates, log, limit = 20) {
  const list = [...candidates].sort((a, b) => (a.kind === b.kind ? b.order_count - a.order_count : a.kind === 'update' ? -1 : 1));
  if (!list.length) return;
  log(`\n${list.length > limit ? `${limit} đề xuất đầu` : 'Đề xuất'}:`);
  for (const c of list.slice(0, limit)) {
    const head = c.kind === 'update' ? `${c.brand} ${c.model}${c.sku ? ` [${c.sku}]` : ''}` : `MỚI ${c.brand ?? '(chưa rõ hãng)'} ${c.model}`;
    const gap = formatGap(proposalGap(c.current_price, c.proposed_price));
    const vat = c.vat_uncertain ? ' · VAT chưa chắc' : '';
    log(`  ${head}: ${money(c.current_price)} → ${money(c.proposed_price)}${gap ? ` (${gap})` : ''} · ${c.order_count} đơn${vat} — ${c.reason_text}`);
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log('Cách dùng: npm run price:proposals -- [--dry-run] [--date YYYY-MM-DD] [--days 30] [--reports <thư mục>] [--json]');
    return;
  }
  const log = options.json ? (...args) => console.error(...args) : console.log;
  const windowStart = addDays(options.date, 1 - options.days);
  const reportsDir = path.resolve(options.reports);
  log(`Tổng hợp giá bán ${windowStart} → ${options.date} từ ${reportsDir}`);

  const { names, reports } = await readReports(reportsDir, windowStart, options.date);
  if (!names.length) throw new Error('Không có báo cáo noibo-*.json nào trong khoảng ngày này. Không ghi gì lên DB.');

  const supabase = connect();
  if (!supabase && !options.dryRun) throw new Error('Thiếu SUPABASE_URL/VITE_SUPABASE_URL hoặc SUPABASE_SECRET_KEY trong .env.local / .env (xem docs/price-list.md).');
  let items;
  if (supabase) {
    items = await loadItemsFromDb(supabase);
  } else {
    log('Không có khóa Supabase: dùng bang-gia.csv để chạy thử.');
    items = await loadItemsFromCsv();
  }
  log(`Bảng giá: ${items.length} mã`);

  const index = buildItemIndex(items);
  const { observations, stats } = extractObservations(reports, index);
  const candidates = buildCandidates(observations, items, index, { windowStart });
  printSummary({ names, stats, observations, candidates }, log);

  if (options.dryRun) {
    printCandidates(candidates, log);
    log('\n--dry-run: không ghi gì lên DB.');
    if (options.json) console.log(JSON.stringify({ dry_run: true, date: options.date, observations: observations.length, candidates: candidates.length }));
    return;
  }

  const { data, error } = await supabase.rpc('price_proposals_import', {
    p_run: {
      run_date: options.date, window_start: windowStart, report_files: names.length, observations: observations.length,
      matched: stats.matched, unmatched: stats.unmatched, ambiguous: stats.ambiguous, no_code: stats.no_code,
    },
    p_observations: observations,
    p_candidates: candidates,
  });
  if (error) {
    if (['PGRST202', '42883'].includes(error.code)) throw new Error('Máy chủ chưa có price_proposals_import: chạy migration 20261218140000_price_list_proposals.sql trước.');
    throw new Error(`Không gửi được đề xuất: ${error.message}`);
  }
  log(`\nĐã gửi: ${data.observations} quan sát · ${data.opened} đề xuất mới · ${data.refreshed} cập nhật · ${data.reopened} mở lại · ${data.superseded} tự đóng · ${data.kept_decided} giữ quyết định cũ`);
  log(`Đang chờ duyệt: ${data.open_total} đề xuất → /admin/bang-gia, tab "Đề xuất giá".`);
  if (options.json) console.log(JSON.stringify({ date: options.date, ...data }));
}

main().catch((error) => {
  console.error(`\nLỗi: ${error.message}`);
  process.exitCode = 1;
});
