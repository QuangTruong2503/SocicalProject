import http from 'node:http';
import { createHaravanUploadMiddleware } from './haravanUploadMiddleware.mjs';
import { defaultHaravanUploader } from './haravanUploader.mjs';

const port = Number.parseInt(process.env.HARAVAN_SERVER_PORT || '3179', 10);
const host = process.env.HARAVAN_SERVER_HOST || '127.0.0.1';
const middleware = createHaravanUploadMiddleware(defaultHaravanUploader, { enableCors: true });

const server = http.createServer((req, res) => {
  middleware(req, res, () => {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'Not found' }));
  });
});

server.listen(port, host, () => {
  console.log(`[haravan-uploader] Local API server listening at http://${host}:${port}`);
});
