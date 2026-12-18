# Deploy: Vercel + Supabase PostgreSQL

Guia operacional completo para publicar o Cardápio Digital NFC em produção. Para o histórico técnico da migração (SSE → polling, SQLite → PostgreSQL, Vercel), veja [Alterações](ALTERACOES.md).

> **Vai fazer uma alteração agora?** Consulte o passo a passo prático [Desenvolvimento local → homologação → produção](FLUXO-DEV-HOMO-PROD.md), com comandos copiáveis, checklist de validação e erros comuns.

## 0. Status atual (produção e homologação)

**Produção** — deploy realizado em **18/12/2026**:

| Item | Valor |
| --- | --- |
| URL de produção | **https://cardapio-digital-nfc.vercel.app** |
| Projeto Vercel | `israelsilva79-s-projects/cardapio-digital-nfc` (`prj_ftz7OiVSzXhOXhLtihx3haB91y0J`) |
| Deployment de produção inicial | `dpl_834rjmfaKBvGsrLcDxT73XKrwgth` (`cardapio-digital-jrh8y2y9t-israelsilva79-s-projects.vercel.app`) |
| Projeto Supabase (produção) | `CardapioDigital` — ref `rphpidwnxtozzunwkynt`, região `sa-east-1` (São Paulo) |
| Conexão do banco de produção | Transaction pooler: `aws-0-sa-east-1.pooler.supabase.com:6543/postgres` (usuário `postgres.rphpidwnxtozzunwkynt`) |
| Variáveis na Vercel | `DATABASE_URL`: **Production** → Supabase de produção; **Preview/Development** → Supabase de homologação (`CardapioDigital-homo`). Valores salvos como Sensitive em Production/Preview |
| Variáveis locais | `.env.local` (produção) e `.env.homo.local` (homologação), ambos ignorados pelo Git e com permissão `600` |
| Schema/seed | Criados automaticamente na primeira conexão; 5 categorias, 12 itens, 6 mesas e configurações padrão |
| Estado dos dados após validação inicial (15:09 UTC) | Limpo para o seed inicial: 0 pedidos, 0 chamados, 0 feedback; sequência `order_number_seq` em 101 (próximo pedido = 101). A partir daí a produção passou a receber uso real. |
| Deploy | `vercel --prod --yes` a partir deste repositório (o Git remoto usa o alias SSH `github-personal`, então o deploy automático por push não foi vinculado) |

Validações executadas em produção em 18/12/2026:

- `GET /api/health` → `200`, `{"ok":true,"driver":"postgres",...}`, `Cache-Control: no-store`.
- `GET /` (`200`), `/mesa/05` (`200`), `/painel` (`200`), `/admin` (`200`), assets CSS/JS (`200`, MIME corretos).
- `GET /api/events` → `410` (SSE desativado, polling em uso).
- Leituras: `/api/menu`, `/api/orders?status=all`, `/api/service-calls?status=pending`, `/api/tables/overview`, `/api/metrics`, `/api/tables/05/tab` → `200`.
- Fluxo completo via API em produção: pausa/reabertura do estabelecimento (`409` ao pedir pausado), pedido #101 com modificadores/observações/alergia e totais calculados no servidor, transição de status, chamado de garçom + resolução, pedido de conta com divisão, fechamento de mesa, feedback + métricas, CRUD de item com disponibilidade e CRUD de mesa, restauração das configurações e query string no rewrite da API (`?status=delivered&table=05`). Todos passaram (`PRODUCTION_FLOW_OK`).
- Após o teste funcional, as tabelas transacionais foram limpas e a sequência reiniciada para 101; o cardápio/seed foi conferido novamente (12 itens, 6 mesas, métricas zeradas).
- `npm test` local: **14/14** testes passando.

**Homologação** — branch `homo`, criada em 18/12/2026:

| Item | Valor |
| --- | --- |
| URL de homologação | **https://cardapio-digital-nfc-homo.vercel.app** (alias fixo do Preview) |
| Branch | `homo` — toda alteração nasce aqui; `main` só recebe merge após validação |
| Deployment de homologação inicial | `dpl_A2rFUCv7LQWZCfRsk4n9MofJ5jZR` (`cardapio-digital-i2onfb4l1-israelsilva79-s-projects.vercel.app`) |
| Projeto Supabase (homologação) | `CardapioDigital-homo` — ref `tpyagqchzpjjjdobadol`, região `sa-east-1` (São Paulo) |
| Conexão do banco de homologação | Transaction pooler: `aws-0-sa-east-1.pooler.supabase.com:6543/postgres` (usuário `postgres.tpyagqchzpjjjdobadol`) |
| Variável local | `.env.homo.local` (ignorado pelo Git, permissão `600`) |
| Schema/seed | Criados automaticamente na primeira conexão (mesmo seed: 5 categorias, 12 itens, 6 mesas) |
| Deploy | `vercel deploy --yes` na branch `homo` + `vercel alias set <deployment-url> cardapio-digital-nfc-homo.vercel.app` |
| Proteção SSO | `ssoProtection` desabilitado no projeto (`vercel project protection disable cardapio-digital-nfc --sso`) para o alias de homologação abrir sem login Vercel; a aplicação segue sem autenticação própria |

Validações executadas em homologação em 18/12/2026:

- `GET /api/health` → `200`, `{"ok":true,"driver":"postgres",...}`, `Cache-Control: no-store`.
- Páginas `/`, `/mesa/05`, `/painel`, `/admin` → `200`; CSS/JS (`/styles/customer.css`, `/js/customer.js`, `/js/qr-svg.js`) → `200` com MIME correto.
- `GET /api/events` → `410`; leituras de cardápio, pedidos, chamados, visão de mesas, métricas e comanda → `200`.
- Fluxo completo via API em homologação (`HOMO_FLOW_OK`): pausa/reabertura do estabelecimento, pedido #101 com modificadores/observações/alergia, transição de status, chamado de garçom + resolução, pedido de conta com divisão, fechamento de mesa, feedback + métricas, CRUD de item com disponibilidade, CRUD de mesa e query string no rewrite.
- Após os testes, as tabelas transacionais de homologação foram limpas e a sequência reiniciada para 101; o banco de produção não foi alterado pelos testes de homologação.
- `npm test` local: **14/14** testes passando.

## 0.1 Fluxo obrigatório: homologação (`homo`) → produção (`main`)

Nenhuma alteração vai direto para produção. O ciclo é sempre: **local (`homo`) → homologação → validação → produção (`main`)**. Para o passo a passo copiável do dia a dia (incluindo como rodar local sem tocar no banco de produção), consulte [FLUXO-DEV-HOMO-PROD.md](FLUXO-DEV-HOMO-PROD.md).

1. Atualize a branch de homologação:
   ```bash
   git checkout homo
   git pull --ff-only
   ```
   (Se a `homo` não existir no clone: `git checkout -b homo origin/homo`.)
2. Implemente a alteração, rode os testes locais (`npm test`), faça commit na `homo` e envie:
   ```bash
   git push origin homo
   ```
3. Publique o Preview da `homo` (sem `--prod`) e atualize o alias fixo de homologação com a URL do deployment retornada:
   ```bash
   export PATH="$HOME/.npm-global/bin:$PATH"
   vercel deploy --yes
   vercel alias set <deployment-url> cardapio-digital-nfc-homo.vercel.app
   ```
4. Valide em **https://cardapio-digital-nfc-homo.vercel.app** pelo menos:
   - `GET /api/health` → `200` com `"driver":"postgres"` e `Cache-Control: no-store`;
   - `GET /api/menu` → seed/cardápio esperado;
   - `/`, `/mesa/05`, `/painel`, `/admin` → `200` e assets com MIME correto;
   - `GET /api/events` → `410`;
   - fluxo de pedido (com modificadores/observações), transição de status, chamado, conta/fechamento, feedback/métricas e CRUDs.
5. Só então promova para produção:
   ```bash
   git checkout main
   git merge --no-ff homo
   git push origin main
   vercel --prod --yes
   ```
6. Rode o smoke test em **https://cardapio-digital-nfc.vercel.app** (`/api/health`, `/api/menu`, páginas principais e um pedido de teste).

> **Importante:** o projeto não está vinculado à integração GitHub da Vercel (o remoto usa o alias SSH `github-personal`), então `git push` não dispara deploy automático. O deploy é feito pelo CLI: Preview sem `--prod`, produção com `--prod`. O alias de homologação deve ser re-apontado (`vercel alias set`) após cada novo Preview. Mudanças de documentação também entram pela `homo`.

## 1. Visão do deploy

```text
Navegador (celular NFC/QR ou painel)
        │ HTTPS
        ▼
Vercel CDN (public/: HTML, CSS, JS)
        │
        ├── /api/*  ──rewrite──▶ api/index.js (Serverless Function Node.js)
        │                              │
        │                              └── src/app.js + src/db.js (pg Pool, SSL)
        │                                          │
        │                                          ▼
        │                              Supabase PostgreSQL (Transaction pooler :6543)
        │
        └── /, /mesa/:codigo, /painel, /admin ──rewrite──▶ public/*.html
```

- **Estáticos:** `public/` (HTML, CSS, JS e SVG), servidos pela CDN da Vercel.
- **API:** função serverless `api/index.js`, com `maxDuration: 30` segundos.
- **Banco:** PostgreSQL gerenciado no Supabase, acessado por `DATABASE_URL` (Transaction pooler, porta `6543`, `sslmode=require`).
- **Atualizações:** polling no front-end (cliente ≈5 s, painel ≈3 s). Não há SSE nem conexões persistentes.
- **Segredos:** somente em variáveis de ambiente da Vercel e em `.env.local` (local, ignorado pelo Git).

## 2. Pré-requisitos

- Conta no [Supabase](https://supabase.com) (projeto novo ou existente).
- Conta na [Vercel](https://vercel.com) autenticada no CLI (`vercel login`) ou repositório conectado pelo dashboard.
- Node.js 22+ e dependências instaladas localmente:

  ```bash
  export PATH="$HOME/.nvm/versions/node/v22.23.3/bin:$PATH"
  npm install
  ```

- Vercel CLI instalado e disponível:

  ```bash
  export PATH="$HOME/.npm-global/bin:$PATH"
  vercel --version
  ```

## 3. Criar e preparar o banco no Supabase

1. No dashboard do Supabase, clique em **New project**.
   - Nome sugerido: `CardapioDigital`.
   - Região sugerida: **South America (São Paulo)** (`sa-east-1`), próxima aos usuários.
   - Defina uma senha forte para o usuário `postgres` e guarde-a em local seguro.
2. Aguarde o provisionamento do projeto.
3. Abra **Connect** (ou **Project Settings → Database**) e copie a URI do **Transaction pooler**:
   - Host no formato `aws-0-sa-east-1.pooler.supabase.com`, porta **`6543`**.
   - Formato:
     ```text
     postgresql://postgres.<project-ref>:<senha>@aws-0-sa-east-1.pooler.supabase.com:6543/postgres?sslmode=require
     ```
   - **Não use** a porta `5432` (session pooler/direct) na Vercel: em serverless, o pooler de transação evita esgotar conexões.
   - Se a senha contiver caracteres especiais (`@`, `#`, `/`, `:` etc.), faça URL-encode na URI (ou use uma senha alfanumérica).
4. *(Recomendado)* Aplique o schema no **SQL Editor** do Supabase:
   - Abra `supabase/schema.sql` no repositório, copie o conteúdo e execute no SQL Editor.
   - O script é idempotente (`CREATE TABLE IF NOT EXISTS`, `CREATE SEQUENCE IF NOT EXISTS`, índices). Pode ser reaplicado com segurança.
   - O seed inicial (configurações, 5 categorias, 12 itens e 6 mesas) é feito pela aplicação na primeira inicialização, somente em tabelas vazias. Se o schema for criado apenas pela aplicação, isso também funciona na primeira conexão.
5. **Backup/PITR:** confira se o backup automático do plano do Supabase está habilitado. Em produção, não há banco local — a fonte de verdade é o Supabase.

> **Nunca** comite a URI com senha, nem a cole em conversas/chats/commits. Use `.env.local` localmente e variáveis de ambiente da Vercel em produção.

## 4. Configurar e validar localmente contra o PostgreSQL

1. Crie o arquivo local de segredos a partir do modelo:
   ```bash
   cp .env.example .env.local
   ```
2. Edite `.env.local` e preencha `DATABASE_URL` com a URI do Transaction pooler copiada no passo 3:
   ```dotenv
   DATABASE_URL=postgresql://postgres.<project-ref>:<senha>@aws-0-sa-east-1.pooler.supabase.com:6543/postgres?sslmode=require
   ```
   O arquivo `.env.local` está no `.gitignore`. `src/server.js` carrega `.env.local` (e depois `.env`) sem sobrescrever variáveis já existentes no ambiente.
   - Para trabalhar contra o banco de **homologação** sem alterar `.env.local`, crie `.env.homo.local` (também ignorado pelo Git, permissão `600`) com a URI do Supabase `CardapioDigital-homo` e exporte a variável ao subir o servidor:
     ```bash
     export DATABASE_URL="$(grep '^DATABASE_URL=' .env.homo.local | cut -d= -f2-)"
     npm start
     ```
     Variáveis já exportadas no shell têm precedência sobre `.env.local`.
3. Inicie a aplicação:
   ```bash
   npm start
   ```
   A saída esperada inclui:
   ```text
   Banco de dados: PostgreSQL (DATABASE_URL)
   Cardápio Digital NFC rodando em http://localhost:3000
   ```
4. Valide o driver e o seed:
   ```bash
   curl -s http://localhost:3000/api/health
   # {"ok":true,"driver":"postgres","timestamp":"..."}

   curl -s http://localhost:3000/api/menu | head -c 300
   # deve conter settings, categories, items e tables semeados
   ```
5. *(Opcional)* Rode a suíte automatizada (sempre usa SQLite temporário e não toca no Supabase):
   ```bash
   npm test
   ```

## 5. Publicar na Vercel

### Opção A — CLI (recomendada para este repositório)

1. Autentique-se:
   ```bash
   export PATH="$HOME/.npm-global/bin:$PATH"
   vercel login
   ```
   Em ambiente remoto/headless, o CLI exibe uma URL `https://vercel.com/oauth/device?user_code=...`; abra no navegador, autorize e aguarde `Congratulations! You are now logged in.` no terminal.
2. Confirme o usuário e vincule a pasta ao projeto:
   ```bash
   vercel whoami
   vercel link
   ```
   - Crie um projeto novo (nome sugerido `cardapio-digital-nfc`) ou vincule a um projeto existente.
   - Se perguntado sobre o diretório raiz, mantenha `./`.
3. Configure as variáveis de ambiente **separando produção de homologação** (nunca comite os segredos):
   - **Production** → URI do Supabase de produção (`CardapioDigital`).
   - **Preview** e **Development** → URI do Supabase de homologação (`CardapioDigital-homo`).
   ```bash
   # leia a URI do arquivo local sem imprimi-la no terminal
   PROD_URL="$(grep '^DATABASE_URL=' .env.local | cut -d= -f2-)"
   HOMO_URL="$(grep '^DATABASE_URL=' .env.homo.local | cut -d= -f2-)"

   printf '%s\n' "$PROD_URL" | vercel env add DATABASE_URL production --sensitive --force --yes
   printf '%s\n' "$HOMO_URL" | vercel env add DATABASE_URL preview --sensitive --force --yes
   printf '%s\n' "$HOMO_URL" | vercel env add DATABASE_URL development --no-sensitive --force --yes
   ```
   Use `--force` para sobrescrever uma variável já existente. Também é possível configurar em **Vercel → Project → Settings → Environment Variables** (confira o ambiente de cada valor).
4. Publique primeiro a **homologação** a partir da branch `homo`:
   ```bash
   git checkout homo
   git push origin homo
   vercel deploy --yes
   vercel alias set <deployment-url> cardapio-digital-nfc-homo.vercel.app
   ```
   O comando sem `--prod` cria um deployment de Preview; o alias fixo aponta para ele.
5. Valide em **https://cardapio-digital-nfc-homo.vercel.app** (checklist da seção 6) antes de promover.
6. Promova para produção (merge da `homo` na `main` + deploy):
   ```bash
   git checkout main
   git merge --no-ff homo
   git push origin main
   vercel --prod --yes
   ```
   O build instala `pg` (`package.json`), publica `public/` como estáticos (`outputDirectory`) e `api/index.js` como Serverless Function, conforme `vercel.json`.
7. Guarde as URLs: produção `https://cardapio-digital-nfc.vercel.app` e homologação `https://cardapio-digital-nfc-homo.vercel.app`.

### Opção B — Integração contínua via GitHub

1. No dashboard da Vercel, escolha **Add New → Project** e importe `https://github.com/IsraelSilvaDev/CardapioDigital`.
2. Framework preset: **Other** (ou sem framework); não defina build command.
3. Em **Environment Variables**, adicione `DATABASE_URL` separadamente: **Production** para o Supabase de produção e **Preview**/**Development** para o Supabase de homologação.
4. Clique em **Deploy**. Configure a branch de produção como `main`; pushes na `homo` geram Preview deployments que podem ser validados pelo alias de homologação.
5. Ainda assim, mantenha o fluxo `homo` → validação → merge na `main`. Com o repositório atual (remoto SSH `github-personal`) a integração não está vinculada, então os deploys são feitos pelo CLI.

## 6. Validar o deploy (homologação e produção)

Valide sempre primeiro a **homologação** (`https://cardapio-digital-nfc-homo.vercel.app`) e, depois do merge/deploy de produção, repita pelo menos os checks rápidos em `https://cardapio-digital-nfc.vercel.app`. Nos exemplos abaixo, `<APP_URL>` é a URL do ambiente sendo validado.

1. **Health check e driver PostgreSQL:**
   ```bash
   curl -sS -i <APP_URL>/api/health
   ```
   Esperado: `HTTP/2 200`, `Cache-Control: no-store` e corpo:
   ```json
   { "ok": true, "driver": "postgres", "timestamp": "..." }
   ```
   Se retornar `500` com `DATABASE_URL não configurada nas variáveis de ambiente da Vercel`, revise o passo 5.3 e faça um novo deploy (variáveis novas só valem após redeploy).
2. **Cardápio semeado:**
   ```bash
   curl -sS <APP_URL>/api/menu
   ```
   Deve retornar `settings`, `categories`, `items` e `tables`. Na primeira chamada, se o schema/seed ainda não existirem, a aplicação cria as tabelas e popula os dados iniciais.
3. **Páginas e rewrites:**
   - `GET <APP_URL>/` → HTML do cardápio do cliente.
   - `GET <APP_URL>/mesa/05` → mesmo HTML (rewrite para `/index.html`).
   - `GET <APP_URL>/painel` e `<APP_URL>/admin` → HTML do painel (rewrite para `/admin.html`).
   - Assets (`/styles/customer.css`, `/js/customer.js`, `/js/qr-svg.js`) → `200` com MIME correto.
4. **API e SSE antigo:**
   - `GET <APP_URL>/api/events` → `410` JSON (`Eventos SSE foram desativados...`).
   - `GET <APP_URL>/api/orders?status=all`, `/api/service-calls?status=pending`, `/api/tables/overview`, `/api/metrics` → `200` JSON.
5. **Fluxo funcional completo (dois navegadores):**
   - Abra `<APP_URL>/mesa/05` em uma aba (cliente) e `<APP_URL>/painel` em outra (painel).
   - Faça um pedido com observação de item e observação geral; em até ~3 s o pedido aparece no painel com toast/chime.
   - Avance o status no painel (Recebido → Preparando → Pronto → Entregue); em até ~5 s o cliente mostra o toast e atualiza a comanda.
   - Envie um chamado de garçom; o painel alerta em ~3 s; clique em atender e confira o toast no cliente em ~5 s.
   - Peça a conta, feche a mesa em **Mesas & Comandas** e confirme que o cliente mostra a conta encerrada e a mesa fica livre no painel.
   - Envie uma avaliação e confira as métricas no painel.
   - Altere a disponibilidade de um item no painel (Cardápio) e confira a atualização no cliente em até ~5 s.
   - Confira em `/painel` que o indicador do topo exibe **Conectado**; ao esconder a aba e voltar, o polling retoma imediatamente.
6. **Persistência:** faça um pedido, aguarde alguns segundos e recarregue as páginas. Os dados devem permanecer (estão no Supabase). Um novo deploy não afeta os dados.
7. **Logs:** acompanhe execuções e erros em **Vercel → Project → Logs** ou:
   ```bash
   vercel logs <deployment-url>
   ```

## 7. Domínio próprio e HTTPS

1. Em **Vercel → Project → Settings → Domains**, adicione o domínio (ex.: `cardapio.seurestaurante.com.br`).
2. Configure o DNS conforme indicado pela Vercel (CNAME para `cname.vercel-dns.com` ou registros A/ALIAS para apex).
3. A Vercel emite e renova o certificado TLS automaticamente; HTTPS é obrigatório para Web NFC.
4. No painel (`/painel` → **Tags NFC & QR**), ajuste o campo **URL base do cardápio** para o domínio público antes de copiar URLs/gerar QR Codes/imprimir plaquinhas. Esse campo não é persistido no banco; ele volta à origem da página ao recarregar.

## 8. Operação, atualizações e rollback

- **Atualizar cardápio/configurações:** tudo pelo painel; sem redeploy. Clientes veem em até ~5 s.
- **Atualizar código (fluxo obrigatório):** altere e commite na `homo` → `git push origin homo` → `vercel deploy --yes` → `vercel alias set <deployment-url> cardapio-digital-nfc-homo.vercel.app` → valide a homologação → `git checkout main && git merge --no-ff homo && git push origin main` → `vercel --prod --yes` → smoke test em produção.
  ```bash
  # na branch homo
  git push origin homo
  vercel deploy --yes
  vercel alias set <deployment-url> cardapio-digital-nfc-homo.vercel.app

  # após validar a homologação
  git checkout main
  git merge --no-ff homo
  git push origin main
  vercel --prod --yes
  ```
- **Alterar `DATABASE_URL`:** atualize o valor no ambiente correspondente em **Settings → Environment Variables** (Production = banco de produção; Preview/Development = banco de homologação) e faça um novo deploy no ambiente afetado. Variáveis novas/alteradas só valem após redeploy.
- **Reapontar a homologação:** cada `vercel deploy --yes` gera uma URL nova de Preview; rode `vercel alias set <deployment-url> cardapio-digital-nfc-homo.vercel.app` para atualizar o alias fixo. Para listar deployments: `vercel ls`.
- **Rollback de código:** no dashboard da Vercel, abra **Deployments**, escolha o deploy anterior e clique em **Promote to Production** (ou `vercel rollback`). O banco no Supabase não é revertido por rollback de código.
- **Backup do banco:** use os backups/PITR do Supabase ou:
  ```bash
  pg_dump "postgresql://postgres:<senha>@db.<project-ref>.supabase.co:5432/postgres?sslmode=require" > backup.sql
  ```
  (Para dump, prefira conexão direta/session; não use a URI com senha em histórico compartilhado.)
- **Rotacionar senha do banco:** gere nova senha no Supabase, atualize `DATABASE_URL` em `.env.local` e na Vercel e faça redeploy.
- **Resetar dados de demonstração:** no SQL Editor do Supabase, limpe/trunque as tabelas (ou recrie o schema com `supabase/schema.sql`); na próxima inicialização o seed repopula tabelas vazias.

## 9. Solução de problemas

| Sintoma | Causa provável / solução |
| --- | --- |
| `500` `DATABASE_URL não configurada nas variáveis de ambiente da Vercel` | Variável ausente no ambiente certo (Production/Preview) ou deploy anterior à configuração. Cadastre e rode o deploy novamente no ambiente. |
| `/api/health` retorna `"driver": "sqlite"` em produção | Não deve ocorrer com `api/index.js` (que exige `DATABASE_URL`). Verifique se está acessando o deploy correto e se a URL da API chega à função. |
| URL de homologação retorna `302` para `vercel.com/sso-api` ("Protected by Vercel Authentication") | Deployment Protection/SSO ativo em Preview. Desative a proteção SSO do projeto: `vercel project protection disable cardapio-digital-nfc --sso --non-interactive` (ou acesse via `vercel curl`/dashboard). |
| `git push` não dispara deploy | O projeto não está vinculado à integração GitHub (remoto via SSH `github-personal`). Publique pelo CLI (`vercel deploy --yes` ou `vercel --prod --yes`) ou configure a integração no dashboard. |
| Dados de homologação aparecendo em produção (ou vice-versa) | `DATABASE_URL` de Preview/Development apontando para o banco errado. Confira `vercel env ls` e recadastre Preview/Development com o Supabase `CardapioDigital-homo` e Production com `CardapioDigital`; refaça o deploy. |
| Alias de homologação continua em um deployment antigo | Após cada `vercel deploy --yes`, rode `vercel alias set <deployment-url> cardapio-digital-nfc-homo.vercel.app`. |
| `500` / `self-signed certificate` na homologação | Mesma causa do SSL do pooler; confirme que o deploy está usando a versão atual de `src/db.js` (que normaliza `sslmode` e define `ssl` no Pool) e a URI com porta `6543`.
| Erro `self-signed certificate in certificate chain` ao conectar no Supabase | O `pg` atual trata `sslmode=require` da URI como verificação estrita. `src/db.js` já remove o `sslmode` da URI e configura `ssl: { rejectUnauthorized: false }` explicitamente no Pool para hosts remotos. Se alterar a conexão, mantenha esse tratamento. |
| `too many connections` / conexões esgotadas | Verifique se a URI usa o **Transaction pooler** (`:6543`), não a conexão direta (`:5432`). O pool da função usa no máximo 5 conexões por instância. |
| `prepared statement ... already exists` | O Transaction pooler não suporta prepared statements nomeados; o projeto usa `pg` com queries parametrizadas sem nome (compatível). Evite adicionar `name` em `client.query`. |
| `404` em `/api/...` | Confirme que `api/index.js` e `vercel.json` estão no deploy e que o rewrite `/api/:path*` → `/api?__path=:path*` está ativo. Teste `/api/health`. |
| `404` em `/mesa/05`, `/painel` ou `/admin` | Confirme os rewrites de página em `vercel.json` e `outputDirectory: "public"`. |
| `410` em `/api/events` | Comportamento esperado: SSE foi desativado; o front-end usa polling. |
| Requisições `POST/PUT/PATCH` chegam sem corpo na Vercel | O handler lê `req.body` pré-parseado pela Vercel e também aceita stream/Buffer/string; verifique se o `Content-Type: application/json` está sendo enviado pelo cliente. |
| Painel mostra "Reconectando..." | Falha temporária de rede ou API indisponível; o ciclo de polling seguinte restaura "Conectado". Verifique `/api/health` e logs da função. |
| Cardinalidade/numeração de pedidos | PostgreSQL usa `order_number_seq` (inicia em 101). Rollbacks podem gerar lacunas, mas nunca duplicatas; a inicialização sincroniza a sequência com o maior `order_number` existente. |
| Dados antigos do SQLite local ausentes em produção | Não há migração automática SQLite → PostgreSQL. Exporte/importe manualmente se precisar preservar dados locais; o seed só popula tabelas vazias. |
| Web NFC não grava | Requer Chrome Android em HTTPS (a Vercel fornece HTTPS). Use NFC Tools ou QR Code como alternativa. |

## 10. Segurança e limitações de produção

- **Sem autenticação:** `/painel`, `/admin` e todas as rotas `/api/*` são públicas. Antes de divulgar o link aos clientes, proteja o painel/rotas administrativas (ex.: autenticação na aplicação, Vercel Deployment Protection ou proxy com auth). O cardápio do cliente e as rotas usadas por ele precisam continuar acessíveis.
- **Sem rate limiting/CSRF:** reforce na plataforma/proxy se necessário.
- **Segredos:** nunca comite `.env.local` nem `.env.homo.local`; não exponha `DATABASE_URL` no front-end (apenas a função serverless a lê). Use valores separados por ambiente e rotacione se houver suspeita de vazamento.
- **Homologação:** o alias `cardapio-digital-nfc-homo.vercel.app` é público (SSO desabilitado para permitir validação sem login Vercel) e usa banco separado `CardapioDigital-homo`. Os dados de homologação são descartáveis; não use o link de homologação para divulgação a clientes.
- **Custo/limites:** chamadas de polling geram tráfego contínuo na função e no banco (≈1 chamada a cada 3 s por painel aberto e ≈1 a cada 5 s por cliente) em produção e em qualquer Preview aberto. Monitore uso no dashboard da Vercel/Supabase.
