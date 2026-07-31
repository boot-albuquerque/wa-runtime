'use strict';

/**
 * Gera o inventário de migração a partir do baseline vendorizado.
 *
 * Saída: spec/api.json — a lista completa do que precisa existir para haver
 * paridade, com o acoplamento de cada método aos módulos internos do WhatsApp
 * Web e o status do port. É o rastreador da reescrita e o checklist de paridade.
 *
 * Regenerar: npm run gen:spec
 */

const fs = require('fs');
const path = require('path');

const VENDOR = path.resolve(__dirname, '../vendor/whatsapp-web.js');
const OUT_DIR = path.resolve(__dirname, '../spec');

/** Remove comentários e literais de string para o contador de chaves não se perder. */
function stripNoise(code) {
    return code
        .replace(/\/\*[\s\S]*?\*\//g, (m) => ' '.repeat(m.length))
        .replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length))
        .replace(/`(?:\\.|[^`\\])*`/g, (m) => ' '.repeat(m.length))
        .replace(/'(?:\\.|[^'\\\n])*'/g, (m) => "''" + ' '.repeat(Math.max(0, m.length - 2)))
        .replace(/"(?:\\.|[^"\\\n])*"/g, (m) => '""' + ' '.repeat(Math.max(0, m.length - 2)));
}

/** Fim do par delimitador que começa em `openIdx`. */
function matchPair(masked, openIdx, open = '{', close = '}') {
    let depth = 0;
    for (let i = openIdx; i < masked.length; i++) {
        const c = masked[i];
        if (c === open) depth++;
        else if (c === close) {
            depth--;
            if (depth === 0) return i;
        }
    }
    return masked.length - 1;
}

const matchBrace = (masked, openIdx) => matchPair(masked, openIdx, '{', '}');

/** Remove só comentários. Strings ficam: em .d.ts elas são tipos (`'chat' | 'group'`). */
function stripComments(code) {
    return code
        .replace(/\/\*[\s\S]*?\*\//g, (m) => ' '.repeat(m.length))
        .replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length));
}

/**
 * Divide um bloco de declarações em `;` de profundidade zero.
 * Split ingênuo quebraria em tipos de objeto inline (`{ a: string; b: number }`).
 *
 * `<`/`>` de propósito não contam como delimitador: o `>` de `=> void` faria a
 * profundidade ficar negativa e engolir o resto do bloco.
 */
function splitTopLevel(block) {
    const out = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < block.length; i++) {
        const c = block[i];
        if (c === '(' || c === '{' || c === '[') depth++;
        else if (c === ')' || c === '}' || c === ']') depth--;
        else if (c === ';' && depth === 0) {
            out.push(block.slice(start, i));
            start = i + 1;
        }
    }
    if (start < block.length) out.push(block.slice(start));
    return out;
}

const lineOf = (code, idx) => code.slice(0, idx).split('\n').length;

/** Tira o espaço que sobra quando a lista de parâmetros vinha quebrada em linhas. */
const normalizeParams = (params) =>
    params
        .replace(/^\(\s+/, '(')
        .replace(/\s*,?\s*\)$/, ')') // vírgula pendente de lista multilinha
        .replace(/\s*,\s*/g, ', ');

/**
 * Extrai métodos de uma classe em um arquivo JS.
 * O `require()` das strings originais é buscado no código real, não no mascarado.
 */
function extractMethods(code, relPath) {
    const masked = stripNoise(code);
    const methods = [];

    // `async name(`, `name(`, `get name(`, `static name(` no nível de classe (4 espaços de indent).
    const re = /\n {4}(static\s+)?(async\s+)?(get\s+|set\s+)?([A-Za-z_$][\w$]*)\s*\(/g;
    let m;

    while ((m = re.exec(masked)) !== null) {
        const [, isStatic, isAsync, accessor, name] = m;
        if (name === 'constructor' || name === 'if' || name === 'for' || name === 'while') continue;

        const parenIdx = masked.indexOf('(', m.index + m[0].length - 1);
        const braceIdx = masked.indexOf('{', parenIdx);
        if (braceIdx === -1) continue;

        const endIdx = matchBrace(masked, braceIdx);
        const body = code.slice(braceIdx, endIdx + 1);

        const usesModules = [
            ...new Set(
                [...body.matchAll(/require\(\s*'(WA[A-Za-z0-9_.]*)'\s*\)/g)].map((x) => x[1]),
            ),
        ].sort();

        const closeParen = matchPair(masked, parenIdx, '(', ')');
        const params = code.slice(parenIdx + 1, closeParen).replace(/\s+/g, ' ').trim();

        methods.push({
            name,
            kind: accessor ? accessor.trim() : 'method',
            async: Boolean(isAsync),
            static: Boolean(isStatic),
            params: params.replace(/\s+/g, ' ').slice(0, 200),
            usesModules,
            evaluateCalls: (body.match(/\.evaluate(?:Handle)?\(/g) || []).length,
            source: `${relPath}:${lineOf(code, m.index)}`,
            bodyLines: body.split('\n').length,
            status: 'pending',
        });
    }

    return methods;
}

/**
 * Assinaturas declaradas no index.d.ts, por tipo.
 *
 * O upstream declara só 11 `class` — as estruturas (Message, Chat, Contact,
 * Channel…) são `interface`. Ignorar isso deixava 184 dos 266 métodos sem
 * assinatura.
 */
function extractTypings() {
    const dts = fs.readFileSync(path.join(VENDOR, 'index.d.ts'), 'utf8');
    const masked = stripNoise(dts);
    const byClass = {};

    const classRe = /export (?:class|interface) ([A-Za-z_$][\w$]*)[^{]*\{/g;
    let c;
    while ((c = classRe.exec(masked)) !== null) {
        const className = c[1];
        const open = masked.indexOf('{', c.index + c[0].length - 1);
        const end = matchBrace(masked, open);
        const block = dts.slice(open + 1, end);

        const sigs = {};
        // Declarações podem ocupar várias linhas; achata e divide em `;` de
        // profundidade zero antes de casar.
        for (const raw of splitTopLevel(stripComments(block))) {
            const flat = raw.replace(/\s+/g, ' ').trim();
            if (!flat) continue;

            const s = flat.match(
                /^(?:public |private |protected |readonly |static |declare )*([A-Za-z_$][\w$]*)(\?)?\s*(\(.*\))?\s*:\s*(.+)$/,
            );
            if (!s || s[1] === 'constructor') continue;

            sigs[s[1]] = {
                optional: s[2] === '?',
                kind: s[3] ? 'method' : 'property',
                signature: `${s[1]}${normalizeParams(s[3] ?? '')}: ${s[4].trim()}`,
            };
        }
        byClass[className] = sigs;
    }

    return byClass;
}

function walk(dir) {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const p = path.join(dir, e.name);
        return e.isDirectory() ? walk(p) : p.endsWith('.js') ? [p] : [];
    });
}

// ---------------------------------------------------------------------------

const upstreamCommit = fs
    .readFileSync(path.join(VENDOR, 'UPSTREAM_COMMIT'), 'utf8')
    .trim()
    .split('\n');
const upstreamPkg = JSON.parse(fs.readFileSync(path.join(VENDOR, 'package.json'), 'utf8'));
const typings = extractTypings();

const surfaces = {};
let totalMethods = 0;

for (const file of walk(path.join(VENDOR, 'src'))) {
    const rel = path.relative(VENDOR, file).replace(/\\/g, '/');
    const code = fs.readFileSync(file, 'utf8');
    const methods = extractMethods(code, rel);
    if (methods.length === 0) continue;

    const surfaceName = path.basename(file, '.js');
    for (const method of methods) {
        const typed = typings[surfaceName]?.[method.name];
        if (typed) method.signature = typed.signature;
    }

    surfaces[surfaceName] = {
        source: rel,
        layer: rel.startsWith('src/structures/')
            ? 'domain'
            : rel.startsWith('src/authStrategies/')
              ? 'auth'
              : rel.startsWith('src/webCache/')
                ? 'page'
                : rel === 'src/Client.js'
                  ? 'client'
                  : 'support',
        typed: Boolean(typings[surfaceName]),
        methodCount: methods.length,
        methods,
    };
    totalMethods += methods.length;
}

// Eventos do Constants.js
const constants = fs.readFileSync(path.join(VENDOR, 'src/util/Constants.js'), 'utf8');
const eventsBlock = constants.match(/exports\.Events = \{([\s\S]*?)\n\};/);
const events = eventsBlock
    ? [...eventsBlock[1].matchAll(/([A-Z_]+):\s*'([^']+)'/g)].map((m) => ({
          key: m[1],
          name: m[2],
          status: 'pending',
      }))
    : [];

const bindings = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'bindings.json'), 'utf8'));

const spec = {
    $schema: './api.schema.json',
    generatedBy: 'tools/gen-spec.js',
    baseline: {
        project: 'whatsapp-web.js',
        version: upstreamPkg.version,
        commit: upstreamCommit[0],
        describe: upstreamCommit[1] ?? null,
        license: 'Apache-2.0',
        vendoredAt: 'vendor/whatsapp-web.js',
    },
    summary: {
        surfaces: Object.keys(surfaces).length,
        methods: totalMethods,
        events: events.length,
        waModules: bindings.length,
        ported: 0,
        pending: totalMethods,
    },
    layers: {
        bindings: { status: 'done', description: 'Única fronteira com os internos do WhatsApp Web' },
        page: { status: 'pending', description: 'Injeção, CDP, ciclo de vida da página' },
        domain: { status: 'pending', description: 'Estruturas puras, testáveis sem browser' },
        client: { status: 'pending', description: 'API pública' },
        auth: { status: 'pending', description: 'Estratégias de autenticação e persistência' },
        runtime: { status: 'partial', description: 'Pool, hibernação, memória — funciona, em JS' },
    },
    waModules: bindings.map((b) => ({ id: b.id, expect: b.expect, usedBy: b.files })),
    events,
    surfaces,
};

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, 'api.json'), JSON.stringify(spec, null, 2));

console.log(`baseline: whatsapp-web.js v${upstreamPkg.version} @ ${upstreamCommit[0].slice(0, 7)}`);
console.log(`superfícies: ${spec.summary.surfaces}`);
console.log(`métodos:     ${spec.summary.methods}`);
console.log(`eventos:     ${spec.summary.events}`);
console.log(`módulos WA:  ${spec.summary.waModules}`);
console.log(`\nmétodos por camada:`);
const byLayer = {};
for (const s of Object.values(surfaces)) {
    byLayer[s.layer] = (byLayer[s.layer] ?? 0) + s.methodCount;
}
for (const [layer, n] of Object.entries(byLayer).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${layer.padEnd(10)} ${n}`);
}
console.log(`\n-> spec/api.json`);
