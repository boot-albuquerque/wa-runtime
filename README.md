# wa-runtime

Cliente WhatsApp Web em TypeScript, com a fronteira dos internos do WhatsApp isolada numa única camada validada.

> **Estado: em construção.** Reescrita por camadas do [whatsapp-web.js](https://github.com/wwebjs/whatsapp-web.js), com paridade total como alvo. A camada `bindings` está pronta e testada; `page`, `domain` e `client` ainda não existem. A camada `runtime` funciona, mas ainda é JavaScript. Veja o [roadmap](#roadmap).

## O problema que a arquitetura resolve

Um cliente de WhatsApp Web funciona chamando módulos internos do bundle da SPA — `window.require('WAWebChatSendMessages')`. São **129 módulos distintos**, e o WhatsApp renomeia ou remove esses módulos sem aviso: foram **23 quebras desse tipo no whatsapp-web.js em 12 meses**.

No wwebjs esses 129 acessos estão espalhados por 145 chamadas de `evaluate()`, em `Client.js` (60 módulos) e `Injected/Utils.js` (62). Quando um módulo some, você descobre em produção, num método específico, com stack trace inútil.

Aqui existe **uma única fronteira**:

```ts
// src/bindings/modules.ts — gerado, 129 entradas
export const WA_MODULES = {
    collections:      { id: 'WAWebCollections',      expect: ['Msg', 'Chat', 'Contact'], critical: true },
    chatSendMessages: { id: 'WAWebChatSendMessages', expect: ['sendGroupInviteMessage'], critical: true },
    mediaBlobCache:   { id: 'WAWebMediaInMemoryBlobCache', expect: ['InMemoryMediaBlobCache'] },
    // …
} as const satisfies Record<string, WAModuleSpec>;
```

Na subida, o registry resolve e valida os 129 de uma vez:

```ts
const registry = new BindingsRegistry(page);
await registry.install();
await registry.assertHealthy();
// BindingsContractError: O bundle do WhatsApp Web mudou de forma incompatível
// (versão 2.3000.1017054665).
// Módulos críticos com problema:
//   - WAWebCollections (módulo não existe)
// Total: 128/129 resolvidos, 3 degradados.
```

Isso converte **quebra silenciosa em produção às 3h** em **falha no boot nomeando o módulo**.

### Duas severidades

| Situação | Efeito |
|---|---|
| Módulo crítico ausente ou sem membro esperado | erro fatal no boot |
| Módulo não-crítico ausente | reportado, não derruba |
| Membro ausente em módulo não-crítico | "degradado" — não derruba, mas é o sinal antecipado da próxima quebra |

Logue `registry.describe()` na subida. Os degradados são seu sistema de alerta precoce — a função que a comunidade do wwebjs hoje exerce de graça e que, num projeto próprio, passa a ser sua.

### Contract test contra sessão real

O registry é testável sem browser (a suíte roda o código de página com um `window` sintético), mas a validação que importa é contra o bundle vivo. Um job de CI que só faz `install()` + `assertHealthy()` numa sessão real transforma mudança de bundle em build vermelho — antes do cliente reclamar.

## Arquitetura

```
src/
├── bindings/   única fronteira com os internos do WhatsApp Web    ✅ pronto
├── page/       injeção, CDP, ciclo de vida da página              ⬜ a construir
├── domain/     Message, Chat, Contact — puros, testáveis sem browser  ⬜ a construir
├── client/     API pública (alvo: 172 métodos, paridade total)    ⬜ a construir
└── runtime/    pool, hibernação, memória, multi-tenancy           🟡 funciona, em JS
```

**A regra que sustenta tudo: nenhuma camada acima de `bindings` escreve `window.require('WAWeb…')`.** Se essa regra vazar, o projeto volta a ser o wwebjs com tipos.

Ordem das camadas = ordem de volatilidade. `bindings` muda toda vez que o WhatsApp mexe no bundle; `domain` e `client` deveriam ficar estáveis por anos.

## Camada de runtime (funcional hoje)

Multi-tenant com hibernação de ociosos e otimizações de memória do Chromium.

```js
const { Client, LocalAuth } = require('whatsapp-web.js');
const { WARuntime } = require('wa-runtime/dist/runtime');

const runtime = new WARuntime({
    ClientClass: Client,
    AuthStrategyClass: LocalAuth,
    authOptions: { dataPath: './.sessions' },
    launchProfile: 'aggressive',
    hibernateAfterMs: 30 * 60 * 1000,
});

runtime.startSweeper();
const session = await runtime.ensureAwake('acme:5511999990001');
await session.client.sendMessage(to, body);
```

### A restrição que define as otimizações

Documentação do Chromium: *dois documentos de profiles ou StoragePartitions diferentes nunca compartilham renderer process*. Multi-sessão exige storage isolado → renderer separado, obrigatoriamente.

**Não existe pooling de renderer.** `--single-process` e `--process-per-site` não ajudam. Todo ganho vem de encolher o renderer individual.

| Otimização | O que faz | Risco |
|---|---|---|
| `waPreferences` | Desliga os 4 auto-downloads + background sync | baixo |
| `recycler` | Reload periódico do renderer quando ocioso | baixo |
| `resourceBlocking` | Aborta `image`/`font`/`media`/`texttrack`/`manifest` | baixo |
| `renderSuppression` | `display:none` na raiz — Blink pula layout/paint/composite | baixo |
| `memoryReclaim` | Purga blob cache, poda `Msg`, GC + pressão crítica via CDP | médio |
| hibernação | Derruba o Chromium de ociosos, religa sob demanda | baixo |

`waPreferences` é o de maior retorno e o mais barato: os quatro setters já existem no wwebjs e ninguém chama. Sem eles, toda mídia recebida vai para o heap sem você pedir.

Perfis: `none` (linha de base, para medir), `balanced` (padrão), `aggressive`.

Deliberadamente fora: `--single-process` (instável), `--process-per-site` (inócuo), `--memory-pressure-off` (inverso do desejado), `--jitless` (~1,7%), `--no-sandbox` (opt-in explícito).

## Baseline e spec

O whatsapp-web.js v1.34.7 (commit `942d236`) está vendorizado em [`vendor/whatsapp-web.js/`](vendor/whatsapp-web.js) como **baseline de referência**, verbatim e sem modificação. Ele não é dependência de execução — é a fonte da verdade sobre o que precisa existir para haver paridade.

Dele saem dois artefatos gerados:

| Artefato | O que é |
|---|---|
| [`spec/ARCHITECTURE.md`](spec/ARCHITECTURE.md) | Documento normativo: camadas, regras R1–R5, processo de port, definição de pronto |
| [`spec/api.json`](spec/api.json) | Inventário de migração: 266 métodos, 34 superfícies, 31 eventos, 129 módulos WA — com assinatura, acoplamento e status por método |
| [`spec/api.schema.json`](spec/api.schema.json) | JSON Schema do inventário |

Cada método traz o que decide a prioridade do port:

```json
{
  "name": "getCustomerNote",
  "signature": "getCustomerNote(chatId: string): Promise<string | null>",
  "usesModules": ["WAWebBizGatingUtils", "WAWebCollections", "WAWebNoteAction", "..."],
  "evaluateCalls": 1,
  "source": "src/Client.js:3412",
  "status": "pending"
}
```

`usesModules` é o critério de ordenação: quanto mais módulos internos um método toca, mais ele quebra e mais ganha com a fronteira isolada.

**Quando o upstream lançar:**

```bash
npm run gen:bindings && npm run gen:spec
git diff spec/api.json   # <- exatamente o que o upstream mudou
```

### Regras testadas, não só documentadas

A regra R1 — *nenhum arquivo fora de `bindings/` escreve `window.require(`* — tem teste com catraca: falha se surgir violação nova **e** falha se a dívida registrada for quitada sem atualizar a lista. Regra que não é testada é comentário.

Dívida atual: 1 arquivo (`runtime/optimizations/memoryReclaim.js`), a zerar no port de `runtime/`.

## Desenvolvimento

```bash
npm install
npm run build       # tsc -> dist/
npm test            # build + 39 checks
npm run typecheck
npm run gen:bindings  # regenera modules.ts do fonte do wwebjs
```

`gen:bindings` lê o fonte do whatsapp-web.js (por padrão em `../whatsapp-web.js/src`, ou via `WWEBJS_SRC`), extrai cada `window.require('WA*')` e os membros acessados, e regenera `src/bindings/modules.ts`. É reprodutível — não edite o arquivo gerado à mão.

## Roadmap

| Etapa | Estado |
|---|---|
| `bindings` — 129 módulos, registry, validação, testes | ✅ |
| Port de `runtime` para TypeScript | ⬜ próximo |
| `page` — injeção, CDP, ciclo de vida | ⬜ |
| `domain` — estruturas puras | ⬜ |
| `client` — API pública, 172 métodos | ⬜ |
| Contract test em CI contra sessão real | ⬜ |

## Licença

⚠️ **Situação em aberto, leia antes de usar.**

A raiz declara MIT. Mas o repositório agora **contém e deriva** do whatsapp-web.js, que é **Apache-2.0**:

- A cópia em `vendor/whatsapp-web.js/` preserva a licença original em `vendor/whatsapp-web.js/LICENSE`, conforme a Apache-2.0 exige.
- **Código portado a partir do baseline é obra derivada e permanece Apache-2.0**, com exigência de atribuição — independentemente do que a raiz declara. Ao final da reescrita, a maior parte de `src/` terá essa origem.

Manter MIT na raiz nesse cenário é ambíguo para quem consome o pacote. A recomendação registrada em [`NOTICE`](NOTICE) é **relicenciar o projeto inteiro como Apache-2.0**: é permissiva, compatível com uso comercial, adiciona concessão explícita de patentes e resolve a ambiguidade. Decisão do titular, ainda não tomada.

Arquivos de autoria própria, sem derivação do baseline — `src/runtime/` e a infraestrutura de `src/bindings/` — não são afetados.

Não é afiliado, associado, autorizado ou endossado pela WhatsApp ou pela Meta.
