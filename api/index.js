import { createApp } from '../src/app.js';

let appInstance = null;

function restoreOriginalUrl(req) {
  const rawUrl = req.url || '/';
  const host = req.headers?.host || 'localhost';
  const url = new URL(rawUrl, `http://${host}`);

  // Na Vercel o rewrite de /api/:path* entrega req.url como /api?__path=...
  // preservando a query string original ao lado do parâmetro __path.
  if ((url.pathname === '/api' || url.pathname === '/api/index') && url.searchParams.has('__path')) {
    const route = (url.searchParams.get('__path') || '').replace(/^\/+/, '');
    url.searchParams.delete('__path');
    const query = url.searchParams.toString();
    const restoredPath = route ? `/api/${route}` : '/api';
    req.url = `${restoredPath}${query ? `?${query}` : ''}`;
  }
}

function getApp() {
  if (appInstance) return appInstance;

  const databaseUrl = String(process.env.DATABASE_URL || '').trim();
  if (!databaseUrl) {
    throw new Error('DATABASE_URL não configurada nas variáveis de ambiente da Vercel.');
  }
  appInstance = createApp({ databaseUrl });
  return appInstance;
}

export default async function handler(req, res) {
  try {
    restoreOriginalUrl(req);
    const app = getApp();
    await app.handleRequest(req, res);
  } catch (err) {
    if (res.headersSent) {
      res.end();
      return;
    }
    res.writeHead(500, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    res.end(JSON.stringify({ error: err.message || 'Erro interno no servidor.' }));
  }
}

export { restoreOriginalUrl };
