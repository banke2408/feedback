import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { handleFeedbackRequest } from './import-api.mjs';

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const port = Number(process.env.PORT ?? 8000);
const env = { ...process.env, FEEDBACK_STORAGE_DIR: process.env.FEEDBACK_STORAGE_DIR || '.feedback-storage' };
const contentTypes = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
]);

async function serve(request) {
  const url = new URL(request.url);
  if (url.pathname.startsWith('/api/')) return handleFeedbackRequest(request, env);
  if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  const requested = decodeURIComponent(url.pathname);
  if (['/core', '/upload', '/insights', '/chat'].includes(requested)) return Response.redirect(new URL(`${requested}/${url.search}`, url), 308);
  const name = requested.endsWith('/') ? `${requested}index.html` : requested;
  const file = resolve(root, `.${name}`);
  const type = contentTypes.get(extname(file));
  if (!file.startsWith(`${resolve(root)}${sep}`) || !type) return new Response('Not found.', { status: 404 });
  try {
    const bytes = await readFile(file);
    return new Response(request.method === 'HEAD' ? null : bytes, { headers: { 'Content-Type': type, 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (['ENOENT', 'EISDIR'].includes(error.code)) return new Response('Not found.', { status: 404 });
    throw error;
  }
}

createServer(async (incoming, outgoing) => {
  try {
    const method = incoming.method;
    const hasBody = method !== 'GET' && method !== 'HEAD';
    const request = new Request(`http://127.0.0.1:${port}${incoming.url}`, {
      method,
      headers: incoming.headers,
      body: hasBody ? Readable.toWeb(incoming) : undefined,
      duplex: hasBody ? 'half' : undefined,
    });
    const response = await serve(request);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) Readable.fromWeb(response.body).pipe(outgoing);
    else outgoing.end();
  } catch (error) {
    console.error('Local feedback server request failed', error.name);
    outgoing.writeHead(500).end('Request failed.');
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`Trainer feedback is available at http://127.0.0.1:${port}/`);
});
