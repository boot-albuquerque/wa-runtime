'use strict';

/**
 * Testes da camada de bindings.
 *
 * A página falsa executa de verdade o callback do `evaluate`, com um `window`
 * stubado — então o que está sob teste é a lógica que roda no browser, que é
 * justamente a parte que importa e a mais difícil de testar de outra forma.
 */

const assert = require('assert');

const {
    WA_MODULES,
    WA_MODULE_KEYS,
    CRITICAL_MODULE_KEYS,
    BindingsRegistry,
    BindingsContractError,
    REGISTRY_GLOBAL,
} = require('../dist/bindings');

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
const checkAsync = async (name, fn) => {
    try {
        await fn();
        console.log('ok  ', name);
        pass++;
    } catch (err) {
        console.log('FAIL', name, '->', err.message);
        process.exitCode = 1;
    }
};

/**
 * Página falsa: roda o callback com um `window` sintético.
 * @param {object} opts
 * @param {(id: string) => unknown} [opts.require] - undefined simula bundle não carregado.
 * @param {string|null} [opts.version]
 */
function fakePage({ require: requireFn, version = '2.3000.1017054665' } = {}) {
    const win = {};
    if (requireFn) win.require = requireFn;
    if (version !== null) win.Debug = { VERSION: version };

    return {
        window: win,
        async evaluate(fn, ...args) {
            const previous = globalThis.window;
            globalThis.window = win;
            try {
                return await fn(...args);
            } finally {
                if (previous === undefined) delete globalThis.window;
                else globalThis.window = previous;
            }
        },
    };
}

/** Bundle saudável: todo módulo existe com todos os membros declarados. */
function healthyRequire(overrides = {}) {
    return (id) => {
        if (id in overrides) {
            const value = overrides[id];
            if (value === '__throw__') throw new Error(`Cannot find module '${id}'`);
            return value;
        }
        const spec = Object.values(WA_MODULES).find((m) => m.id === id);
        if (!spec) throw new Error(`Cannot find module '${id}'`);
        const mod = {};
        for (const member of spec.expect) mod[member] = () => {};
        return mod;
    };
}

// --- catálogo ---

check('129 módulos catalogados', () => {
    assert.strictEqual(WA_MODULE_KEYS.length, 129);
});

check('sem ids duplicados', () => {
    const ids = WA_MODULE_KEYS.map((k) => WA_MODULES[k].id);
    assert.strictEqual(new Set(ids).size, ids.length);
});

check('todo id tem prefixo WA', () => {
    for (const k of WA_MODULE_KEYS) {
        assert.ok(WA_MODULES[k].id.startsWith('WA'), `${k}: ${WA_MODULES[k].id}`);
    }
});

check('10 módulos críticos', () => {
    assert.strictEqual(CRITICAL_MODULE_KEYS.length, 10);
    assert.ok(CRITICAL_MODULE_KEYS.includes('collections'));
    assert.ok(CRITICAL_MODULE_KEYS.includes('cmd'));
});

check('chaves não vazam a string do bundle', () => {
    // A chave lógica é o que o resto do projeto usa; se ela fosse igual ao id,
    // renomear o módulo obrigaria a mexer nos pontos de uso.
    for (const k of WA_MODULE_KEYS) {
        assert.notStrictEqual(k, WA_MODULES[k].id);
    }
});

(async () => {
    // --- bundle saudável ---

    await checkAsync('bundle saudável resolve os 129', async () => {
        const page = fakePage({ require: healthyRequire() });
        const registry = new BindingsRegistry(page);
        const report = await registry.install();

        assert.strictEqual(report.ok, true);
        assert.strictEqual(report.total, 129);
        assert.strictEqual(report.resolvedCount, 129);
        assert.deepStrictEqual(report.unresolved, []);
        assert.deepStrictEqual(report.degraded, []);
        assert.strictEqual(report.waVersion, '2.3000.1017054665');
    });

    await checkAsync('namespace instalado na página com getter', async () => {
        const page = fakePage({ require: healthyRequire() });
        await new BindingsRegistry(page).install();

        const ns = page.window[REGISTRY_GLOBAL];
        assert.ok(ns, 'namespace ausente');
        assert.ok(ns.get('collections'), 'get() não devolveu o módulo');
        assert.throws(() => ns.get('naoExiste'), /não resolvido/);
    });

    // --- módulo crítico sumiu (o cenário que motiva a camada) ---

    await checkAsync('módulo crítico ausente => fatal e assertHealthy lança', async () => {
        const page = fakePage({
            require: healthyRequire({ WAWebCollections: '__throw__' }),
        });
        const registry = new BindingsRegistry(page);
        const report = await registry.install();

        assert.strictEqual(report.ok, false);
        assert.strictEqual(report.resolvedCount, 128);
        assert.strictEqual(report.fatal.length, 1);
        assert.strictEqual(report.fatal[0].id, 'WAWebCollections');

        await assert.rejects(
            () => registry.assertHealthy(),
            (err) => {
                assert.ok(err instanceof BindingsContractError);
                // A mensagem precisa nomear o módulo: é o ponto inteiro.
                assert.match(err.message, /WAWebCollections/);
                assert.match(err.message, /módulo não existe/);
                return true;
            },
        );
    });

    await checkAsync('membro crítico ausente => degradado E fatal', async () => {
        const page = fakePage({
            require: healthyRequire({ WAWebCmd: {} }), // resolve, mas sem `Cmd`
        });
        const report = await new BindingsRegistry(page).install();

        assert.strictEqual(report.ok, false);
        assert.strictEqual(report.resolvedCount, 129, 'o módulo existe');
        assert.strictEqual(report.degraded.length, 1);
        assert.deepStrictEqual(report.degraded[0].missingMembers, ['Cmd']);
        assert.strictEqual(report.fatal.length, 1);
    });

    // --- degradação não-crítica não derruba ---

    await checkAsync('membro não-crítico ausente => degradado, mas ok', async () => {
        const page = fakePage({
            require: healthyRequire({ WALinkify: { findLink: () => {} } }), // falta findLinks
        });
        const registry = new BindingsRegistry(page);
        const report = await registry.install();

        assert.strictEqual(report.ok, true, 'não deve ser fatal');
        assert.strictEqual(report.degraded.length, 1);
        assert.deepStrictEqual(report.degraded[0].missingMembers, ['findLinks']);
        await registry.assertHealthy(); // não lança
    });

    await checkAsync('módulo não-crítico ausente não derruba o boot', async () => {
        const page = fakePage({
            require: healthyRequire({ WAWebNoteAction: '__throw__' }),
        });
        const registry = new BindingsRegistry(page);
        const report = await registry.install();

        assert.strictEqual(report.ok, true);
        assert.strictEqual(report.unresolved.length, 1);
        await registry.assertHealthy();
    });

    // --- bundle não carregou ---

    await checkAsync('window.require ausente => tudo não resolvido', async () => {
        const page = fakePage({ require: undefined, version: null });
        const report = await new BindingsRegistry(page).install();

        assert.strictEqual(report.ok, false);
        assert.strictEqual(report.resolvedCount, 0);
        assert.strictEqual(report.unresolved.length, 129);
        assert.match(report.unresolved[0].error, /window\.require indisponível/);
    });

    // --- subconjunto ---

    await checkAsync('install aceita subconjunto de chaves', async () => {
        const page = fakePage({ require: healthyRequire() });
        const report = await new BindingsRegistry(page).install(['collections', 'cmd']);

        assert.strictEqual(report.total, 2);
        assert.strictEqual(report.resolvedCount, 2);
    });

    // --- diagnóstico ---

    await checkAsync('describe() nomeia ausentes e degradados', async () => {
        const page = fakePage({
            require: healthyRequire({
                WAWebNoteAction: '__throw__',
                WALinkify: { findLink: () => {} },
            }),
        });
        const registry = new BindingsRegistry(page);

        assert.match(registry.describe(), /não instalado/);
        await registry.install();

        const text = registry.describe();
        // 128, não 127: WALinkify resolve — está degradado, não ausente.
        assert.match(text, /128\/129 resolvidos/);
        assert.match(text, /WAWebNoteAction/);
        assert.match(text, /WALinkify\[findLinks\]/);
    });

    console.log(`\n${pass} checks ok${process.exitCode ? ' (com falhas)' : ''}`);
})();
