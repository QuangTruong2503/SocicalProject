// Only localhost, only the fake Supabase transport. Production entry is unchanged.
// Serves /bang-gia and /admin/bang-gia with rows parsed from the real bang-gia.csv (or --file <path>).
// The "Đề xuất giá" tab gets proposals computed from the real Zalo_NoiBo reports (last 30 days, or --reports <dir>).
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parsePriceListCsv } from '../src/utils/priceListCsv.js';
import { buildCandidates, buildItemIndex, extractObservations } from '../src/utils/priceProposals.js';

const fileArg = process.argv.indexOf('--file');
const csvFile = fileArg > -1 ? process.argv[fileArg + 1] : 'C:\\Users\\admin\\Documents\\Zalo_NoiBo\\bang-gia.csv';
const { rows } = parsePriceListCsv(await readFile(csvFile, 'utf8'));
const itemRows = rows.map((row, index) => ({ id: index + 1, ...row, is_active: true }));
const items = JSON.stringify(itemRows);

const reportsArg = process.argv.indexOf('--reports');
const reportsDir = reportsArg > -1 ? process.argv[reportsArg + 1] : 'C:\\Users\\admin\\Documents\\Zalo_NoiBo\\reports';
const reportNames = (await readdir(reportsDir).catch(() => [])).filter((name) => /^noibo-\d{4}-\d{2}-\d{2}\.json$/.test(name)).sort().slice(-30);
const reports = await Promise.all(reportNames.map(async (name) => JSON.parse(await readFile(`${reportsDir}/${name}`, 'utf8'))));
const runDate = reportNames.at(-1)?.slice(6, 16) ?? new Date().toISOString().slice(0, 10);
const windowStart = new Date(Date.parse(`${runDate}T00:00:00Z`) - 29 * 86400000).toISOString().slice(0, 10);
const index = buildItemIndex(itemRows);
const { observations } = extractObservations(reports, index);
const candidates = buildCandidates(observations, itemRows, index, { windowStart });
const proposals = JSON.stringify({ observations, candidates, run: { run_date: runDate, window_start: windowStart, report_files: reportNames.length, observations: observations.length } });
const fixture = fileURLToPath(new URL('../tests/fixtures/priceListSupabaseMock.mjs', import.meta.url));

const server = await createServer({
  configFile: false,
  plugins: [
    {
      name: 'price-list-test-transport',
      enforce: 'pre',
      resolveId(source) { if (source.endsWith('/lib/supabase.js')) return fixture; },
      configureServer(instance) {
        instance.middlewares.use((req, res, next) => {
          if (req.url === '/__price-list-items.json') {
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(items);
            return;
          }
          if (req.url === '/__price-proposals.json') {
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(proposals);
            return;
          }
          if (req.headers.accept?.includes('text/html')
            && /^\/((admin\/)?bang-gia|bao-gia-minh-triet\/tao-moi|bao-gia-knm)(\?|$)/.test(req.url || '')) req.url = '/tests/preview/price-list.html';
          next();
        });
      },
    },
    react(),
  ],
  server: { host: '127.0.0.1', port: 5180, strictPort: true },
});
await server.listen();
server.printUrls();
console.log(`Preview: http://127.0.0.1:5180/bang-gia · /admin/bang-gia · /bao-gia-minh-triet/tao-moi · /bao-gia-knm (${rows.length} dòng từ ${csvFile})`);
console.log('Thêm ?role=user để xem như nhân viên.');
console.log(`Đề xuất giá: ${candidates.length} từ ${reportNames.length} báo cáo (${observations.length} dòng đã bán)`);
