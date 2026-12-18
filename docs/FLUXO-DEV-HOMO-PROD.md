# Guia prático: alteração local → homologação → produção

Passo a passo para o dia a dia: **desenvolver e testar localmente na branch `homo`**, enviar para a **homologação** (`https://cardapio-digital-nfc-homo.vercel.app`), validar e só então promover para **produção** (`https://cardapio-digital-nfc.vercel.app`).

```text
┌──────────────────────────┐
│ 1. Local (branch homo)   │  editar, testar, npm test, commit
└────────────┬─────────────┘
             │ git push origin homo
             ▼
┌──────────────────────────┐
│ 2. Homologação (Preview) │  vercel deploy --yes + alias homo
│    banco CardapioDigital-homo │  validar URL e fluxos
└────────────┬─────────────┘
             │ aprovado? não → corrigir na homo e repetir
             ▼ sim
┌──────────────────────────┐
│ 3. Produção (main)       │  merge --no-ff homo → main
│    banco CardapioDigital │  vercel --prod --yes + smoke test
└──────────────────────────┘
```

## URLs e ambientes

| Ambiente | URL | Branch | Banco (Supabase) | `DATABASE_URL` na Vercel |
| --- | --- | --- | --- | --- |
| Local (SQLite) | `http://localhost:3000` | `homo` | `data/cardapio.db` | — (não usa) |
| Local (homologação) | `http://localhost:3000` | `homo` | `CardapioDigital-homo` | `.env.homo.local` |
| Homologação | https://cardapio-digital-nfc-homo.vercel.app | `homo` (Preview) | `CardapioDigital-homo` | ambiente **Preview** |
| Produção | https://cardapio-digital-nfc.vercel.app | `main` (Production) | `CardapioDigital` | ambiente **Production** |

- `.env.local` (produção) e `.env.homo.local` (homologação) são **ignorados pelo Git** e têm permissão `600`. Nunca comite senhas/URIs nem cole segredos no chat/commits.
- O projeto **não está vinculado à integração GitHub da Vercel** (remoto SSH `github-personal`): `git push` não faz deploy. O deploy é sempre pelo CLI.
- O alias de homologação é fixo; cada `vercel deploy --yes` gera uma URL nova de Preview que precisa ser apontada para o alias com `vercel alias set`.

## 0. Preparar o terminal (uma vez por sessão)

```bash
cd /caminho/do/CardapioDigital

export PATH="$HOME/.nvm/versions/node/v22.23.3/bin:$PATH"
export PATH="$HOME/.npm-global/bin:$PATH"

npm install          # se ainda não instalou
vercel whoami        # se expirar: vercel login
git checkout homo
git pull --ff-only
```

Se a branch `homo` ainda não existir no seu clone:

```bash
git fetch origin
git checkout -b homo origin/homo
```

## 1. Desenvolver e testar localmente (branch `homo`)

Toda alteração começa e é commitada na `homo`.

### 1.1 Escolher contra qual banco rodar localmente

**a) SQLite local (rápido e isolado — recomendado para desenvolver UI/regras):**

> Atenção: se existir `.env.local` na raiz, `npm start` sozinho carrega a `DATABASE_URL` de produção. Para forçar o SQLite local, exporte `DATABASE_URL` vazio no comando:

```bash
DATABASE_URL= PORT=3000 npm start
# saída esperada: Banco de dados: SQLite local (.../data/cardapio.db)
```

**b) PostgreSQL de homologação (para testar contra o banco real de homologação):**

```bash
export DATABASE_URL="$(grep '^DATABASE_URL=' .env.homo.local | cut -d= -f2-)"
PORT=3000 npm start
# saída esperada: Banco de dados: PostgreSQL (DATABASE_URL)
# ao terminar: unset DATABASE_URL
```

> **Nunca** rode testes locais contra o banco de produção. Se precisar da URI de produção, ela fica só em `.env.local` e é usada pela Vercel em Production.

### 1.2 Editar, rodar e validar

- Acesse `http://localhost:3000/mesa/05` (cliente) e `http://localhost:3000/painel` (painel).
- Health check local: `curl -s http://localhost:3000/api/health` (`driver` será `"sqlite"` ou `"postgres"`).
- Rode a suíte automatizada (sempre usa SQLite temporário e não toca em nenhum banco remoto):

```bash
npm test
# esperado: # pass 14 (ou mais, conforme novos testes)
```

- Se mexer em schema/consultas, valide também contra o PostgreSQL de homologação localmente (opção `b` acima).

### 1.3 Commitar na `homo`

```bash
git status
git diff
git add <arquivos alterados>
git commit -m "Descricao curta da alteracao"
```

Mudanças de documentação (`README.md`, `docs/*.md`) também entram pela `homo`.

## 2. Enviar para homologação

Com o commit feito na `homo`:

```bash
git push origin homo

# cria um deployment de Preview (NÃO use --prod aqui)
vercel deploy --yes
```

O comando imprime a URL do Preview, por exemplo:

```text
Preview  https://cardapio-digital-xxxxxxxx-israelsilva79-s-projects.vercel.app
```

Aponte o alias fixo de homologação para essa URL (use a URL retornada no passo anterior):

```bash
vercel alias set https://cardapio-digital-xxxxxxxx-israelsilva79-s-projects.vercel.app cardapio-digital-nfc-homo.vercel.app
```

Se precisar consultar o último deployment depois:

```bash
vercel ls
```

## 3. Validar em homologação (obrigatório antes de produção)

Abra **https://cardapio-digital-nfc-homo.vercel.app** (ou use `curl`) e confira:

```bash
HOMO=https://cardapio-digital-nfc-homo.vercel.app

curl -sS "$HOMO/api/health"
# esperado: {"ok":true,"driver":"postgres",...} e Cache-Control: no-store

curl -sS "$HOMO/api/menu" | head -c 300
# esperado: settings, categories, items e tables

# páginas e assets devem retornar 200
for p in / /mesa/05 /painel /admin /styles/customer.css /js/customer.js; do
  printf '%-24s ' "$p"
  curl -sS -o /dev/null -w '%{http_code} %{content_type}\n' "$HOMO$p"
done

# SSE antigo deve responder 410
curl -sS -o /dev/null -w 'events=%{http_code}\n' "$HOMO/api/events"
```

Checklist manual mínimo:

- [ ] `GET /api/health` retorna `200`, `driver: "postgres"` e `Cache-Control: no-store`.
- [ ] `GET /api/menu` retorna o cardápio semeado (5 categorias, 12 itens, 6 mesas).
- [ ] `/`, `/mesa/05`, `/painel`, `/admin` e assets (CSS/JS) retornam `200` com MIME correto.
- [ ] `GET /api/events` retorna `410` (SSE desativado; polling em uso).
- [ ] A funcionalidade alterada foi exercitada em homologação (fluxo de pedido/chamado/conta/feedback/CRUD conforme a mudança).
- [ ] `npm test` passou localmente.
- [ ] Se aplicável, a limpeza de dados de teste em homologação foi feita (o banco de homologação é descartável e separado da produção).

Se algo falhar: corrija na `homo`, rode `npm test`, commit, `git push origin homo`, `vercel deploy --yes`, atualize o alias e valide de novo. **Não promova para produção com falha pendente.**

Logs de um deployment de homologação:

```bash
vercel logs <deployment-url>
# ou no dashboard: Vercel → Projeto → Logs (aba Preview)
```

## 4. Promover para produção (somente após homologação aprovada)

```bash
git checkout main
git pull --ff-only
git merge --no-ff homo
git push origin main

vercel --prod --yes
```

O comando aponta o alias de produção `https://cardapio-digital-nfc.vercel.app` para o novo deployment.

### Smoke test pós-deploy de produção

```bash
PROD=https://cardapio-digital-nfc.vercel.app

curl -sS -D - "$PROD/api/health" -o /dev/null | grep -iE 'HTTP/|cache-control'
curl -sS "$PROD/api/health"          # driver: "postgres"
curl -sS "$PROD/api/menu" | head -c 200
curl -sS -o /dev/null -w 'events=%{http_code}\n' "$PROD/api/events"   # 410
for p in / /mesa/05 /painel /admin; do
  printf '%-12s ' "$p"; curl -sS -o /dev/null -w '%{http_code}\n' "$PROD$p"
done
```

Depois, valide rapidamente no navegador a funcionalidade que foi alterada e confira `/api/metrics` para sanity check dos dados de produção.

### Sincronizar a `homo` com a `main`

```bash
git checkout homo
git merge --ff-only main
git push origin homo
```

## 5. Se precisar desfazer um deploy de produção

- **Código:** no dashboard da Vercel, abra **Deployments**, escolha o deployment de produção anterior e clique em **Promote to Production** (ou use `vercel rollback`).
- **Banco:** rollback de código **não** reverte schema/dados no Supabase. Se a alteração envolveu migração de schema, corrija com uma nova alteração na `homo` (ou restaure um backup/PITR do Supabase, se necessário).
- **Homologação:** se o alias ficar em deployment antigo, rode novamente `vercel alias set <deployment-url> cardapio-digital-nfc-homo.vercel.app`. Se um Preview retornar `302` para login da Vercel, reaplique `vercel project protection disable cardapio-digital-nfc --sso --non-interactive`.

## 6. Resumo em 6 comandos

```bash
# 1) local, na homo
git checkout homo && git pull --ff-only
DATABASE_URL= npm start          # ou exporte DATABASE_URL de .env.homo.local
npm test

# 2) commitar na homo
git add . && git commit -m "minha alteracao" && git push origin homo

# 3) homologação
vercel deploy --yes
vercel alias set <deployment-url> cardapio-digital-nfc-homo.vercel.app
# validar https://cardapio-digital-nfc-homo.vercel.app

# 4) produção (só depois de validar)
git checkout main && git pull --ff-only
git merge --no-ff homo && git push origin main
vercel --prod --yes
# smoke test em https://cardapio-digital-nfc.vercel.app

# 5) sincronizar homo
git checkout homo && git merge --ff-only main && git push origin homo
```

## 7. Erros comuns

| Sintoma | Causa / o que fazer |
| --- | --- |
| `npm start` local conectou no banco de produção | `.env.local` foi carregado automaticamente. Use `DATABASE_URL= npm start` (SQLite) ou exporte a URI de `.env.homo.local` (homologação). |
| `git push` não atualizou o site | O projeto não tem integração GitHub na Vercel. Rode `vercel deploy --yes` (homologação) ou `vercel --prod --yes` (produção). |
| Alias de homologação mostra versão antiga | Rode `vercel alias set <deployment-url> cardapio-digital-nfc-homo.vercel.app` com a URL do Preview novo. |
| URL de homologação redireciona (`302`) para `vercel.com/sso-api` | Rode `vercel project protection disable cardapio-digital-nfc --sso --non-interactive`. |
| `/api/health` na Vercel retorna `500` ou `"driver":"sqlite"` | Confira se a `DATABASE_URL` existe no ambiente correto (Production = produção; Preview/Development = homologação) e refaça o deploy. |
| Dados de homologação apareceram em produção (ou vice-versa) | `DATABASE_URL` do ambiente está apontando para o banco errado. Confira em **Vercel → Settings → Environment Variables** e recadastre (Production → `CardapioDigital`; Preview/Development → `CardapioDigital-homo`). |
| Erro de SSL `self-signed certificate in certificate chain` | Use a URI do Transaction pooler (porta `6543`, `sslmode=require`) e mantenha o tratamento de SSL de `src/db.js` (commit `444d413`). |
| `vercel` pede login | Rode `vercel login` e conclua o fluxo no navegador. |

## Referências

- [Deploy: Vercel + Supabase](DEPLOY.md) — criação de projetos, variáveis de ambiente, domínio, rollback e troubleshooting detalhado.
- [Alterações](ALTERACOES.md) — histórico técnico da migração para Vercel + Supabase e polling.
