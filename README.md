# Cardápio Digital Interativo (NFC)

Aplicação web completa para cardápio digital acessado via **tag NFC** ou **QR Code**, com navegação por categorias, detalhes de pratos (ingredientes, alergênicos, opções/adicionais), campos de **observações por item e observação geral**, acompanhamento de pedidos, chamado de garçom, fechamento de conta e painel administrativo para cozinha/balcão, cardápio, mesas e Tags NFC.

**Produção:** https://cardapio-digital-nfc.vercel.app (painel em `/painel`, cliente de teste em `/mesa/05`) — Vercel + Supabase PostgreSQL.

**Homologação:** https://cardapio-digital-nfc-homo.vercel.app (branch `homo`, banco Supabase separado) — toda alteração é validada aqui antes de ir para produção.

**Deploy recomendado:** front-end e API na **Vercel** (Serverless Functions) com banco **PostgreSQL no Supabase**. Para desenvolvimento local, o projeto mantém um adaptador SQLite embutido (`node:sqlite`), sem precisar de Supabase.

O front-end é JavaScript puro (módulos ES, sem framework e sem build). O back-end usa módulos nativos do Node.js + a dependência `pg` para PostgreSQL. A atualização entre clientes e painel é feita por **polling** (≈5 s no cardápio do cliente, ≈3 s no painel, pausado quando a aba está oculta).

## Requisitos

- **Node.js 22 ou superior** (no ambiente local o SQLite usa `node:sqlite`; a Vercel usa um runtime Node.js compatível).
  - No ambiente de desenvolvimento deste projeto, o Node 22 está instalado via nvm:
    ```bash
    nvm use 22
    # ou: export PATH="$HOME/.nvm/versions/node/v22.23.3/bin:$PATH"
    ```
- `npm install` (instala `pg`; não há bundler nem dependências de front-end).
- Para produção: conta **Vercel** (autenticada via `vercel login`) e projeto **Supabase** com a `DATABASE_URL` do Transaction pooler.
- Navegador moderno. Para gravação direta de tags NFC pelo painel: **Chrome para Android em HTTPS**.

## Como iniciar localmente

```bash
npm install
npm start
```

Sem `DATABASE_URL`, o servidor usa o SQLite local em `data/cardapio.db` (criado automaticamente). Saída esperada:

```text
Banco de dados: SQLite local (/.../data/cardapio.db)
Cardápio Digital NFC rodando em http://localhost:3000
Painel da Cozinha & Tags NFC: http://localhost:3000/painel
```

Para usar PostgreSQL/Supabase também em desenvolvimento, crie `.env.local` a partir de `.env.example` com a `DATABASE_URL` (não comite esse arquivo):

```bash
cp .env.example .env.local
# edite .env.local e preencha DATABASE_URL com a connection string do Supabase (porta 6543)
npm start
```

Com `DATABASE_URL` definida, a saída mostra `Banco de dados: PostgreSQL (DATABASE_URL)`.

Acesse:

- **Cardápio do cliente (simulando a tag NFC da Mesa 05):** `http://localhost:3000/mesa/05` ou `http://localhost:3000/?mesa=05`
- **Painel da Cozinha, Cardápio & Tags NFC:** `http://localhost:3000/painel` (ou `/admin`)
- **Health check:** `http://localhost:3000/api/health` (`driver: "sqlite"` ou `"postgres"`)

### Teste rápido pelo celular (mesma rede Wi-Fi)

O servidor local já escuta em `0.0.0.0`. Use o IP local da máquina:

```bash
hostname -I
# ex.: http://192.168.1.50:3000/mesa/05
```

No painel, informe `http://192.168.1.50:3000` como URL base para gerar QR Codes de teste. A gravação NFC pelo navegador (Web NFC) não funciona em HTTP/IP local — exige HTTPS; para teste use o app *NFC Tools* ou o QR Code (em produção na Vercel o HTTPS é automático).

### Variáveis de ambiente

| Variável      | Padrão             | Descrição |
| ------------- | ------------------ | --------- |
| `PORT`        | `3000`             | Porta HTTP (apenas servidor local) |
| `HOST`        | `0.0.0.0`          | Interface de escuta (apenas servidor local) |
| `DB_PATH`     | `data/cardapio.db` | Caminho do SQLite local (usado quando `DATABASE_URL` não está definida) |
| `DATABASE_URL`| —                  | Connection string PostgreSQL/Supabase (porta **6543**, Transaction pooler, com `sslmode=require`). Obrigatória na Vercel. |

Prioridade: `DATABASE_URL` (se definida) → PostgreSQL; caso contrário, SQLite em `DB_PATH`/padrão. Em `.env.local`, variáveis já presentes no ambiente têm precedência.

Exemplos:

```bash
PORT=8080 npm start
DB_PATH=/var/lib/cardapio/cardapio.db npm start
```

Para PostgreSQL local/Supabase:

```bash
DATABASE_URL="postgresql://postgres.<ref>:<senha>@aws-0-sa-east-1.pooler.supabase.com:6543/postgres?sslmode=require" npm start
```

## Fluxo de branches: homologação (`homo`) → produção (`main`)

- **`homo`** é a branch de homologação. Toda alteração (código, configuração ou documentação) deve ser commitada aqui primeiro.
- **`main`** é a branch de produção. Recebe apenas o merge da `homo` depois que a alteração for validada na URL de homologação.

- **Guia passo a passo para consultar na hora de executar:** [docs/FLUXO-DEV-HOMO-PROD.md](docs/FLUXO-DEV-HOMO-PROD.md) — alteração local → homologação → produção, com comandos, checklist e erros comuns.

Fluxo obrigatório:

1. Trabalhe na `homo` (se ela ainda não existir: `git checkout -b homo` a partir da `main`).
2. Publique o Preview da `homo` e aponte o alias fixo de homologação:
   ```bash
   vercel deploy --yes
   vercel alias set <deployment-url> cardapio-digital-nfc-homo.vercel.app
   ```
3. Valide em **https://cardapio-digital-nfc-homo.vercel.app**: `/api/health` com `driver: "postgres"`, `/api/menu`, `/`, `/mesa/05`, `/painel`, `/api/events` → `410` e o fluxo completo de pedido, chamado, conta, feedback e CRUDs.
4. Só depois de aprovado, promova para produção:
   ```bash
   git checkout main
   git merge --no-ff homo
   git push origin main
   vercel --prod --yes
   ```
5. Faça o smoke test final em **https://cardapio-digital-nfc.vercel.app**.

**Bancos isolados:** na Vercel, `DATABASE_URL` de **Production** aponta para o Supabase de produção (`CardapioDigital`); **Preview** e **Development** apontam para o Supabase de homologação (`CardapioDigital-homo`). Localmente, `.env.local` (produção) e `.env.homo.local` (homologação) são ignorados pelo Git — para subir o servidor local contra homologação, exporte a `DATABASE_URL` de `.env.homo.local` antes de `npm start`.

## Deploy na Vercel + Supabase

> **Sempre valide primeiro na branch `homo`** (URL de homologação acima) antes de fazer merge na `main` e `vercel --prod`.

1. **Criar o projeto no Supabase** (ex.: região South America São Paulo) e guardar a senha do banco.
2. **Obter a string de conexão:** no Supabase, abra **Connect** → **Transaction pooler** (porta `6543`) e copie a URI com `?sslmode=require`.
   - Opcional (recomendado): execute `supabase/schema.sql` no **SQL Editor** do Supabase. O script é idempotente e cria tabelas, índices e a sequência `order_number_seq`. A aplicação também cria o schema automaticamente na primeira conexão, caso ainda não exista, e popula os dados iniciais (seed) quando as tabelas estão vazias.
3. **Autenticar e vincular o projeto Vercel** (a partir da raiz do repositório):
   ```bash
   vercel login
   vercel link
   ```
4. **Configurar o segredo na Vercel** (nunca comite a senha nem cole em chats/commits):
   ```bash
   vercel env add DATABASE_URL production
   # repita para preview/development se quiser usar esses ambientes
   ```
   Também é possível configurar em **Vercel → Project → Settings → Environment Variables** ou importar o repositório GitHub em **Add New Project** e cadastrar `DATABASE_URL` por lá.
5. **Publicar:**
   ```bash
   vercel --prod
   ```
   Ou faça `git push` na branch de produção se o projeto estiver conectado ao repositório GitHub. A Vercel instala `pg` e publica `public/` como estáticos + `api/index.js` como função serverless, conforme `vercel.json`.
6. **Validar em produção:**
   - `GET https://<seu-projeto>.vercel.app/api/health` deve retornar `{ "ok": true, "driver": "postgres", ... }`;
   - `GET /api/menu` deve retornar o cardápio semeado;
   - abrir `/painel`, `/mesa/05` e testar um pedido completo.

> **Importante:** a função `api/index.js` exige `DATABASE_URL`. Sem essa variável na Vercel, a API responde `500` com mensagem explícita — SQLite local não é usado em produção porque o filesystem serverless é efêmero/somente leitura.
>
> Guia completo, incluindo criação do projeto Supabase, validação em produção, domínio próprio, rollback e solução de problemas: [docs/DEPLOY.md](docs/DEPLOY.md). Histórico técnico das mudanças: [docs/ALTERACOES.md](docs/ALTERACOES.md).

## Scripts

| Comando       | Descrição                                              |
| ------------- | ------------------------------------------------------ |
| `npm start`   | Inicia o servidor local (PostgreSQL se `DATABASE_URL`, senão SQLite) |
| `npm run dev` | Inicia com `node --watch` (reinicia ao alterar fontes) |
| `npm test`    | Executa a suíte de testes com `node --test`            |

## Funcionalidades

### Cardápio do cliente (`/` e `/mesa/:codigo`)

- Identificação automática da mesa pela URL da tag (`/mesa/05`, `?mesa=05`, `?table=05` ou `?m=05`), com fallback para a última mesa salva no navegador e seleção manual.
- Categorias, busca textual (nome, descrição, ingredientes, tags), filtros rápidos (destaques, selos, disponibilidade), itens em destaque e ilustrações SVG próprias (`food-art.js`).
- Modal de detalhes com preço, tempo de preparo, rendimento, ingredientes, alergênicos, selos, modificadores (obrigatórios, únicos ou múltiplos, com acréscimo de preço), sugestões rápidas de observação, observação livre, sinalização de **alergia/restrição** e quantidade.
- Carrinho persistido em `localStorage`, edição de observações por linha, sugestões de upsell, taxa de serviço opcional, nome do cliente e observação geral.
- Envio do pedido para o painel da cozinha e/ou para o **WhatsApp** (link `wa.me` com mensagem formatada), conforme o modo configurado no painel.
- Acompanhamento automático via polling (≈5 s) das etapas Recebido → Preparando → Pronto → Entregue, comando consolidado da mesa, divisão de conta, escolha de forma de pagamento, pedido de conta e avaliação com estrelas.
- Chamados de atendimento: garçom, água/gelo, talheres/guardanapos e dúvidas.
- Atualização do cardápio, configurações e disponibilidade em até ~5 s quando o painel altera itens, categorias ou configurações (o polling pausa quando a aba está oculta e atualiza imediatamente ao voltar).

### Painel (`/painel`)

- **Pedidos (Cozinha):** fila atualizada por polling (≈3 s) com filtros por status, alerta sonoro para novos pedidos/chamados, marcação de atraso por tempo (SLA visual em 10 e 20 min), destaque de alergias e observações, avanço de status, cancelamento e impressão de comanda.
- **Mesas & Comandas:** visão geral de mesas ocupadas/livres, consumo acumulado em aberto, chamados pendentes, solicitação de conta e fechamento de mesa ("Fechar Conta / Pago").
- **Cardápio:** CRUD de categorias e itens, incluindo modificadores, disponibilidade, destaque, imagem por URL ou ilustração padrão.
- **Tags NFC & QR:** cadastro de mesas/pontos, URL base configurável, geração de QR Code SVG (sem dependências), cópia de URL, gravação direta via Web NFC (quando suportado) e impressão de plaquinhas NFC + QR.
- **Desempenho:** total de pedidos, faturamento fechado, valores em aberto, ticket médio, avaliação média e últimas avaliações.
- **Configurações:** nome do restaurante, subtítulo, WhatsApp, taxa de serviço (0–30%), modo de recebimento (`both`, `kitchen`, `whatsapp`) e status aberto/pausado.

## Documentação

- [Fluxo local → homologação → produção](docs/FLUXO-DEV-HOMO-PROD.md) — guia prático para consultar ao executar alterações: comandos copiáveis, checklist de validação, sincronização da `homo`, rollback e erros comuns.
- [Deploy: Vercel + Supabase](docs/DEPLOY.md) — guia passo a passo de criação do Supabase, configuração de `DATABASE_URL`, fluxo de homologação (`homo`) → produção (`main`), validação, rollback e troubleshooting.
- [Alterações](docs/ALTERACOES.md) — changelog técnico da migração (SQLite → PostgreSQL, SSE → polling, Vercel, testes e arquivos).
- [Arquitetura](docs/ARQUITETURA.md) — visão geral, Vercel + Supabase, componentes, polling e front-end.
- [API HTTP](docs/API.md) — todos os endpoints, payloads, respostas, códigos de erro e endpoints de polling.
- [Banco de dados](docs/BANCO-DE-DADOS.md) — PostgreSQL (Supabase), SQLite local, schema, relacionamentos, seed e sequência de pedidos.
- [Operação, NFC e QR Code](docs/OPERACAO-NFC.md) — publicação em HTTPS, gravação de tags, impressão de plaquinhas, backup e checklist.
- [Desenvolvimento e testes](docs/DESENVOLVIMENTO.md) — organização do código, convenções, testes e limitações/segurança.

## Estrutura do projeto

```text
.
├── api/
│   └── index.js              # Entrada serverless da Vercel; restaura rota original e usa createApp
├── data/                     # Banco SQLite local criado em tempo de execução (ignorado no git)
├── docs/                     # Documentação do projeto (DEPLOY.md, ALTERACOES.md, ARQUITETURA.md, API.md...)
├── public/                   # Estáticos servidos pela Vercel (outputDirectory) e pelo Node local
│   ├── index.html            # App do cliente
│   ├── admin.html            # Painel administrativo
│   ├── js/
│   │   ├── customer.js       # Lógica do cardápio/pedidos do cliente + polling (5 s)
│   │   ├── admin.js          # Lógica do painel + polling (3 s)
│   │   ├── api.js            # Wrapper fetch da API
│   │   ├── format.js         # Moeda, datas, escape HTML, textos de status/WhatsApp
│   │   ├── food-art.js       # Ilustrações SVG dos pratos
│   │   └── qr-svg.js         # Gerador de QR Code SVG próprio (versões 1–6, nível L)
│   └── styles/
│       ├── tokens.css        # Design tokens (cores, tipografia, sombras)
│       ├── customer.css      # Estilos do app do cliente
│       └── admin.css         # Estilos do painel
├── src/
│   ├── server.js             # Bootstrap local (PORT/HOST/DB_PATH/DATABASE_URL)
│   ├── env.js                # Carrega .env.local/.env no ambiente local
│   ├── app.js                # Roteamento HTTP, API REST assíncrona, regras de negócio
│   └── db.js                 # Adaptadores PostgreSQL (pg) e SQLite (node:sqlite), schema, seed
├── supabase/
│   └── schema.sql            # DDL PostgreSQL idempotente para aplicar no SQL Editor
├── tests/
│   ├── api.test.js           # Rotas, pedidos, polling, rewrite Vercel, ciclo completo, QR
│   └── homologation.test.js  # Assets, segurança, persistência e concorrência
├── .env.example              # Modelo de variáveis de ambiente (sem segredos)
├── package.json              # Dependência pg e scripts
└── vercel.json               # Rewrites de API/páginas, outputDirectory e função
```

## Testes automatizados

```bash
npm test
```

Os testes usam bancos SQLite temporários e portas efêmeras, sem tocar em `data/cardapio.db` ou em `DATABASE_URL`. Cobrem rotas HTML/estáticas, MIME types, API do cardápio, cálculo de pedidos no servidor, modificadores obrigatórios, disponibilidade, pausa do estabelecimento, endpoints de polling (e `410` da rota SSE antiga), restauração da rota original do rewrite da Vercel, ciclo completo (alergia, chamados, comanda, fechamento, feedback, métricas), QR Code, path traversal, JSON inválido, sanitização de URL de imagem, persistência após reinício e pedidos concorrentes.
