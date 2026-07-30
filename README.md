# wa-runtime

Camada de runtime multi-tenant para [whatsapp-web.js](https://github.com/wwebjs/whatsapp-web.js): pool de sessões, hibernação de ociosos e otimizações de memória do Chromium — **sem fork da biblioteca**.

## Por que não um fork

Nos últimos 12 meses o whatsapp-web.js teve 132 commits, dos quais ~78% são `fix:` reativo. Os dois arquivos mais tocados — `src/Client.js` (43×) e `src/util/Injected/Utils.js` (35×) — são exatamente os que você precisaria modificar para otimizar. E a maior parte desses fixes é reação a mudança interna da SPA: *"Fix Channels WhatsApp module change"*, *"Removing unused and unavailable module"*, *"Store: remove all mentions of window.Store"*.

O valor do upstream não é o código. É **alguém acompanhando 140 módulos internos que o WhatsApp renomeia sem aviso**.

Então o princípio aqui é separar por volatilidade, não por linguagem:

| Camada | Dono | Regra |
|---|---|---|
| `Injected/Utils.js`, os 140 `window.require('WAWeb*')`, serializers | upstream | **nunca toque** — consuma como dependência versionada |
| Processo, ciclo de vida, memória, multi-tenancy, observabilidade | você | fica fora do repo deles |

Tudo neste pacote está na segunda linha. Divergência com o upstream: **zero**.

## Instalação

```bash
npm install wa-runtime whatsapp-web.js
```

`whatsapp-web.js` é peer dependency — você controla a versão.

## Uso

```js
const { Client, LocalAuth } = require('whatsapp-web.js');
const { WARuntime } = require('wa-runtime');

const runtime = new WARuntime({
    ClientClass: Client,
    AuthStrategyClass: LocalAuth,
    authOptions: { dataPath: './.sessions' },
    launchProfile: 'aggressive',
    hibernateAfterMs: 30 * 60 * 1000,
});

runtime.startSweeper();

const session = runtime.register('acme:5511999990001');
session.on('qr', (qr) => console.log(qr));
await runtime.start('acme:5511999990001');
```

Do seu backend HTTP, **sempre** por `ensureAwake` — ele retoma da hibernação e marca atividade, evitando que o varredor derrube uma sessão em uso:

```js
const session = await runtime.ensureAwake('acme:5511999990001');
await session.client.sendMessage(to, body);
```

## O que ele faz

### A restrição que define tudo

Documentação do Chromium: *dois documentos de profiles ou StoragePartitions diferentes nunca compartilham renderer process*. Multi-sessão exige storage isolado → renderer separado, obrigatoriamente.

**Não existe pooling de renderer.** `--single-process` e `--process-per-site` não ajudam. Todo ganho tem que vir de encolher o renderer individual — e é isso que este pacote faz.

### Otimizações

| Módulo | O que faz | Risco |
|---|---|---|
| `waPreferences` | Desliga os 4 auto-downloads e o background sync | baixo |
| `recycler` | Reload periódico do renderer quando ocioso | baixo |
| `resourceBlocking` | Aborta `image`/`font`/`media`/`texttrack`/`manifest` | baixo |
| `renderSuppression` | `display:none` na raiz — Blink pula layout/paint/composite | baixo |
| `memoryReclaim` | Purga blob cache, poda `Msg`, GC + pressão crítica via CDP | médio |
| hibernação (runtime) | Derruba o Chromium de ociosos, religa sob demanda | baixo |

**`waPreferences` é o de maior retorno e o mais barato.** Os quatro setters já existem no whatsapp-web.js e ninguém chama. Sem eles, toda mídia recebida é baixada para o heap sem você pedir — é o que transforma uma instância de 400MB em uma de vários GB.

**`recycler` resolve a cauda, não a causa.** Uma sessão que recicla a cada 6h nunca chega nos GB. Costuma bastar, porque o pior caso é o que dimensiona o servidor.

### Perfis de launch

```js
launchProfile: 'none'        // linha de base, sem alterações — use para medir
launchProfile: 'balanced'    // padrão: só flags seguras + headless 'shell'
launchProfile: 'aggressive'  // + --js-flags=--lite-mode, imagesEnabled=false, viewport 640×480
```

Deliberadamente **fora** dos perfis, com o motivo:

| Flag | Por que não |
|---|---|
| `--single-process` | Instável, e mata o isolamento entre tenants |
| `--process-per-site` | Inócuo: contextos distintos nunca compartilham renderer |
| `--memory-pressure-off` | É o inverso do que queremos |
| `--jitless` | ~1,7% de heap e degrada a criptografia |
| `--no-sandbox` | Opt-in via `launchOverrides: { sandbox: false }` — é downgrade real de segurança |

## Medição

Sem medir você não sabe qual alavanca pagou:

```js
const m = await runtime.metrics();
// { sessionCount, readyCount, hibernatedCount, totals: {...}, perSession: [...] }
```

Separe sempre **baseline** (logo após `ready`) de **deriva** (delta em 24h). São problemas diferentes: baseline é constante do renderer, deriva é retenção não liberada.

RSS por processo é lido via `/proc` e só existe em Linux. Em outras plataformas o campo volta `null` e o heap JS continua disponível — que é o número acionável para tuning.

## Expectativa realista

Baseline por sessão: **~400MB → ~150–200MB**.

Não chega nos ~60MB de uma implementação sem browser (whatsmeow/Baileys), e não tem como: o bundle compilado e o heap da SPA são irredutíveis enquanto você roda a SPA. A troca é deliberada — você mantém a paridade de features e o fingerprint de browser real.

A mudança que importa mais é outra: **plano em vez de crescente**. Se hoje sua faixa é 0,4–4GB, o alvo é 0,15–0,3GB estável.

## Testes

```bash
npm test
```

A suíte exercita a fiação com um `Client` falso — perfis de launch, fila de concorrência, hibernação/retomada, agregação de métricas — sem precisar de WhatsApp real. Inclui regressão para duas corridas que derrubavam o processo: `stop()` chegando durante o `_onReady`, e `error` emitido sem listener.

## Limitações conhecidas

- **Pool de browser compartilhado não está implementado.** Economizaria os processos fixos (~150–250MB por browser evitado), mas `LocalAuth` injeta `userDataDir`, que `puppeteer.connect()` **ignora silenciosamente** — as sessões colidiriam no mesmo profile sem erro nenhum. Exige uma auth strategy sobre `createBrowserContext()` com snapshot/restore de IndexedDB. É o próximo passo, e candidato a PR upstream.
- **A API de eviction do `InMemoryMediaBlobCache` não foi validada contra uma sessão real.** Ela varia entre versões do bundle. Por isso `memoryReclaim` faz introspecção e reporta o que encontrou em vez de assumir um nome de método. Calibre com:
  ```js
  const { optimizations } = require('wa-runtime');
  console.log(await optimizations.inspectBlobCache(session.client));
  ```
- **A poda de `WAWebCollections.Msg` assume API estilo Backbone** (`.models` / `.remove()`). Degrada em no-op se a superfície mudar.
- **Supressão agressiva de render (impedir o mount do React) não está implementada.** Ganho maior, risco alto: partes do sync podem depender do ciclo de vida da UI.

## Quando forkar de verdade

Dois gatilhos objetivos, que vale instrumentar:

1. **Upstream parou** — quebra reportada sem fix em >60 dias.
2. **Mudança que não passa upstream** e que você não consegue fazer de fora.

Se disparar, forke com diff mínimo: `main` espelhando upstream + uma branch com N commits pequenos e rebaseáveis. Ou `patch-package`. Nunca reescrita.

## Licença

MIT. O whatsapp-web.js é Apache-2.0 e permanece uma dependência — este pacote não redistribui código dele.

Não é afiliado, associado, autorizado ou endossado pela WhatsApp ou pela Meta.
