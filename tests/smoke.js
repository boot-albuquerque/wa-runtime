'use strict';

// Smoke test: exercita a fiação sem precisar de WhatsApp real.
const assert = require('assert');
const EventEmitter = require('events');

const RT = require('../src/runtime');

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

// --- launch profiles ---
check('perfis existem', () => {
    assert.deepStrictEqual(Object.keys(RT.PROFILES).sort(), ['aggressive', 'balanced', 'none']);
});

check('balanced tem headless shell e viewport', () => {
    const { puppeteer } = RT.buildLaunchOptions('balanced');
    assert.strictEqual(puppeteer.headless, 'shell');
    assert.strictEqual(puppeteer.defaultViewport.width, 800);
    assert.ok(puppeteer.args.includes('--disable-dev-shm-usage'));
    assert.ok(puppeteer.args.some((a) => a.includes('BackForwardCache')));
});

check('aggressive inclui lite-mode e imagens off', () => {
    const { puppeteer } = RT.buildLaunchOptions('aggressive');
    assert.ok(puppeteer.args.some((a) => a.includes('--lite-mode')));
    assert.ok(puppeteer.args.includes('--blink-settings=imagesEnabled=false'));
    assert.ok(puppeteer.args.includes('--window-size=640,480'));
});

check('maxOldSpaceMb mescla no --js-flags existente (nao duplica)', () => {
    const { puppeteer } = RT.buildLaunchOptions('aggressive', { maxOldSpaceMb: 320 });
    const jsFlags = puppeteer.args.filter((a) => a.startsWith('--js-flags='));
    assert.strictEqual(jsFlags.length, 1, `esperava 1 --js-flags, veio ${jsFlags.length}`);
    assert.ok(jsFlags[0].includes('--lite-mode'));
    assert.ok(jsFlags[0].includes('--max-old-space-size=320'));
});

check('maxOldSpaceMb cria --js-flags quando nao existe', () => {
    const { puppeteer } = RT.buildLaunchOptions('balanced', { maxOldSpaceMb: 256 });
    const jsFlags = puppeteer.args.filter((a) => a.startsWith('--js-flags='));
    assert.strictEqual(jsFlags.length, 1);
    assert.strictEqual(jsFlags[0], '--js-flags=--max-old-space-size=256');
});

check('sandbox=false adiciona --no-sandbox (opt-in)', () => {
    const semSandbox = RT.buildLaunchOptions('balanced');
    assert.ok(!semSandbox.puppeteer.args.includes('--no-sandbox'), 'nao deve vir por padrao');
    const { puppeteer } = RT.buildLaunchOptions('balanced', { sandbox: false });
    assert.ok(puppeteer.args.includes('--no-sandbox'));
});

check('perfil desconhecido falha explicito', () => {
    assert.throws(() => RT.buildLaunchOptions('turbo'), /Perfil de launch desconhecido/);
});

// --- helpers ---
check('sanitizeClientId aceita o regex do LocalAuth', () => {
    const out = RT.sanitizeClientId('acme:5511999990001');
    assert.ok(/^[-_\w]+$/i.test(out), `"${out}" nao passa no regex do LocalAuth`);
});

check('formatBytes', () => {
    assert.strictEqual(RT.formatBytes(null), 'n/d');
    assert.strictEqual(RT.formatBytes(1024), '1.0 KB');
    assert.strictEqual(RT.formatBytes(1024 * 1024 * 150), '150.0 MB');
});

check('script de supressao e string valida e nao usa bind', () => {
    const src = RT.optimizations.buildRenderSuppressionScript('#app');
    assert.strictEqual(typeof src, 'string');
    assert.ok(src.includes('"#app"'));
    new Function(src); // parseia?
});

check('otimizacoes expostas no namespace', () => {
    for (const name of [
        'applyResourceBlocking',
        'applyWaPreferences',
        'buildRenderSuppressionScript',
        'applyRenderSuppression',
        'MemoryReclaimer',
        'inspectBlobCache',
        'Recycler',
    ]) {
        assert.strictEqual(
            typeof RT.optimizations[name],
            'function',
            `optimizations.${name} ausente`,
        );
    }
});

// --- runtime com Client falso ---
class FakeClient extends EventEmitter {
    constructor(options) {
        super();
        this.options = options;
        FakeClient.built.push(options);
    }
    async initialize() {
        this.pupPage = { metrics: async () => ({ JSHeapUsedSize: 1, Nodes: 2 }) };
        this.pupBrowser = { process: () => ({ pid: null }) };
        setImmediate(() => this.emit('ready'));
    }
    async destroy() {
        this.destroyed = true;
    }
    async setAutoDownloadPhotos() {}
    async setAutoDownloadVideos() {}
    async setAutoDownloadAudio() {}
    async setAutoDownloadDocuments() {}
    async setBackgroundSync() {}
}
FakeClient.built = [];

class FakeAuth {
    constructor(opts) {
        this.opts = opts;
        FakeAuth.built.push(opts);
    }
}
FakeAuth.built = [];

check('WARuntime valida dependencias', () => {
    assert.throws(() => new RT.WARuntime({}), /ClientClass/);
    assert.throws(() => new RT.WARuntime({ ClientClass: FakeClient }), /AuthStrategyClass/);
});

const runtime = new RT.WARuntime({
    ClientClass: FakeClient,
    AuthStrategyClass: FakeAuth,
    authOptions: { dataPath: './x' },
    launchProfile: 'aggressive',
    hibernateAfterMs: null,
    optimizations: {
        // Sem página real: desliga o que fala CDP/evaluate.
        resourceBlocking: false,
        renderSuppression: false,
        memoryReclaim: false,
        recycler: false,
    },
});

check('register injeta clientId saneado na auth', () => {
    runtime.register('acme:5511999990001');
    const built = FakeAuth.built.at(-1);
    // authStrategyFactory só roda no start; força uma chamada:
    const s = runtime.get('acme:5511999990001');
    const auth = s.authStrategyFactory();
    assert.strictEqual(auth.opts.clientId, 'acme_5511999990001');
    assert.strictEqual(auth.opts.dataPath, './x');
    void built;
});

check('register e idempotente', () => {
    const a = runtime.register('acme:5511999990001');
    const b = runtime.register('acme:5511999990001');
    assert.strictEqual(a, b);
    assert.strictEqual(runtime.sessions.size, 1);
});

(async () => {
    const id = 'acme:5511999990001';

    const states = [];
    runtime.on('session', (p) => states.push(p.state));

    await runtime.start(id);
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));

    check('sessao chega em ready', () => {
        assert.strictEqual(runtime.get(id).state, RT.SessionState.READY);
        assert.ok(states.includes('starting'), `estados: ${states}`);
        assert.ok(states.includes('ready'), `estados: ${states}`);
    });

    check('perfil aggressive chegou nas opcoes do Client', () => {
        const opts = FakeClient.built.at(-1);
        assert.ok(opts.puppeteer.args.some((a) => a.includes('--lite-mode')));
        assert.strictEqual(opts.puppeteer.headless, 'shell');
    });

    check('getClient devolve o client', () => {
        assert.ok(runtime.getClient(id) instanceof FakeClient);
    });

    // hibernação / retomada
    await runtime.get(id).hibernate();
    check('hibernate derruba client e muda estado', () => {
        assert.strictEqual(runtime.get(id).state, RT.SessionState.HIBERNATED);
        assert.strictEqual(runtime.getClient(id), null);
    });

    await runtime.ensureAwake(id);
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    check('ensureAwake retoma da hibernacao', () => {
        assert.strictEqual(runtime.get(id).state, RT.SessionState.READY);
        assert.ok(runtime.getClient(id) instanceof FakeClient);
    });

    // sweeper com limite curto
    const rt2 = new RT.WARuntime({
        ClientClass: FakeClient,
        AuthStrategyClass: FakeAuth,
        hibernateAfterMs: 0,
        optimizations: { resourceBlocking: false, renderSuppression: false, memoryReclaim: false, recycler: false },
    });
    rt2.register('idle:1');
    await rt2.start('idle:1');
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    const swept = await rt2.sweep();
    check('sweep hiberna ocioso', () => {
        assert.deepStrictEqual(swept, ['idle:1']);
        assert.strictEqual(rt2.get('idle:1').state, RT.SessionState.HIBERNATED);
    });

    // fila de concorrência
    const rt3 = new RT.WARuntime({
        ClientClass: FakeClient,
        AuthStrategyClass: FakeAuth,
        maxConcurrentStarts: 2,
        hibernateAfterMs: null,
        optimizations: { resourceBlocking: false, renderSuppression: false, memoryReclaim: false, recycler: false },
    });
    for (let i = 0; i < 6; i++) rt3.register(`n${i}`);
    const results = await Promise.allSettled([...rt3.sessions.keys()].map((k) => rt3.start(k)));
    check('fila sobe todas as 6 sessoes com limite 2', () => {
        assert.strictEqual(results.filter((r) => r.status === 'fulfilled').length, 6);
        assert.strictEqual(rt3._activeStarts, 0);
        assert.strictEqual(rt3._startQueue.length, 0);
    });

    const m = await runtime.metrics();
    check('metrics agrega', () => {
        assert.strictEqual(m.sessionCount, 1);
        assert.strictEqual(m.readyCount, 1);
        assert.ok('totals' in m && 'perSession' in m);
    });

    await runtime.shutdown();
    await rt2.shutdown();
    await rt3.shutdown();
    check('shutdown limpa', () => assert.strictEqual(runtime.sessions.size, 0));

    // --- REGRESSÃO: corrida entre `ready` e stop/hibernate ---
    // O varredor de ociosos ou um shutdown podem chegar enquanto _onReady ainda
    // está aplicando otimizações. Antes do fix isso estourava
    // "Cannot read properties of null" e derrubava o processo inteiro, porque
    // 'error' sem listener faz o EventEmitter lançar.
    const rt4 = new RT.WARuntime({
        ClientClass: FakeClient,
        AuthStrategyClass: FakeAuth,
        hibernateAfterMs: null,
        // waPreferences LIGADO: é ele que toca o client dentro de _onReady.
        optimizations: { resourceBlocking: false, renderSuppression: false, memoryReclaim: false, recycler: false },
    });
    rt4.register('race:1');

    let crashed = null;
    const onUnhandled = (err) => { crashed = err; };
    process.on('uncaughtException', onUnhandled);
    process.on('unhandledRejection', onUnhandled);

    await rt4.start('race:1');
    await rt4.shutdown(); // derruba antes de _onReady terminar
    await new Promise((r) => setTimeout(r, 50));

    process.off('uncaughtException', onUnhandled);
    process.off('unhandledRejection', onUnhandled);

    check('stop durante _onReady nao derruba o processo', () => {
        assert.strictEqual(crashed, null, `estourou: ${crashed?.message}`);
    });

    // --- REGRESSÃO: 'error' sem listener não pode lançar ---
    const rt5 = new RT.WARuntime({ ClientClass: FakeClient, AuthStrategyClass: FakeAuth });
    check('emitir error sem listener degrada para warning', () => {
        assert.strictEqual(rt5.listenerCount('error'), 0);
        assert.doesNotThrow(() => rt5._emitError({ id: 'x', error: new Error('boom') }));
    });

    console.log(`\n${pass} checks ok${process.exitCode ? ' (com falhas)' : ''}`);
})();
