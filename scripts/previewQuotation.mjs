// Only localhost, only the fake Supabase transport. Production entry is unchanged.
// Serves /bao-gia-minh-triet (list, create, edit) over in-memory data (tests/preview/quotation.jsx).
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const fixture = fileURLToPath(new URL('../tests/fixtures/quotationSupabaseMock.mjs', import.meta.url));

const server = await createServer({
  configFile: false,
  plugins: [
    {
      name: 'quotation-test-transport',
      enforce: 'pre',
      resolveId(source) { if (source.endsWith('/lib/supabase.js')) return fixture; },
      configureServer(instance) {
        instance.middlewares.use((req, res, next) => {
          if (req.headers.accept?.includes('text/html') && /^\/bao-gia-minh-(triet|tam)(\/|\?|$)/.test(req.url || '')) {
            req.url = '/tests/preview/quotation.html';
          }
          next();
        });
      },
    },
    react(),
  ],
  server: { host: '127.0.0.1', port: 5181, strictPort: true },
});
await server.listen();
server.printUrls();
console.log('Preview: http://127.0.0.1:5181/bao-gia-minh-triet · /bao-gia-minh-tam · /bao-gia-minh-tam/tao-moi (thêm ?role=admin để xem như quản trị)');
