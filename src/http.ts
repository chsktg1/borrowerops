import { createServer, type IncomingMessage } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Problem, type Ledger } from './ledger.js';
import { policy } from './policy.js';

async function parse(req: IncomingMessage) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json')
    throw new Problem(415, 'Use application/json');
  let raw = '';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 8192) throw new Problem(413, 'Payload too large');
  }
  try {
    const body = JSON.parse(raw);
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch { /* fall through */ }
  throw new Problem(400, 'JSON object required');
}

export function app(ledger: Ledger) {
  // Resolve relative to this module (dist/src/) so the server works from any cwd.
  const assetPath = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
  const assets = new Map([
    ['/', ['text/html', assetPath('../../public/index.html')]],
    ['/style.css', ['text/css', assetPath('../../public/style.css')]],
    ['/console.js', ['text/javascript', assetPath('./console.js')]]
  ]);
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; object-src 'none'");
    function json(data: unknown, status = 200) {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data, null, 2));
    }
    try {
      const { pathname, searchParams } = new URL(req.url!, 'http://localhost');
      const route = pathname.match(/^\/api\/inbox\/(M-\d+)(?:\/(propose|approve|reject))?$/);
      if (req.method === 'GET') {
        const asset = assets.get(pathname);
        if (asset) {
          res.setHeader('Content-Type', asset[0] + '; charset=utf-8');
          return res.end(readFileSync(asset[1]));
        }
        if (pathname === '/api/inbox') return json(ledger.list());
        if (pathname === '/api/policy') return json(policy);
        if (pathname === '/api/audit') {
          const account = searchParams.get('accountId');
          if (!account) throw new Problem(400, 'accountId required');
          if (searchParams.has('download'))
            res.setHeader('Content-Disposition', 'attachment; filename="audit.json"');
          return json(ledger.history(null, account));
        }
        if (route && !route[2]) return json(ledger.get(route[1]));
      }
      if (req.method === 'POST' && route?.[2]) {
        if (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host)
          throw new Problem(403, 'Cross-origin request refused');
        const [, id, op] = route;
        const body = await parse(req);
        if (op === 'propose') return json(ledger.propose(id));
        return json(ledger.review(id, body.key, {
          verdict: op === 'approve' ? 'approve' : 'reject', operator: body.operator, reason: body.reason
        }));
      }
      throw new Problem(404, 'Route not found');
    } catch (error) {
      if (error instanceof Problem) return json({ error: error.message }, error.status);
      console.error(error);
      json({ error: 'Internal error' }, 500);
    }
  });
}
