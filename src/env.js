import fs from 'node:fs';
import path from 'node:path';

/**
 * Carrega variáveis de `.env.local` e `.env` (nessa ordem) para uso local.
 * Variáveis já presentes no ambiente têm precedência e nunca são sobrescritas.
 * Na Vercel as variáveis vêm do painel do projeto, portanto este arquivo não
 * é necessário em produção.
 */
export function loadLocalEnv(baseDir = process.cwd()) {
  for (const filename of ['.env.local', '.env']) {
    const filePath = path.resolve(baseDir, filename);
    if (!fs.existsSync(filePath)) continue;

    const content = fs.readFileSync(filePath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;

      const eqIndex = line.indexOf('=');
      if (eqIndex <= 0) continue;

      const key = line.slice(0, eqIndex).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
      if (process.env[key] !== undefined) continue;

      let value = line.slice(eqIndex + 1).trim();
      const quoted =
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"));
      if (quoted) {
        value = value.slice(1, -1);
      } else {
        const inlineComment = value.indexOf(' #');
        if (inlineComment >= 0) value = value.slice(0, inlineComment).trim();
      }
      process.env[key] = value;
    }
  }
}
