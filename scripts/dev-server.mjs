import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { realpath } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { previewRevisionHeaders } from 'agentic-os/dev-release';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const revisionHeaders = previewRevisionHeaders(root);
const demoReportOnlyCsp = [
  "default-src 'self'",
  "script-src 'self'",
  "script-src-attr 'none'",
  "style-src 'self'",
  "style-src-attr 'none'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');
const allowed = ['/demo/', '/src/', '/test-browser/'];
const sheetsMode = process.argv.includes('--sheets');
const mimeTypes = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.webmanifest', 'application/manifest+json; charset=utf-8'],
]);

function safePath(urlPath) {
  if (urlPath === '/agentic-sheets/') return resolve(root, 'sheets/dist/index.html');
  if (urlPath.startsWith('/agentic-sheets/') && !urlPath.includes('..')) return resolve(root, 'sheets/dist', urlPath.slice('/agentic-sheets/'.length));
  if (urlPath === '/' || urlPath === '/demo' || urlPath === '/demo/') return resolve(root, 'demo/index.html');
  if (urlPath === '/demo/dropdown-menus.js') return resolve(root, 'packages/views-react/dist/dropdown-menus.js');
  if (urlPath === '/demo/browser-data-view.js') return resolve(root, 'packages/views-react/dist/browser-data-view.js');
  if (urlPath === '/demo/toolbar.css') return resolve(root, 'packages/views-react/src/controls/toolbar.css');
  if (urlPath === '/demo/panel-section.css') return resolve(root, 'node_modules/agentic-design-system/site/panel-section.css');
  if (urlPath === '/demo/browser-data-view.css') return resolve(root, 'packages/views-react/dist/browser-data-view.css');
  if (urlPath === '/sw.js') return resolve(root, 'sw.js');
  if (!allowed.some(prefix => urlPath.startsWith(prefix)) || urlPath.includes('..')) return null;
  return resolve(root, `.${urlPath}`);
}

const gatewayUrl = (process.env.GATEWAY_URL ?? 'http://127.0.0.1:8765').replace(/\/$/, '');

const server = createServer(async (request, response) => {
  // Same-origin proxy so demos can call a hosted agentic-gateway MCP without CORS.
  if (request.url === '/gateway-mcp') {
    const origin = 'http://' + host + ':' + port;
    if (request.method !== 'POST') { response.writeHead(405, { allow: 'POST' }).end(); return; }
    if (request.headers.origin !== origin || request.headers.host !== origin.slice(7)) {
      response.writeHead(403).end(); return;
    }
    if (request.headers['content-type'] !== 'application/json') { response.writeHead(415).end(); return; }
    let payload;
    try {
      const chunks = [];
      let bytes = 0;
      for await (const chunk of request) {
        bytes += chunk.length;
        if (bytes > 16384) { response.writeHead(413).end(); return; }
        chunks.push(chunk);
      }
      payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch { response.writeHead(400).end(); return; }
    const name = payload?.params?.name;
    const args = payload?.params?.arguments;
    const allowedTool = name === 'gateway.tiktok_ads.call_readonly' && ['campaign/get', 'ad/get'].includes(args?.tool)
      || name === 'gateway.hosted_mcp.call_readonly' && (
        args?.provider === 'tiktok-adlib' && args.tool === 'ad/detail'
        || args?.provider === 'tiktok-asset' && args.tool === 'video/info');
    if (payload?.method !== 'tools/call' || !allowedTool) { response.writeHead(403).end(); return; }
    try {
      const upstream = await fetch(gatewayUrl + '/mcp', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      });
      const text = await upstream.text();
      response.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') ?? 'application/json', 'cache-control': 'no-store' }).end(text);
    } catch {
      response.writeHead(502, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { message: 'Gateway unavailable' } }));
    }
    return;
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { allow: 'GET, HEAD' }).end();
    return;
  }
  // The Sheets page and its offline worker read this file. The release publishes it outside its file
  // inventory, so the embedded copy cannot hold it and the server derives it from that inventory.
  if (request.url === '/agentic-sheets/artifact-digest.json') {
    const { artifactDigest } = JSON.parse(await readFile(resolve(root, 'sheets/dist/artifact-manifest.json')));
    response.writeHead(200, { ...revisionHeaders, 'cache-control': 'no-store', 'content-type': mimeTypes.get('.json'), 'x-content-type-options': 'nosniff' });
    response.end(request.method === 'HEAD' ? undefined : JSON.stringify({ artifactDigest }) + '\n');
    return;
  }
  let path;
  try {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    if (pathname === '/agentic-sheets' || (sheetsMode && pathname === '/')) { response.writeHead(308, { location: '/agentic-sheets/' }).end(); return; }
    path = safePath(decodeURIComponent(new URL(request.url, 'http://localhost').pathname));
    if (!path) throw new Error('path is outside the local demo');
    const actual = await realpath(path);
    if (!actual.startsWith(`${root}${sep}`)) throw new Error('path escapes the repository');
    const body = await readFile(actual);
    const headers = {
      ...revisionHeaders,
      'cache-control': 'no-store',
      'content-type': mimeTypes.get(extname(actual)) ?? 'application/octet-stream',
      'x-content-type-options': 'nosniff',
      'content-length': body.byteLength,
    };
    if (actual === resolve(root, 'sheets/dist/index.html')) headers['content-security-policy'] = demoReportOnlyCsp;
    if (actual.startsWith(resolve(root, 'demo') + sep) && actual.endsWith('.html')) {
      headers['content-security-policy-report-only'] = demoReportOnlyCsp;
    }
    if (actual === resolve(root, 'sw.js')) headers['service-worker-allowed'] = '/';
    if (actual === resolve(root, 'sheets/dist/sw.js')) headers['service-worker-allowed'] = '/agentic-sheets/';
    response.writeHead(200, headers);
    response.end(request.method === 'HEAD' ? undefined : body);
  } catch {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
    response.end('Not found');
  }
});

const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? (sheetsMode ? 4176 : 4174));
if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new TypeError('PORT must be between 1 and 65535');
server.listen(port, host, () => process.stdout.write(`Local demo: http://${host}:${port}/\n`));
server.on('error', error => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
