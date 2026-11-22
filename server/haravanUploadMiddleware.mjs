import { pickLocalFolder } from './haravanFolderPicker.mjs';
import { defaultHaravanSitesStore } from './haravanSitesStore.mjs';
import { defaultHaravanUploader } from './haravanUploader.mjs';

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    let bytes = 0;
    const limit = 1024 * 1024;
    req.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > limit) {
        reject(new Error('Request body quá lớn.'));
        req.destroy();
        return;
      }
      body += chunk.toString('utf8');
    });
    req.on('end', () => {
      if (!body.trim()) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error('Dữ liệu JSON không hợp lệ.'));
      }
    });
    req.on('error', reject);
  });
}

export function createHaravanUploadMiddleware(
  service = defaultHaravanUploader,
  { enableCors = false, sitesStore = defaultHaravanSitesStore, pickFolder = pickLocalFolder } = {},
) {
  return async function haravanUploadMiddleware(req, res, next) {
    const rawUrl = req.url || '';
    const parsedUrl = new URL(rawUrl, 'http://localhost');
    const pathname = parsedUrl.pathname;

    if (!pathname.startsWith('/api/haravan/')) {
      return next?.();
    }

    if (enableCors) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }
    }

    try {
      if (req.method === 'GET' && pathname === '/api/haravan/sites') {
        return sendJson(res, 200, { ok: true, sites: sitesStore.list() });
      }

      if (req.method === 'POST' && pathname === '/api/haravan/sites') {
        const body = await readJsonBody(req);
        const result = sitesStore.create({
          name: body.name,
          url: body.url,
          isDefault: body.isDefault ?? body.is_default,
        });
        return sendJson(res, 201, { ok: true, ...result });
      }

      if (pathname.startsWith('/api/haravan/sites/')) {
        const siteId = decodeURIComponent(pathname.slice('/api/haravan/sites/'.length));
        if (req.method === 'PUT') {
          const body = await readJsonBody(req);
          const result = sitesStore.update(siteId, {
            name: body.name,
            url: body.url,
            isDefault: body.isDefault ?? body.is_default,
          });
          return sendJson(res, 200, { ok: true, ...result });
        }
        if (req.method === 'DELETE') {
          const result = sitesStore.remove(siteId);
          return sendJson(res, 200, { ok: true, ...result });
        }
      }
      if (req.method === 'POST' && pathname === '/api/haravan/pick-folder') {
        const body = await readJsonBody(req);
        const result = await pickFolder(body.initialPath || '');
        return sendJson(res, 200, { ok: true, ...result });
      }

      if (req.method === 'POST' && pathname === '/api/haravan/open-login') {
        const body = await readJsonBody(req);
        const result = await service.openLoginWindow(body.shopUrl);
        return sendJson(res, 200, { ok: true, ...result });
      }

      if (req.method === 'POST' && pathname === '/api/haravan/scan') {
        const body = await readJsonBody(req);
        const result = service.scanFolder(body.folderPath, {
          skipUploaded: body.skipUploaded !== false,
        });
        return sendJson(res, 200, { ok: true, ...result });
      }

      if (req.method === 'POST' && pathname === '/api/haravan/upload/start') {
        const body = await readJsonBody(req);
        const snapshot = await service.startUpload({
          shopUrl: body.shopUrl,
          folderPath: body.folderPath,
          batchSize: body.batchSize,
          skipUploaded: body.skipUploaded,
          headless: body.headless,
          retryFailedOnly: body.retryFailedOnly,
        });
        return sendJson(res, 202, { ok: true, state: snapshot });
      }

      if (req.method === 'POST' && pathname === '/api/haravan/upload/stop') {
        const result = service.stopUpload();
        return sendJson(res, 200, { ok: true, ...result, state: service.getSnapshot() });
      }

      if (req.method === 'GET' && pathname === '/api/haravan/upload/status') {
        return sendJson(res, 200, { ok: true, state: service.getSnapshot() });
      }

      if (req.method === 'GET' && pathname === '/api/haravan/upload/stream') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });

        const sendEvent = (snapshot) => {
          res.write(`data: ${JSON.stringify(snapshot)}\n\n`);
        };

        sendEvent(service.getSnapshot());
        service.on('state', sendEvent);

        const heartbeat = setInterval(() => {
          res.write(': heartbeat\n\n');
        }, 20000);

        req.on('close', () => {
          clearInterval(heartbeat);
          service.off('state', sendEvent);
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/haravan/upload/export') {
        const format = parsedUrl.searchParams.get('format') || 'json';
        const exported = service.exportHistory(format);
        res.statusCode = 200;
        res.setHeader('Content-Type', exported.contentType);
        res.setHeader('Content-Disposition', `attachment; filename="${exported.fileName}"`);
        res.setHeader('Cache-Control', 'no-store');
        res.end(exported.body);
        return;
      }

      return sendJson(res, 404, { ok: false, error: 'Endpoint không tồn tại.' });
    } catch (err) {
      const statusCode = err?.code === 'NEED_LOGIN' ? 401 : 400;
      return sendJson(res, statusCode, {
        ok: false,
        errorCode: err?.code || null,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };
}
