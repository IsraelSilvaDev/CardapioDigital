# Cardápio Digital Interativo (NFC)

Aplicação web completa para cardápio digital acessado via **tag NFC** ou **QR Code**, com navegação por categorias, detalhes de pratos (ingredientes, alergênicos, opções/adicionais), campos de **observações por item e observação geral**, acompanhamento de pedidos em tempo real, chamado de garçom, fechamento de conta e painel administrativo para cozinha/balcão, cardápio, mesas e Tags NFC.

O projeto não possui dependências externas de produção: usa apenas módulos nativos do Node.js (`node:http`, `node:sqlite`, `node:crypto`) e JavaScript puro no front-end (módulos ES, sem framework e sem build).

## Requisitos

- **Node.js 22 ou superior** (obrigatório: o banco usa `node:sqlite`, disponível a partir do Node 22).
  - No ambiente de desenvolvimento deste projeto, o Node 22 está instalado via nvm:
    ```bash
    nvm use 22
    # ou: export PATH="$HOME/.nvm/versions/node/v22.23.3/bin:$PATH"
    ```
- Navegador moderno. Para gravação direta de tags NFC pelo painel: **Chrome para Android em HTTPS** (Web NFC).

## Como iniciar

```bash
npm start
```

Saída esperada:

```text
Cardápio Digital NFC rodando em http://localhost:3000
Painel da Cozinha & Tags NFC: http://localhost:3000/painel
```

Acesse:

- **Cardápio do cliente (simulando a tag NFC da Mesa 05):** `http://localhost:3000/mesa/05` ou `http://localhost:3000/?mesa=05`
- **Painel da Cozinha, Cardápio & Tags NFC:** `http://localhost:3000/painel` (ou `/admin`)
- **Health check:** `http://localhost:3000/api/health`

### Teste rápido pelo celular (mesma rede Wi-Fi)

O servidor já escuta em `0.0.0.0`. Use o IP local da máquina:

```bash
hostname -I
# ex.: http://192.168.1.50:3000/mesa/05
```

No painel, informe `http://192.168.1.50:3000` como URL base para gerar QR Codes de teste. A gravação NFC pelo navegador (Web NFC) não funciona em HTTP/IP local — exige HTTPS; para teste use o app *NFC Tools* ou o QR Code.

### Variáveis de ambiente

| Variável  | Padrão                   | Descrição                                  |
| --------- | ------------------------ | ------------------------------------------ |
| `PORT`    | `3000`                   | Porta HTTP                                 |
| `HOST`    | `0.0.0.0`                | Interface de escuta                       |
| `DB_PATH` | `data/cardapio.db`       | Caminho do banco SQLite (criado se não existir) |

Exemplos:

```bash
PORT=8080 npm start
DB_PATH=/var/lib/cardapio/cardapio.db npm start
```

## Scripts

| Comando       | Descrição                                              |
| ------------- | ------------------------------------------------------ |
| `npm start`   | Inicia o servidor                                      |
| `npm run dev` | Inicia com `node --watch` (reinicia ao alterar fontes) |
| `npm test`    | Executa a suíte de testes com `node --test`            |

## Funcionalidades

### Cardápio do cliente (`/` e `/mesa/:codigo`)

- Identificação automática da mesa pela URL da tag (`/mesa/05`, `?mesa=05`, `?table=05` ou `?m=05`), com fallback para a última mesa salva no navegador e seleção manual.
- Categorias, busca textual (nome, descrição, ingredientes, tags), filtros rápidos (destaques, selos, disponibilidade), itens em destaque e ilustrações SVG próprias (`food-art.js`).
- Modal de detalhes com preço, tempo de preparo, rendimento, ingredientes, alergênicos, selos, modificadores (obrigatórios, únicos ou múltiplos, com acréscimo de preço), sugestões rápidas de observação, observação livre, sinalização de **alergia/restrição** e quantidade.
- Carrinho persistido em `localStorage`, edição de observações por linha, sugestões de upsell, taxa de serviço opcional, nome do cliente e observação geral.
- Envio do pedido para o painel da cozinha e/ou para o **WhatsApp** (link `wa.me` com mensagem formatada), conforme o modo configurado no painel.
- Acompanhamento em tempo real via SSE (etapas Recebido → Preparando → Pronto → Entregue), comando consolidado da mesa, divisão de conta, escolha de forma de pagamento, pedido de conta e avaliação com estrelas.
- Chamados de atendimento: garçom, água/gelo, talheres/guardanapos e dúvidas.
- Atualização em tempo real do cardápio quando o painel altera itens, categorias ou configurações.

### Painel (`/painel`)

- **Pedidos (Cozinha):** fila em tempo real com filtros por status, alerta sonoro, marcação de atraso por tempo (SLA visual em 10 e 20 min), destaque de alergias e observações, avanço de status, cancelamento e impressão de comanda.
- **Mesas & Comandas:** visão geral de mesas ocupadas/livres, consumo acumulado em aberto, chamados pendentes, solicitação de conta e fechamento de mesa ("Fechar Conta / Pago").
- **Cardápio:** CRUD de categorias e itens, incluindo modificadores, disponibilidade, destaque, imagem por URL ou ilustração padrão.
- **Tags NFC & QR:** cadastro de mesas/pontos, URL base configurável, geração de QR Code SVG (sem dependências), cópia de URL, gravação direta via Web NFC (quando suportado) e impressão de plaquinhas NFC + QR.
- **Desempenho:** total de pedidos, faturamento fechado, valores em aberto, ticket médio, avaliação média e últimas avaliações.
- **Configurações:** nome do restaurante, subtítulo, WhatsApp, taxa de serviço (0–30%), modo de recebimento (`both`, `kitchen`, `whatsapp`) e status aberto/pausado.

## Documentação

- [Arquitetura](docs/ARQUITETURA.md) — visão geral, componentes, fluxos de dados, tempo real e front-end.
- [API HTTP](docs/API.md) — todos os endpoints, payloads, respostas, códigos de erro e eventos SSE.
- [Banco de dados](docs/BANCO-DE-DADOS.md) — schema, relacionamentos, dados iniciais e migrações.
- [Operação, NFC e QR Code](docs/OPERACAO-NFC.md) — publicação em HTTPS, gravação de tags, impressão de plaquinhas, backup e checklist.
- [Desenvolvimento e testes](docs/DESENVOLVIMENTO.md) — organização do código, convenções, testes e limitações/segurança.

## Estrutura do projeto

```text
.
├── package.json
├── README.md
├── data/                     # Banco SQLite criado em tempo de execução (cardapio.db + WAL)
├── docs/                     # Documentação do projeto
├── public/
│   ├── index.html            # App do cliente
│   ├── admin.html            # Painel administrativo
│   ├── js/
│   │   ├── customer.js       # Lógica do cardápio/pedidos do cliente
│   │   ├── admin.js          # Lógica do painel (cozinha, cardápio, NFC, métricas)
│   │   ├── api.js            # Wrapper fetch da API
│   │   ├── format.js         # Moeda, datas, escape HTML, textos de status/WhatsApp
│   │   ├── food-art.js       # Ilustrações SVG dos pratos
│   │   └── qr-svg.js         # Gerador de QR Code SVG próprio (versões 1–6, nível L)
│   └── styles/
│       ├── tokens.css        # Design tokens (cores, tipografia, sombras)
│       ├── customer.css      # Estilos do app do cliente
│       └── admin.css         # Estilos do painel
├── src/
│   ├── server.js             # Bootstrap HTTP (porta, host, banco)
│   ├── app.js                # Servidor HTTP, rotas de API, SSE, regras de negócio
│   └── db.js                 # Conexão SQLite, schema, migrações, seed e helpers
└── tests/
    ├── api.test.js           # Testes de rotas, pedidos, SSE, ciclo completo, QR
    └── homologation.test.js  # Assets, segurança, persistência e concorrência
```

## Testes automatizados

```bash
npm test
```

Cobrem rotas HTML/estáticas, MIME types, API do cardápio, cálculo de pedidos no servidor, modificadores obrigatórios, disponibilidade, pausa do estabelecimento, SSE por escopo, ciclo completo (alergia, chamados, comanda, fechamento, feedback, métricas), QR Code, path traversal, JSON inválido, sanitização de URL de imagem, persistência após reinício e pedidos concorrentes.
