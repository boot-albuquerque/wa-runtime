'use strict';

const fs = require('fs');
const path = require('path');

const bindings = require(path.resolve(__dirname, 'bindings.json'));
const OUT = path.resolve(__dirname, '../src/bindings/modules.ts');

/** Sem estes o cliente não sobe de jeito nenhum — ausência derruba o boot. */
const CRITICAL = new Set([
    'WAWebCollections',
    'WAWebCmd',
    'WAWebConnModel',
    'WAWebSocketModel',
    'WAWebWidFactory',
    'WAWebChatSendMessages',
    'WAWebMsgKey',
    'WAWebUserPrefsMeUser',
    'WAWebLaunchSocketUtils',
    'WAWebOfflineHandler',
]);

const key = (id) => {
    const s = id.replace(/^WAWeb/, '').replace(/^WA/, '');
    return s.charAt(0).toLowerCase() + s.slice(1);
};

const lines = [];
lines.push(`// GERADO a partir do fonte do whatsapp-web.js v1.34.7 — não editar à mão.
// Regenerar: npm run gen:bindings
//
// Esta é a ÚNICA fronteira com os internos do WhatsApp Web. Todo acesso a
// \`window.require('WAWeb*')\` no projeto passa por aqui.
//
// O motivo de existir: o WhatsApp renomeia e remove estes módulos sem aviso —
// foram 23 quebras desse tipo no upstream nos últimos 12 meses. Com o registry,
// uma renomeação vira erro no boot nomeando o módulo, em vez de
// \`undefined is not a function\` três horas depois, num método específico.

/** Contrato de um módulo interno do WhatsApp Web. */
export interface WAModuleSpec {
    /** Identificador do módulo no bundle. */
    readonly id: string;
    /**
     * Membros de primeiro nível que o projeto consome, extraídos estaticamente
     * do fonte. Ausência é reportada; só derruba o boot se \`critical\`.
     */
    readonly expect: readonly string[];
    /**
     * Módulos sem os quais o cliente não funciona. Ausência de membro aqui é
     * erro fatal, não aviso.
     */
    readonly critical?: true;
}
`);

lines.push('export const WA_MODULES = {');

const sorted = bindings.slice().sort((a, b) => key(a.id).localeCompare(key(b.id)));

for (const mod of sorted) {
    const k = key(mod.id);
    const critical = CRITICAL.has(mod.id) ? ', critical: true' : '';
    const expect = mod.expect ?? mod.members;

    if (expect.length === 0) {
        lines.push(`    /** Consumido diretamente, sem acesso a membro nomeado. */`);
        lines.push(`    ${k}: { id: '${mod.id}', expect: []${critical} },`);
    } else if (expect.length <= 3) {
        lines.push(
            `    ${k}: { id: '${mod.id}', expect: [${expect.map((m) => `'${m}'`).join(', ')}]${critical} },`,
        );
    } else {
        lines.push(`    ${k}: {`);
        lines.push(`        id: '${mod.id}',`);
        lines.push(`        expect: [`);
        for (const m of expect) lines.push(`            '${m}',`);
        lines.push(`        ],`);
        if (critical) lines.push(`        critical: true,`);
        lines.push(`    },`);
    }
}

lines.push('} as const satisfies Record<string, WAModuleSpec>;');
lines.push('');
lines.push(`/** Chave lógica de um módulo — use sempre isto, nunca a string do bundle. */
export type WAModuleKey = keyof typeof WA_MODULES;

/** Todas as chaves, para varredura e validação. */
export const WA_MODULE_KEYS = Object.keys(WA_MODULES) as WAModuleKey[];

/** Módulos cuja ausência de membro é fatal. */
export const CRITICAL_MODULE_KEYS = WA_MODULE_KEYS.filter(
    (k) => 'critical' in WA_MODULES[k],
);
`);

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, lines.join('\n'));

console.log(`gerados ${sorted.length} módulos -> ${OUT}`);
console.log(`críticos: ${sorted.filter((m) => CRITICAL.has(m.id)).length}`);
const missing = [...CRITICAL].filter((id) => !bindings.some((b) => b.id === id));
if (missing.length) console.log(`AVISO: marcados como críticos mas não encontrados: ${missing.join(', ')}`);
