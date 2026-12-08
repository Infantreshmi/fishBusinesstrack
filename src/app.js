import fs from 'node:fs';
import path from 'node:path';
import { getUserForToken, SESSION_COOKIE } from './auth.js';
import { HttpError, parseCookies, readJson, sendError, sendJson } from './http.js';
import { registerRoutes } from './routes.js';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "connect-src 'self' https://cdn.jsdelivr.net https://tessdata.projectnaptha.com",
  "worker-src 'self' blob: https://cdn.jsdelivr.net",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ');

export function createRouter() {
  const routes = [];

  const add = (method) => (pattern, opts, handler) => {
    if (typeof opts === 'function') {
      handler = opts;
      opts = {};
    }
    const keys = [];
    const source = pattern.replace(/:(\w+)/g, (_, key) => {
      keys.push(key);
      return '([^/]+)';
    });
    routes.push({
      method,
      re: new RegExp(`^${source}$`),
      keys,
      opts: { public: false, ...opts },
      handler,
    });
  };

  return {
    get: add('GET'),
    post: add('POST'),
    patch: add('PATCH'),
    put: add('PUT'),
    del: add('DELETE'),
    match(method, pathname) {
      let pathHit = false;
      for (const route of routes) {
        const m = route.re.exec(pathname);
        if (!m) continue;
        pathHit = true;
        if (route.method !== method) continue;
        const params = {};
        route.keys.forEach((key, i) => {
          params[key] = decodeURIComponent(m[i + 1]);
        });
        return { route, params };
      }
      return pathHit ? { methodNotAllowed: true } : null;
    },
  };
}

export function createApp({ db, uploadsDir, publicDir, config = {} }) {
  const router = createRouter();
  registerRoutes(router, { db, uploadsDir, config });

  const handleApi = async (req, res, url) => {
    const match = router.match(req.method, url.pathname);
    if (!match) throw new HttpError(404, 'Not found');
    if (match.methodNotAllowed) throw new HttpError(405, 'Method not allowed');

    const { route, params } = match;
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE] ?? null;
    const user = token ? getUserForToken(db, token) : null;

    if (!route.opts.public && !user) throw new HttpError(401, 'Please sign in to continue');
    if (route.opts.roles && !route.opts.roles.includes(user.role)) {
      throw new HttpError(403, 'Your role does not allow this action');
    }
    // CSRF defence: browsers cannot add custom headers to cross-site form posts.
    if (!['GET', 'HEAD'].includes(req.method) && !req.headers['x-requested-with']) {
      throw new HttpError(403, 'Missing request header');
    }

    const ctx = {
      req,
      res,
      url,
      params,
      query: url.searchParams,
      user,
      token,
      ip: req.socket.remoteAddress ?? 'unknown',
      json: (status, body) => sendJson(res, status, body),
      readJson: () => readJson(req),
      setCookie: (value) => res.setHeader('Set-Cookie', value),
    };
    await route.handler(ctx);
  };

  const serveStatic = (req, res, url) => {
    if (!['GET', 'HEAD'].includes(req.method)) throw new HttpError(405, 'Method not allowed');
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      throw new HttpError(400, 'Bad URL encoding');
    }
    if (pathname === '/') pathname = '/index.html';

    const file = path.normalize(path.join(publicDir, pathname));
    if (!file.startsWith(publicDir + path.sep)) throw new HttpError(403, 'Forbidden');

    let target = file;
    const isFile = fs.existsSync(target) && fs.statSync(target).isFile();
    if (!isFile) {
      // Client-side routes (for example /#/trips) fall back to the app shell. Missing assets 404.
      if (path.extname(pathname)) throw new HttpError(404, 'Not found');
      target = path.join(publicDir, 'index.html');
    }
    const type = MIME[path.extname(target)] ?? 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': fs.statSync(target).size,
      'Cache-Control': target.endsWith('index.html') ? 'no-cache' : 'public, max-age=300',
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(target).pipe(res);
    return undefined;
  };

  return async function app(req, res) {
    res.setHeader('Content-Security-Policy', CSP);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
      else serveStatic(req, res, url);
    } catch (err) {
      sendError(res, err);
    }
  };
}
