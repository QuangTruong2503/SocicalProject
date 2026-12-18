// Only localhost, only the fake Supabase transport. Production entry is unchanged.
// Serves /bang-gia and /admin/bang-gia with rows parsed from the real bang-gia.csv (or --file <path>).
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parsePriceListCsv } from '../src/utils/priceListCsv.js';

const fileArg = process.argv.indexOf('--file');
const csvFile = fileArg > -1 ? process.argv[fileArg + 1] : 'C:\\Users\\admin\\Documents\\Zalo_NoiBo\\bang-gia.csv';
const { rows } = parsePriceListCsv(await readFile(csvFile, 'utf8'));
const items = JSON.stringify(rows.map((row, index) => ({ id: index + 1, ...row })));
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
          if (req.headers.accept?.includes('text/html') && /^\/(admin\/)?bang-gia(\?|$)/.test(req.url || '')) req.url = '/tests/preview/price-list.html';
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
console.log(`Preview: http://127.0.0.1:5180/bang-gia · /admin/bang-gia (${rows.length} dòng từ ${csvFile})`);
