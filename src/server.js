import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { loadLocalEnv } from './env.js';

loadLocalEnv();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const DB_PATH = process.env.DB_PATH || path.resolve(__dirname, '../data/cardapio.db');
const DATABASE_URL = String(process.env.DATABASE_URL || '').trim();

const app = DATABASE_URL ? createApp({ databaseUrl: DATABASE_URL }) : createApp({ dbPath: DB_PATH });
const { server, ready, close } = app;

try {
  const db = await ready;
  console.log(
    db.driver === 'postgres'
      ? 'Banco de dados: PostgreSQL (DATABASE_URL)'
      : `Banco de dados: SQLite local (${DB_PATH})`
  );
} catch (err) {
  console.error('[server] falha ao inicializar o banco de dados:', err.message);
  process.exit(1);
}

server.listen(PORT, HOST, () => {
  console.log(`Cardápio Digital NFC rodando em http://localhost:${PORT}`);
  console.log(`Painel da Cozinha & Tags NFC: http://localhost:${PORT}/painel`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    await close();
    process.exit(0);
  });
}
