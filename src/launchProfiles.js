'use strict';

/**
 * Perfis de launch do Chromium.
 *
 * A restrição que define este arquivo: documentos de StoragePartitions diferentes
 * nunca compartilham renderer process no Chromium. Multi-sessão exige storage
 * isolado, logo cada sessão paga um renderer inteiro. Não há pooling de renderer
 * possível — todo ganho tem que vir de encolher o renderer individual.
 *
 * Por isso NÃO estão aqui: --single-process (instável e mata o isolamento entre
 * tenants), --process-per-site (inócuo entre contextos distintos),
 * --memory-pressure-off (é o inverso do que queremos) e --jitless (~1,7% de
 * ganho de heap e degrada a criptografia).
 */

/** Flags seguras: nada aqui altera semântica da página. */
const BASE_ARGS = [
    '--disable-dev-shm-usage',
    '--disable-gpu',
    '--disable-software-rasterizer',
    '--disable-accelerated-2d-canvas',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-client-side-phishing-detection',
    '--disable-component-update',
    '--disable-default-apps',
    '--disable-hang-monitor',
    '--disable-breakpad',
    '--disable-sync',
    '--disable-translate',
    '--metrics-recording-only',
    '--mute-audio',
    '--no-first-run',
    '--no-default-browser-check',
    // BackForwardCache retém páginas inteiras em memória após navegação.
    '--disable-features=Translate,BackForwardCache,AcceptCHFrame,MediaRouter,OptimizationHints,InterestFeedContentSuggestions',
];

/**
 * Flags agressivas: trocam memória por comportamento observável.
 * `--js-flags=--lite-mode` desliga o compilador otimizador do V8 (~22% do heap,
 * custo de CPU aceitável para carga dominada por I/O).
 * `imagesEnabled=false` mata a decodificação de imagem na própria engine, o que
 * é mais barato que interceptar as requisições.
 */
const AGGRESSIVE_ARGS = [
    '--js-flags=--lite-mode',
    '--blink-settings=imagesEnabled=false',
    '--renderer-process-limit=1',
];

const PROFILES = {
    /** Sem alterações. Use como linha de base ao medir. */
    none: { args: [], headless: true, viewport: null },

    /** Padrão. Só flags seguras. */
    balanced: {
        args: BASE_ARGS,
        headless: 'shell',
        viewport: { width: 800, height: 600 },
    },

    /** Máxima economia. Valide contra seus fluxos antes de ir a produção. */
    aggressive: {
        args: [...BASE_ARGS, ...AGGRESSIVE_ARGS],
        headless: 'shell',
        // Não desça de ~500px de largura: abaixo disso o WhatsApp Web entra
        // no layout mobile e alguns fluxos mudam.
        viewport: { width: 640, height: 480 },
    },
};

/**
 * Monta as opções de puppeteer para um perfil.
 *
 * @param {string} profileName - 'none' | 'balanced' | 'aggressive'
 * @param {object} [overrides]
 * @param {boolean} [overrides.sandbox=true] - false adiciona --no-sandbox.
 *   Só desligue em container já isolado: é um downgrade real de segurança.
 * @param {number} [overrides.maxOldSpaceMb] - teto do heap V8 do renderer.
 *   Abaixo de ~256MB o WhatsApp Web tende a estourar em contas com histórico.
 * @param {string[]} [overrides.extraArgs]
 * @param {object} [overrides.puppeteer] - mesclado por último.
 * @returns {{puppeteer: object, viewport: object|null}}
 */
function buildLaunchOptions(profileName = 'balanced', overrides = {}) {
    const profile = PROFILES[profileName];
    if (!profile) {
        throw new Error(
            `Perfil de launch desconhecido: "${profileName}". Use: ${Object.keys(PROFILES).join(', ')}`,
        );
    }

    const {
        sandbox = true,
        maxOldSpaceMb,
        extraArgs = [],
        puppeteer: puppeteerOverrides = {},
    } = overrides;

    const args = [...profile.args];

    if (!sandbox) args.push('--no-sandbox', '--disable-setuid-sandbox');

    if (maxOldSpaceMb) {
        // Mescla com um --js-flags já presente em vez de duplicar a flag:
        // o Chromium só respeita a última ocorrência.
        const idx = args.findIndex((a) => a.startsWith('--js-flags='));
        const extra = `--max-old-space-size=${maxOldSpaceMb}`;
        if (idx >= 0) args[idx] = `${args[idx]} ${extra}`;
        else args.push(`--js-flags=${extra}`);
    }

    if (profile.viewport) {
        args.push(
            `--window-size=${profile.viewport.width},${profile.viewport.height}`,
        );
    }

    args.push(...extraArgs);

    return {
        puppeteer: {
            headless: profile.headless,
            defaultViewport: profile.viewport,
            args,
            ...puppeteerOverrides,
        },
        viewport: profile.viewport,
    };
}

module.exports = { buildLaunchOptions, PROFILES, BASE_ARGS, AGGRESSIVE_ARGS };
