import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { implementationFor, kits, stories } from './catalog.mjs';
import { NativeWindows } from './native.mjs';

const types = {
  '.html': 'text/html',
  '.mjs': 'text/javascript',
  '.js': 'text/javascript',
  '.css': 'text/css',
};
function asset(path) {
  if (path === '/composition.mjs')
    return new URL('../../ui-core/scripts/native-port/composition.mjs', import.meta.url);
  if (path === '/interaction-browser.mjs')
    return new URL('../../ui-core/scripts/native-port/interaction-browser.mjs', import.meta.url);
  if (path === '/vectors.mjs')
    return new URL('../../ui-core/scripts/native-port/vectors.mjs', import.meta.url);
  if (path === '/capability.generated.mjs')
    return new URL('./capability.generated.mjs', import.meta.url);
  if (path === '/') path = '/index.html';
  if (/^\/((?:index|canvas)\.html|(?:gallery|canvas)\.css|(?:app|canvas|catalog)\.mjs)$/.test(path))
    return new URL('.' + path, import.meta.url);
  if (
    /^\/core\/(loader\.js|custom-elements\/[\w.-]+\.js|(?:styles\/(?:themes\/)?)?[\w.-]+\.css)$/.test(
      path
    )
  )
    return new URL('../../ui-core/dist/' + path.slice(6), import.meta.url);
}

export function start(port = 6010, build) {
  const sessions = new Map();
  const server = createServer(async (req, res) => {
    const end = (code, message = '') => {
      res.writeHead(code);
      res.end(message);
    };
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'"
    );
    const host = '127.0.0.1:' + server.address().port;
    if (
      req.headers.host !== host ||
      (req.headers.origin && req.headers.origin !== 'http://' + host)
    )
      return end(403);
    const path = req.url;
    if (req.method === 'GET' && path === '/events') {
      const session = randomUUID();
      res.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
      const notify = (m) => {
        if (!res.destroyed) res.write('data: ' + JSON.stringify(m) + '\n\n');
      };
      const windows = new NativeWindows(notify, build);
      sessions.set(session, windows);
      res.on('close', () => {
        sessions.delete(session);
        windows.dispose();
      });
      notify({ type: 'session', session, comparison: process.platform === 'win32' });
      return;
    }
    if (req.method === 'POST' && path === '/control') {
      const windows = sessions.get(req.headers['x-gallery-session']);
      if (!windows || req.headers['content-type'] !== 'application/json') return end(403);
      try {
        let body = '';
        req.setEncoding('utf8');
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 131072) return end(413);
        }
        const data = JSON.parse(body);
        if (
          data.type === 'compare' &&
          Number.isSafeInteger(data.revision) &&
          Object.keys(data).length === 2
        ) {
          const images = await windows.compare(data.revision).catch(() => null);
          if (!images) return end(409);
          res.setHeader('Content-Type', 'application/json');
          return end(200, JSON.stringify(images));
        }
        if (
          data.type === 'story' &&
          stories.some((s) => s.id === data.component) &&
          (data.implementation === undefined ||
            data.implementation === implementationFor(data.component, data.implementation)) &&
          Number.isSafeInteger(data.revision) &&
          data.revision >= 0 &&
          typeof data.dark === 'boolean' &&
          data.props &&
          typeof data.props === 'object' &&
          !Array.isArray(data.props)
        ) {
          windows.update({
            component: data.component,
            implementation: data.implementation ?? 'manual',
            revision: data.revision,
            dark: data.dark,
            props: data.props,
          });
        } else if (data.type === 'open' && Object.hasOwn(kits, data.kit))
          void windows.open(data.kit);
        else if (data.type === 'close' && Object.hasOwn(kits, data.kit)) windows.close(data.kit);
        else if (data.type === 'advance') windows.action('advance', null);
        else return end(400);
        return end(204);
      } catch {
        return end(400);
      }
    }
    const file = req.method === 'GET' && asset(path);
    if (!file) return end(404);
    try {
      const content = await readFile(file);
      res.writeHead(200, { 'Content-Type': types[extname(file.pathname)] + '; charset=utf-8' });
      res.end(content);
    } catch {
      end(404);
    }
  });
  server.listen(port, '127.0.0.1');
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = start(Number(process.env.GALLERY_PORT || 6010));
  server.once('listening', () =>
    console.log('Rust Component Gallery  http://127.0.0.1:' + server.address().port)
  );
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.once(signal, () => {
      server.close();
      server.closeAllConnections();
    });
}
