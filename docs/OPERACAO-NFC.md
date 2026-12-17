# Operação, NFC e QR Code

Este guia cobre a publicação do sistema, geração de links/QR Codes no painel, gravação de tags NFC e impressão das plaquinhas.

## 1. Publicar o cardápio com endereço acessível (de preferência HTTPS)

A tag NFC e o QR Code apenas guardam um **link (URL)**. Quando o cliente encosta o celular, o aparelho abre esse endereço no navegador.

- **Uso real com clientes:** publique o projeto em um servidor ou serviço Node.js com domínio HTTPS (ex.: `https://cardapio.seurestaurante.com.br`).
  - *Por que HTTPS?* Além de segurança e confiança no navegador do cliente, a gravação direta pelo botão do navegador (Web NFC) exige HTTPS.
- **Teste rápido na mesma rede Wi-Fi:** execute `npm start` no computador e use o IP local (ex.: `http://192.168.1.50:3000`), desde que o celular esteja na mesma rede.

Requisitos no servidor: Node.js 22+, acesso à porta escolhida (`PORT`), diretório persistente/gravável para o banco (`DB_PATH`). Não há dependências npm para instalar.

## 2. Gerar os links e QR Codes no painel

1. Acesse **`/painel`** e abra a aba **📶 Tags NFC & QR**.
2. No campo **URL base do cardápio**, informe o endereço público do sistema (ex.: `https://cardapio.seurestaurante.com.br`).
   - O valor inicial é a origem atual da página (`window.location.origin`). Ele fica apenas no estado do painel (não é persistido no banco); ajuste-o a cada sessão se acessar o painel por outro endereço.
3. Cadastre cada mesa ou ponto de atendimento (ex.: código `01`, `02`, `VARANDA1`, `BALCAO`).
   - O código é normalizado para maiúsculas e aceita `A-Z`, `0-9`, `_` e `-` (até 24 caracteres).
4. Para cada mesa o sistema gera:
   - A URL exclusiva: `https://cardapio.seurestaurante.com.br/mesa/01` (o app também reconhece `?mesa=01`, `?table=01` e `?m=01`).
   - O **QR Code SVG** pronto para leitura por câmera.
   - Botões **Copiar URL**, **Abrir**, **Gravar NFC** (quando Web NFC está disponível) e exclusão.

> **Limite do QR Code interno:** o gerador próprio suporta modo Byte, correção L, versões 1–6 (até 136 bytes de dados). URLs muito longas (domínio + `/mesa/<codigo>` acima de ~134 bytes) não geram QR. Use um domínio curto.

## 3. Comprar e gravar as Tags NFC

### Qual tag comprar

- Modelo **NTAG213** (144 bytes — suficiente para URLs curtas) ou **NTAG215** (504 bytes — mais folga).
- Prefira adesivos encapsulados (PVC ou resina epóxi), que resistem a limpeza com álcool e umidade.
- **Atenção a mesas metálicas:** se for colar diretamente sobre metal/inox, compre tags **Anti-Metal (On-Metal)**; tags comuns param de funcionar encostadas em metal.

### Opção A — Direto pelo painel (Android + Chrome + HTTPS)

1. Abra `https://seu-dominio/painel` no **Google Chrome do Android**.
2. Na aba **Tags NFC & QR**, toque em **Gravar NFC** no card da mesa desejada.
3. Encoste a tag na traseira do celular (região da antena NFC) até confirmar a gravação.

O painel detecta `NDEFReader` em `window`; se indisponível, exibe aviso e oculta o botão de gravação, mantendo URL/QR e o botão Copiar URL.

### Opção B — Pelo app gratuito *NFC Tools* (Android ou iPhone)

1. No painel, clique em **Copiar URL** da mesa (ex.: `https://.../mesa/05`).
2. No app **NFC Tools**, vá em **Escrever** → **Adicionar um registro** → **URL / URI**.
3. Cole a URL copiada, toque em **Escrever** e aproxime o celular da tag.
4. *(Recomendado)* Depois de testar que abriu a mesa certa, use **Proteger por senha** no app para evitar que clientes alterem o conteúdo da tag (evite "Bloquear permanentemente" se quiser reutilizar a tag no futuro).

## 4. Imprimir as plaquinhas com QR Code (Plano B universal)

Nem todo celular está com o NFC ligado ou possui leitor em segundo plano (ex.: modelos mais antigos). Por isso, o ideal é usar **NFC + QR Code juntos na mesma plaquinha**:

1. Na aba **Tags NFC & QR**, clique em **🖨️ Imprimir Plaquinhas (NFC + QR)**.
2. O painel abre uma página pronta para impressão/corte (grade de 2 colunas, com quebra de página por plaquinha) contendo nome da mesa, chamada para encostar o celular, QR Code e URL.
   - **Permita pop-ups** no navegador; caso contrário o painel exibe um aviso.
3. Coloque a plaquinha em um display de acrílico/PVC na mesa e cole o adesivo NFC **atrás do ícone NFC da plaquinha** (longe de metal).

## Checklist rápido antes de colocar nas mesas

- **Teste em 1 Android e 1 iPhone:** iPhones XR/XS ou mais novos leem tags NFC de URL automaticamente com a tela acesa; se o aparelho estiver com NFC desativado, o usuário escaneia o QR Code da mesma plaquinha.
- **Confirme a identificação no topo:** ao ler a tag da Mesa 05, a tela deve abrir mostrando `Mesa 05 - ... • NFC` (ou o rótulo cadastrado).
- **Teste o fluxo completo:** envie um item com observação, chame o garçom e confira se o alerta chegou em tempo real em `/painel`.
- **Teste o WhatsApp (se usado):** configure o número em **Configurações** e confira a mensagem gerada em `wa.me`.

## Backup e manutenção

- **Banco:** pare o servidor (`Ctrl+C`) e copie `data/cardapio.db` (e, se existirem, `cardapio.db-wal` e `cardapio.db-shm`) ou use `sqlite3 data/cardapio.db ".backup backup.db"`.
- **Resetar dados de demonstração:** com o servidor parado, remova `data/cardapio.db*`; na próxima execução o schema e os dados iniciais são recriados.
- **Atualizar cardápio em produção:** edite pelo painel; clientes conectados recebem `menu:updated` via SSE. Alterações no código exigem reiniciar o processo.

## Solução de problemas

| Sintoma | Causa provável / solução |
| --- | --- |
| `ERR_UNKNOWN_BUILTIN_MODULE` para `node:sqlite` | Node < 22. Use Node 22+ (ex.: `nvm use 22`). |
| Aviso `ExperimentalWarning: SQLite is an experimental feature` | Normal no Node 22; não impede o funcionamento. |
| Tag NFC não abre ou abre mesa errada | Confirme a URL gravada (`/mesa/CODIGO`), teste com a câmera do celular e verifique se a tag é compatível (NTAG213/215) e não está sobre metal. |
| Botão **Gravar NFC** não aparece | Navegador/dispositivo sem Web NFC ou página fora de HTTPS. Use Chrome Android em HTTPS ou NFC Tools. |
| Plaquinhas não abrem para imprimir | Bloqueador de pop-ups; permita pop-ups para o painel. |
| QR Code não aparece no card | URL longa demais para o gerador interno (limite de versão 6); use domínio mais curto. |
| Painel mostra "Reconectando..." | Queda temporária do SSE; o navegador reconecta sozinho. Verifique se o servidor está ativo. |
| Cliente não vê atualização de status | Verifique se o celular está conectado e se a mesa identificada é a mesma do pedido. |

## Nota sobre acesso

O painel e a API **não possuem autenticação**. Enquanto o servidor estiver acessível na internet, qualquer pessoa com a URL pode abrir `/painel` e alterar cardápio, pedidos e configurações. Para uso público, coloque o sistema atrás de um proxy reverso (ex.: Nginx/Caddy) com HTTPS e restrinja `/painel`, `/admin` e rotas administrativas da API (ou adicione autenticação antes de expor publicamente).
