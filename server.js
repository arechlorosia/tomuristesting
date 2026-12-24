import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.VERCEL_ENV = 'development';

const root = fileURLToPath(new URL('.', import.meta.url));
const apiHandlers = {
  archive: (await import('./api/archive.js')).default,
  upload: (await import('./api/upload.js')).default,
  delete: (await import('./api/delete.js')).default
};
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.avif': 'image/avif'
};

function responseAdapter(res) {
  const adapter = {
    setHeader: (name, value) => res.setHeader(name, value),
    status(code) { res.statusCode = code; return adapter; },
    json(value) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(value));
      return adapter;
    },
    end(value) { res.end(value); return adapter; }
  };
  return adapter;
}

async function requestBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 6 * 1024 * 1024) throw Object.assign(new Error('Request body too large'), { status: 413 });
    chunks.push(chunk);
  }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Object.assign(new Error('Invalid JSON body'), { status: 400 }); }
}

async function handleApi(req, res, name) {
  try {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) req.body = await requestBody(req);
    await apiHandlers[name](req, responseAdapter(res));
  } catch (error) {
    if (!res.headersSent) {
      res.statusCode = error.status || 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
    }
    if (!res.writableEnded) res.end(JSON.stringify({ error: error.message || 'Local API error' }));
  }
}

async function handleStatic(req, res, pathname) {
  if (!['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  let relative;
  if (pathname === '/' || pathname.startsWith('/story/')) relative = 'index.html';
  else if (['/index.html', '/app.css', '/reader-overrides.css', '/workspace.css', '/app.js', '/workspace.js', '/violet.jpg'].includes(pathname)) relative = pathname.slice(1);
  else if (/^\/local-uploads\/[0-9a-f-]+-(?:display|thumb)\.avif$/i.test(pathname)) relative = pathname.slice(1);
  else { res.writeHead(404).end(); return; }

  const file = resolve(root, relative);
  if (!file.startsWith(root)) { res.writeHead(404).end(); return; }
  try {
    const data = await readFile(file);
    res.setHeader('Content-Type', contentTypes[extname(file)] || 'application/octet-stream');
    if (relative === 'index.html' || relative.endsWith('.js') || relative.endsWith('.css')) res.setHeader('Cache-Control', 'no-store');
    res.writeHead(200).end(req.method === 'HEAD' ? undefined : data);
  } catch { res.writeHead(404).end(); }
}

const server = createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const apiMatch = pathname.match(/^\/api\/(archive|upload|delete)$/);
  if (apiMatch) return handleApi(req, res, apiMatch[1]);
  return handleStatic(req, res, pathname);
});

const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';
server.listen(port, host, () => console.log(`Local archive ready at http://${host}:${port}`));
