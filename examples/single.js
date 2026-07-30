'use strict';

/**
 * Uma sessão, com todas as otimizações ligadas.
 *
 * Rode duas vezes — uma com launchProfile 'none' e outra com 'aggressive' — e
 * compare as métricas. Sem essa comparação você não sabe qual alavanca pagou.
 */

const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal'); // opcional: npm i qrcode-terminal

const { WARuntime, formatBytes } = require('../src/runtime');

const runtime = new WARuntime({
    ClientClass: Client,
    AuthStrategyClass: LocalAuth,
    authOptions: { dataPath: './.sessions' },

    launchProfile: process.env.WA_PROFILE || 'balanced',

    // Sessão única: não faz sentido hibernar.
    hibernateAfterMs: null,
});

async function main() {
    const session = runtime.register('demo');

    session.on('qr', (qr) => {
        console.log('\nEscaneie o QR:\n');
        qrcode.generate(qr, { small: true });
    });

    session.on('optimized', (r) => {
        console.log('\nOtimizações aplicadas:');
        console.log('  preferências WA:', r.waPreferences?.applied?.join(', ') || 'nenhuma');
        if (r.waPreferences?.failed?.length) {
            console.log('  falharam:', r.waPreferences.failed);
        }
        console.log('  render suprimido:', r.renderSuppression?.suppressed);
    });

    session.on('ready', async () => {
        console.log('\nSessão pronta.');

        // Baseline logo após ready — é o número a comparar entre perfis.
        await report('baseline');

        // Deriva: acompanhe ao longo do tempo. É outro problema, com outra causa.
        setInterval(() => report('deriva').catch(() => {}), 10 * 60 * 1000);
    });

    session.on('message', async (msg) => {
        if (msg.body === '!ping') await msg.reply('pong');
    });

    await runtime.start('demo');
}

async function report(label) {
    const m = await runtime.get('demo').metrics();
    if (!m) return;
    console.log(
        `[${label}] heap JS: ${formatBytes(m.jsHeapUsedBytes)} | ` +
            `RSS total: ${formatBytes(m.totalRssBytes)} | ` +
            `nós DOM: ${m.domNodes ?? 'n/d'} | ` +
            `processos: ${m.processCount ?? 'n/d'}`,
    );
}

main().catch((err) => {
    console.error('falhou:', err);
    process.exit(1);
});

process.on('SIGINT', async () => {
    console.log('\nencerrando...');
    await runtime.shutdown();
    process.exit(0);
});
