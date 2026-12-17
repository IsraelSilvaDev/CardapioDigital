import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const DB_PATH = process.env.DB_PATH || path.resolve(__dirname, '../data/cardapio.db');

const { server, close } = createApp({ dbPath: DB_PATH });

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
