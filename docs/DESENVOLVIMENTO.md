# Desenvolvimento e testes

## Pré-requisitos

- Node.js 22+ (uso obrigatório de `node:sqlite`).
- Nenhuma dependência npm: `npm install` não é necessário.

## Executando

```bash
npm start     # servidor em http://localhost:3000
npm run dev   # reinicia com node --watch ao salvar arquivos
npm test      # executa tests/*.test.js com node --test
```

Os testes usam bancos temporários (`fs.mkdtempSync`) e portas efêmeras (`listen(0)`), sem tocar em `data/cardapio.db`.

## Organização do código

| Arquivo | Papel |
| --- | --- |
| `src/server.js` | Bootstrap: variáveis de ambiente, listen, shutdown gracioso |
| `src/app.js` | Roteamento HTTP, API REST, SSE, validação e regras de negócio |
| `src/db.js` | Schema SQLite, migrações, seed, settings e hidratação |
| `public/index.html` | Shell do app do cliente (modais, header, scripts) |
| `public/admin.html` | Shell do painel (abas, modais, formulários) |
| `public/js/customer.js` | Estado, render e eventos do cliente |
| `public/js/admin.js` | Estado, render e eventos do painel |
| `public/js/api.js` | Cliente HTTP para a API |
| `public/js/format.js` | Formatação e textos compartilhados |
| `public/js/food-art.js` | SVGs de ilustração dos itens |
| `public/js/qr-svg.js` | Codificador/gerador de QR Code SVG |
| `public/styles/tokens.css` | Design tokens (cores, tipografia, raios, sombras) |
| `public/styles/customer.css` | Estilos do cliente (mobile-first) |
| `public/styles/admin.css` | Estilos do painel |
| `tests/api.test.js` | Testes funcionais da API, SSE, ciclo operacional e QR |
| `tests/homologation.test.js` | Testes de assets, segurança, persistência e concorrência |

## Convenções

- **ESM em todo o projeto** (`"type": "module"` no `package.json`).
- **Valores monetários em centavos inteiros** (`price_cents`, `total_cents` etc.); conversão para exibição em `formatCurrency`.
- **Datas em ISO 8601** geradas no servidor (`new Date().toISOString()`).
- **Snake_case** em colunas e payloads da API; **camelCase** em variáveis/estado do front-end.
- **Escaping:** todo conteúdo dinâmico interpolado em HTML no front-end passa por `escapeHtml` (`format.js`).
- **SQL sempre parametrizado** (`?`), sem interpolação de entrada do usuário.
- **Validação no servidor:** o front-end não é fonte de verdade para preços, disponibilidade, modificadores obrigatórios, limites de texto/quantidade ou status.
- **Transações:** operações que alteram múltiplas tabelas usam `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK` (`createOrder`, `createServiceCall`, `closeTableTab`).
- **Tempo real:** novos eventos devem ser emitidos com `broadcastEvent(nome, payload)` e, quando fizer sentido, incluir `table_code` ou `id` para respeitar o escopo SSE. Eventos de cardápio usam o nome `menu:updated`.
- **Novas colunas:** adicione `CREATE TABLE` atualizado e também `ensureColumn(...)` em `runMigrations` para bancos existentes; nunca remova dados de usuários no seed.

## Como adicionar um novo campo ou endpoint

1. **Schema:** atualize `initDatabase` em `src/db.js` e, se for coluna nova em tabela existente, adicione `ensureColumn` em `runMigrations`.
2. **Hidratação:** inclua o campo em `hydrateItem`/`hydrateOrder` quando aplicável.
3. **API:** adicione a rota em `handleApi` (`src/app.js`), valide/normalize a entrada e emita o evento SSE correspondente.
4. **Front-end:** adicione o método em `public/js/api.js` e use-o em `customer.js`/`admin.js`.
5. **Testes:** cubra o caminho feliz e os erros de validação em `tests/api.test.js` (e persistência em `homologation.test.js`, se aplicável).
6. **Documentação:** atualize `docs/API.md`, `docs/BANCO-DE-DADOS.md` e, se necessário, `docs/ARQUITETURA.md`.

## Testes existentes

### `tests/api.test.js`

- Rotas HTML do cliente (`/`, `/mesa/05`) e painel (`/painel`).
- Menu inicial com configurações, categorias, itens e mesas.
- Cálculo de pedido no servidor (modificadores, taxa de serviço, observações).
- Rejeição por modificador obrigatório ausente e item indisponível.
- Bloqueio de pedidos com estabelecimento pausado e reabertura.
- Transição de status e entrega de eventos SSE.
- CRUD de itens e mesas.
- Ciclo completo: alergia, chamados, comanda consolidada, pedido de conta, fechamento de mesa, feedback e métricas.
- Geração de matriz e SVG de QR Code.

### `tests/homologation.test.js`

- Rotas HTML e assets estáticos com MIME types corretos.
- Segurança: path traversal (simples e codificado), URI malformada, JSON inválido, sanitização de `image_url` (`javascript:` vira vazio).
- Persistência entre reinícios do servidor: pedidos, mesas, feedback e numeração monotônica de pedidos.
- SSE de `menu:updated` para cliente com escopo de mesa e pedidos concorrentes de mesas diferentes.

## Segurança e limitações

### O que já está implementado

- Senhas/credenciais inexistentes; nenhum segredo no repositório.
- SQL parametrizado em todas as consultas.
- Sanitização de `image_url` (apenas caminho relativo ou `http`/`https`).
- Escape de HTML no front-end para dados dinâmicos.
- Limite de corpo JSON de 1 MB.
- Proteção contra path traversal no servidor de arquivos estáticos.
- Validação de quantidades, preços, limites de texto, status e códigos de mesa no servidor.

### Limitações conhecidas

- **Sem autenticação/autorização:** `/painel`, `/admin` e todas as rotas `/api/*` são acessíveis a qualquer cliente que alcance o servidor. Antes de expor publicamente, proteja o painel e rotas administrativas com proxy reverso/autenticação.
- **Sem HTTPS nativo:** para Web NFC e confiança do navegador, publique atrás de proxy reverso com TLS.
- **Sem rate limiting/CSRF:** adequado para rede local; reforce no proxy para internet.
- **SSE em memória:** clientes conectados existem apenas no processo; reiniciar o servidor derruba as conexões (os navegadores reconectam).
- **Sem exclusão de pedidos/categorias em cascata via UI:** `DELETE /api/categories/:id` é bloqueado se houver itens na categoria; não há endpoint para apagar pedidos ou feedback.
- **URL base NFC não persistida:** no painel, a URL base fica em memória e volta à origem da página ao recarregar.
- **QR Code interno limitado:** versões 1–6, nível L, modo Byte (URLs muito longas não geram QR).
- **Um processo/um banco:** adequado para um estabelecimento; não há sincronização entre múltiplas instâncias do servidor.
