'use strict';

/**
 * Vários tenants, cada um com vários números.
 *
 * O ponto do exemplo é o padrão de acesso: nunca use `getClient()` direto vindo
 * de uma requisição — passe por `ensureAwake()`, que retoma da hibernação e
 * marca atividade. Sem isso o varredor derruba sessões que estão em uso.
 */

const { Client, LocalAuth } = require('whatsapp-web.js');

const { WARuntime } = require('../src/runtime');

const TENANTS = [
    { tenant: 'acme', numbers: ['5511999990001', '5511999990002'] },
    { tenant: 'globex', numbers: ['5511999990003'] },
];

const runtime = new WARuntime({
    ClientClass: Client,
    AuthStrategyClass: LocalAuth,
    authOptions: { dataPath: './.sessions' },

    launchProfile: 'aggressive',

    // Subir Chromium é caro em CPU e I/O. Enfileirar evita que 50 sessões
    // subindo juntas façam todas demorarem ou estourarem timeout.
    maxConcurrentStarts: 2,

    // O maior ganho por real investido em multi-tenant: a maioria dos números
    // não tem tráfego na maior parte do tempo.
    hibernateAfterMs: 30 * 60 * 1000,
    sweepIntervalMs: 60 * 1000,

    optimizations: {
        memoryReclaim: { intervalMs: 5 * 60 * 1000, keepMessages: 300 },
        recycler: { maxAgeMs: 6 * 60 * 60 * 1000 },
    },
});

const sessionId = (tenant, number) => `${tenant}:${number}`;

runtime.on('session', ({ id, state }) => console.log(`[${id}] ${state}`));
runtime.on('hibernate', ({ id, idleMs }) =>
    console.log(`[${id}] hibernada após ${Math.round(idleMs / 60000)}min ociosa`),
);
runtime.on('recycle', ({ id, ageMs, ok }) =>
    console.log(`[${id}] renderer reciclado (${Math.round(ageMs / 3600000)}h) ok=${ok}`),
);
runtime.on('error', ({ id, error }) => console.error(`[${id ?? 'runtime'}]`, error.message));

async function main() {
    for (const { tenant, numbers } of TENANTS) {
        for (const number of numbers) {
            const id = sessionId(tenant, number);
            const session = runtime.register(id);
            session.on('qr', (qr) =>
                console.log(`[${id}] QR pendente (${qr.slice(0, 24)}...)`),
            );
        }
    }

    runtime.startSweeper();

    // Sobe todas — a fila cuida da concorrência.
    await Promise.allSettled(
        [...runtime.sessions.keys()].map((id) => runtime.start(id)),
    );

    setInterval(async () => {
        const m = await runtime.metrics();
        console.log(
            `\n${m.readyCount} ativas / ${m.hibernatedCount} hibernadas / ${m.sessionCount} total`,
        );
        console.log(
            `heap JS somado: ${m.totals.jsHeapUsedHuman} | RSS somado: ${m.totals.totalRssHuman}`,
        );
    }, 5 * 60 * 1000);
}

/** É assim que seu backend HTTP deve pegar um client. */
async function sendMessage(tenant, number, to, body) {
    const id = sessionId(tenant, number);
    const session = await runtime.ensureAwake(id); // retoma se hibernada
    return session.client.sendMessage(to, body);
}

module.exports = { runtime, sendMessage };

if (require.main === module) {
    main().catch((err) => {
        console.error('falhou:', err);
        process.exit(1);
    });

    process.on('SIGINT', async () => {
        console.log('\nencerrando...');
        await runtime.shutdown();
        process.exit(0);
    });
}
