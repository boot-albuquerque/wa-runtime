# wa-runtime — especificação de arquitetura

Documento normativo da reescrita. `api.json` é o inventário gerado; este arquivo é a regra.

**Baseline:** whatsapp-web.js v1.34.7 @ `942d236`, vendorizado em `vendor/whatsapp-web.js/`.
**Alvo:** paridade total — 266 métodos em 34 superfícies, 31 eventos, 129 módulos internos.

---

## 1. O problema

Um cliente de WhatsApp Web funciona chamando módulos internos do bundle da SPA. São **129 módulos distintos**, e o WhatsApp os renomeia ou remove sem aviso — **23 quebras desse tipo no upstream em 12 meses**, com `Client.js` tocado 43× e `Injected/Utils.js` 35×.

Ao assumir esse código, você assume essa esteira. O upstream a absorve por você hoje; num projeto próprio ela é sua.

**A arquitetura existe para tornar essa esteira barata, não para eliminá-la.** Nenhum desenho impede o WhatsApp de renomear um módulo. O que dá para escolher é se a renomeação custa uma linha ou uma caçada.

---

## 2. Camadas

Ordenadas por volatilidade — da que muda toda semana para a que deveria durar anos.

| Camada | Responsabilidade | Volatilidade | Estado |
|---|---|---|---|
| `bindings/` | Única fronteira com os internos do WhatsApp Web | **alta** | ✅ pronto |
| `page/` | Injeção, CDP, ciclo de vida da página, cache de versão | média | ⬜ |
| `domain/` | Message, Chat, Contact… tipos e regras puras | baixa | ⬜ |
| `client/` | API pública, eventos | baixa | ⬜ |
| `auth/` | Estratégias de autenticação e persistência de sessão | baixa | ⬜ |
| `runtime/` | Pool, hibernação, memória, multi-tenancy | baixa | 🟡 JS |

### Regras (normativas)

**R1 — Fronteira única.** Nenhum arquivo fora de `bindings/` pode conter a string `window.require(`. Se essa regra vazar, o projeto vira o wwebjs com tipos e a esteira volta a custar caro.

**R2 — Dependências descem, nunca sobem.** `domain` não importa de `client`. `bindings` não importa de nada do projeto.

**R3 — `bindings/` não conhece Puppeteer.** Depende só de `EvaluatablePage`. Isso a mantém testável sem browser e permite trocar o transporte sem tocar nela.

**R4 — `domain/` não toca na página.** Estruturas são dados + regras. Quem fala com a página é `client/`. Consequência prática: `domain` é testável sem browser, e é onde a maior parte da lógica deve morar.

**R5 — `modules.ts` é gerado.** Não editar à mão. `npm run gen:bindings`.

---

## 3. A camada de bindings

```ts
export const WA_MODULES = {
    collections: { id: 'WAWebCollections', expect: ['Msg', 'Chat', 'Contact'], critical: true },
    // …129
} as const satisfies Record<string, WAModuleSpec>;
```

Na subida, `BindingsRegistry` resolve os 129 de uma vez e classifica em duas severidades:

| Situação | Efeito |
|---|---|
| Módulo **crítico** ausente, ou sem membro esperado | `BindingsContractError` no boot, nomeando o módulo |
| Módulo não-crítico ausente | reportado, não derruba |
| Membro ausente em módulo não-crítico | **degradado** — não derruba, mas é o sinal antecipado da próxima quebra |

A chave lógica (`collections`) nunca é igual ao id do bundle (`WAWebCollections`), e há teste garantindo isso. Se vazassem, renomear um módulo obrigaria a mexer em todos os pontos de uso — exatamente o que a camada evita.

### Contract test — obrigatório antes de `client/` crescer

Um job de CI que roda `install()` + `assertHealthy()` contra uma **sessão real** e falha o build quando o bundle muda.

Sem isso, `bindings/` é documentação, não proteção: o catálogo só descreve o que o código espera, e ninguém descobre a divergência antes do cliente. **Esta é a peça que substitui, no seu projeto, o trabalho que a comunidade do wwebjs faz de graça hoje.**

---

## 4. Processo de port

### Ordem

1. `runtime/` JS → TS *(mecânico, código próprio, sem risco)*
2. `page/` *(destrava tudo: sem injeção não há o que testar)*
3. `domain/` *(maior volume — 131 métodos — mas o mais estável e testável)*
4. `client/` *(86 métodos; consome as camadas de baixo)*
5. `auth/` *(24 métodos)*
6. Contract test em CI

Priorize, dentro de cada camada, **por acoplamento decrescente a módulos WA** (`usesModules` no `api.json`). Métodos que tocam mais módulos são os que mais quebram e os que mais ganham com a fronteira isolada.

### Definição de pronto (por método)

- [ ] Implementado em TS, `strict`, sem `any` na assinatura pública
- [ ] Honra a assinatura de `signature` no `api.json` quando existe (186 dos 266 têm)
- [ ] Todo acesso a interno do WhatsApp via `bindings/` — R1 respeitada
- [ ] Teste sem browser para a lógica pura; teste de integração se tocar a página
- [ ] `status: "ported"` e `portedTo` preenchidos no `api.json`

### Atualizando o baseline

Quando o upstream lançar:

```bash
# atualize vendor/whatsapp-web.js/ para o novo commit
npm run gen:bindings   # regenera src/bindings/modules.ts
npm run gen:spec       # regenera spec/api.json
git diff spec/api.json # <- isto é o que o upstream mudou
```

O diff do `api.json` é o relatório de mudança do upstream. Use-o para decidir o que reportar e o que ignorar.

---

## 5. Escopo

**Dentro:** os 266 métodos, 31 eventos, canais/newsletters, catálogo business, labels, broadcasts, eventos agendados, polls, chamadas.

**Fora:** compatibilidade com o Chromium sem `bindings` (não existe caminho sem browser aqui — para isso, whatsmeow/Baileys são outra camada de protocolo).

---

## 6. Estado do inventário

```
superfícies  34
métodos     266   (186 com assinatura tipada no baseline)
eventos      31
módulos WA  129   (10 críticos)

por camada:  domain 131 · client 86 · auth 24 · support 18 · page 7
```

Números autoritativos ficam em [`api.json`](./api.json), validável contra [`api.schema.json`](./api.schema.json).

---

## 7. Licença

O baseline é Apache-2.0. Código portado a partir dele é obra derivada e permanece Apache-2.0, com exigência de atribuição — ver [`NOTICE`](../NOTICE) na raiz, incluindo a recomendação de relicenciar o projeto inteiro como Apache-2.0.
