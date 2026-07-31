'use strict';

/**
 * Testes do spec e das regras normativas da arquitetura.
 *
 * O mais importante aqui é a R1: nenhum arquivo fora de `bindings/` pode
 * escrever `window.require(`. Se essa regra vazar, o projeto vira o wwebjs com
 * tipos e a fronteira isolada deixa de valer. Regra que não é testada é
 * comentário.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const spec = require('../spec/api.json');
const { WA_MODULES, WA_MODULE_KEYS } = require('../dist/bindings');

let pass = 0;
const check = (name, fn) => {
    try {
        fn();
        console.log('ok  ', name);
        pass++;
    } catch (err) {
        console.log('FAIL', name, '->', err.message);
        process.exitCode = 1;
    }
};

function walk(dir, ext) {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) return walk(p, ext);
        return ext.some((x) => p.endsWith(x)) ? [p] : [];
    });
}

// --- R1: fronteira única ---

/**
 * Dívida conhecida da R1, a zerar quando `runtime/` for portado e passar a
 * consumir `bindings/`.
 *
 * A asserção é de igualdade exata, de propósito: se um arquivo novo violar, o
 * teste falha; se alguém quitar a dívida, o teste também falha, forçando a
 * atualização da lista. Uma exceção que ninguém revisita vira regra.
 */
const R1_KNOWN_DEBT = {
    'src/runtime/optimizations/memoryReclaim.js':
        'acessa WAWebMediaInMemoryBlobCache e WAWebCollections direto; migra para bindings/ no port de runtime/',
};

/** Menção em comentário não é violação — a documentação cita a regra. */
const stripComments = (code) =>
    code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');

check('R1: window.require só existe em bindings/ (fora a dívida registrada)', () => {
    const offenders = {};
    for (const file of walk(path.join(ROOT, 'src'), ['.ts', '.js'])) {
        const rel = path.relative(ROOT, file).replace(/\\/g, '/');
        if (rel.startsWith('src/bindings/')) continue;

        const code = stripComments(fs.readFileSync(file, 'utf8')).replace(/\s+/g, ' ');
        const hits = [...code.matchAll(/window\s*\.\s*require\s*\(\s*'([^']*)'/g)].map(
            (m) => m[1],
        );
        if (hits.length > 0) offenders[rel] = [...new Set(hits)].sort();
    }

    const found = Object.keys(offenders).sort();
    const expected = Object.keys(R1_KNOWN_DEBT).sort();

    assert.deepStrictEqual(
        found,
        expected,
        found.length > expected.length
            ? `violação NOVA da fronteira única: ${found.filter((f) => !expected.includes(f)).join(', ')}`
            : `dívida quitada — remova de R1_KNOWN_DEBT: ${expected.filter((e) => !found.includes(e)).join(', ')}`,
    );
});

check('R3: bindings/ não importa Puppeteer', () => {
    for (const file of walk(path.join(ROOT, 'src/bindings'), ['.ts'])) {
        const code = fs.readFileSync(file, 'utf8');
        assert.ok(
            !/from\s+'puppeteer|require\('puppeteer/.test(code),
            `${path.basename(file)} importa puppeteer — quebra a testabilidade sem browser`,
        );
    }
});

// --- consistência spec <-> bindings ---

check('spec e modules.ts descrevem os mesmos módulos', () => {
    const fromSpec = spec.waModules.map((m) => m.id).sort();
    const fromCode = WA_MODULE_KEYS.map((k) => WA_MODULES[k].id).sort();
    assert.deepStrictEqual(fromSpec, fromCode);
});

check('baseline aponta para um commit concreto', () => {
    assert.match(spec.baseline.commit, /^[0-9a-f]{40}$/);
    assert.strictEqual(spec.baseline.license, 'Apache-2.0');
    const vendored = path.join(ROOT, spec.baseline.vendoredAt);
    assert.ok(fs.existsSync(vendored), 'baseline vendorizado ausente');
    assert.ok(
        fs.existsSync(path.join(vendored, 'LICENSE')),
        'LICENSE do baseline não preservada — exigência da Apache-2.0',
    );
});

check('somatório do resumo bate com as superfícies', () => {
    const total = Object.values(spec.surfaces).reduce((a, s) => a + s.methodCount, 0);
    assert.strictEqual(total, spec.summary.methods);
    assert.strictEqual(
        spec.summary.ported + spec.summary.pending,
        spec.summary.methods,
    );
});

check('todo método tem origem rastreável e status válido', () => {
    const validStatus = new Set(['pending', 'porting', 'ported', 'dropped']);
    for (const [name, surface] of Object.entries(spec.surfaces)) {
        for (const m of surface.methods) {
            assert.match(m.source, /^src\/.+:\d+$/, `${name}.${m.name}: source inválido`);
            assert.ok(validStatus.has(m.status), `${name}.${m.name}: status "${m.status}"`);
            assert.ok(Array.isArray(m.usesModules), `${name}.${m.name}: usesModules`);
        }
    }
});

check('módulos citados pelos métodos existem no catálogo', () => {
    const known = new Set(spec.waModules.map((m) => m.id));
    const unknown = new Set();
    for (const surface of Object.values(spec.surfaces)) {
        for (const m of surface.methods) {
            for (const id of m.usesModules) if (!known.has(id)) unknown.add(id);
        }
    }
    assert.deepStrictEqual([...unknown], []);
});

check('camadas do spec são as declaradas na arquitetura', () => {
    const declared = new Set(Object.keys(spec.layers));
    const used = new Set(Object.values(spec.surfaces).map((s) => s.layer));
    for (const layer of used) {
        assert.ok(
            declared.has(layer) || layer === 'support',
            `camada "${layer}" usada mas não declarada`,
        );
    }
});

check('eventos do baseline catalogados', () => {
    assert.strictEqual(spec.events.length, spec.summary.events);
    assert.ok(spec.events.some((e) => e.name === 'message'));
    assert.ok(spec.events.some((e) => e.name === 'qr'));
});

// --- alvo de paridade ---

check('inventário cobre o alvo declarado', () => {
    assert.ok(spec.summary.methods >= 260, `só ${spec.summary.methods} métodos`);
    assert.strictEqual(spec.surfaces.Client.methodCount, 86);
    assert.strictEqual(spec.summary.waModules, 129);
});

check('métodos de maior acoplamento identificáveis para priorização', () => {
    const all = Object.values(spec.surfaces).flatMap((s) => s.methods);
    const hot = all.filter((m) => m.usesModules.length >= 3);
    // O processo de port prioriza por acoplamento decrescente; se ninguém tem
    // acoplamento relevante, a extração quebrou.
    assert.ok(hot.length >= 5, `só ${hot.length} métodos com 3+ módulos`);
});

console.log(`\n${pass} checks ok${process.exitCode ? ' (com falhas)' : ''}`);
