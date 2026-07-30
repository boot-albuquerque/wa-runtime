'use strict';

const EventEmitter = require('events');

const { Session, SessionState } = require('./Session');
const { formatBytes } = require('./metrics');

/** LocalAuth só aceita clientId alfanumérico, `_` e `-`. */
function sanitizeClientId(id) {
    return String(id).replace(/[^-_\w]/g, '_');
}

/**
 * Orquestrador multi-tenant.
 *
 * Duas responsabilidades que não cabem numa sessão isolada:
 *
 *  1. **Hibernação de ociosos** — em multi-tenant a maioria dos números não tem
 *     tráfego. Derrubar o Chromium de quem está parado e religar sob demanda é
 *     o maior ganho por real investido de todo o conjunto.
 *  2. **Limite de concorrência na subida** — subir 50 Chromiums simultâneos
 *     satura CPU e I/O e faz todas as sessões demorarem ou falharem. As subidas
 *     são enfileiradas.
 *
 * @fires WARuntime#session
 * @fires WARuntime#hibernate
 * @fires WARuntime#error
 */
class WARuntime extends EventEmitter {
    /**
     * @param {object} config
     * @param {Function} config.ClientClass - o `Client` do whatsapp-web.js.
     * @param {Function} config.AuthStrategyClass - normalmente `LocalAuth`.
     * @param {object} [config.authOptions] - base passada à auth strategy
     *   (ex.: `{ dataPath: './.sessions' }`). O `clientId` é injetado por sessão.
     * @param {string} [config.launchProfile='balanced']
     * @param {object} [config.launchOverrides]
     * @param {object} [config.optimizations]
     * @param {object} [config.clientOptions]
     * @param {number} [config.maxConcurrentStarts=2] - subidas simultâneas.
     * @param {number|null} [config.hibernateAfterMs=1800000] - ocioso para
     *   hibernar (30 min). null desliga.
     * @param {number} [config.sweepIntervalMs=60000]
     */
    constructor(config) {
        super();

        if (typeof config?.ClientClass !== 'function') {
            throw new Error('WARuntime requer ClientClass (o Client do whatsapp-web.js)');
        }
        if (typeof config?.AuthStrategyClass !== 'function') {
            throw new Error('WARuntime requer AuthStrategyClass (ex.: LocalAuth)');
        }

        this.ClientClass = config.ClientClass;
        this.AuthStrategyClass = config.AuthStrategyClass;
        this.authOptions = config.authOptions ?? {};
        this.launchProfile = config.launchProfile ?? 'balanced';
        this.launchOverrides = config.launchOverrides ?? {};
        this.optimizations = config.optimizations ?? {};
        this.clientOptions = config.clientOptions ?? {};

        this.maxConcurrentStarts = config.maxConcurrentStarts ?? 2;
        this.hibernateAfterMs =
            config.hibernateAfterMs === null
                ? null
                : (config.hibernateAfterMs ?? 30 * 60 * 1000);
        this.sweepIntervalMs = config.sweepIntervalMs ?? 60 * 1000;

        /** @type {Map<string, Session>} */
        this.sessions = new Map();

        this._startQueue = [];
        this._activeStarts = 0;
        this._sweepTimer = null;
        this._stopping = false;
    }

    /**
     * Emite 'error' sem derrubar o processo.
     *
     * O EventEmitter do Node lança quando 'error' não tem listener. Num runtime
     * multi-tenant isso mataria todas as sessões porque uma teve um soluço —
     * exatamente o oposto do objetivo. Sem listener, degrada para warning.
     */
    _emitError(payload) {
        if (this.listenerCount('error') > 0) {
            this.emit('error', payload);
            return;
        }
        const message = payload?.error?.message ?? payload?.error ?? payload;
        console.warn(`[wa-runtime] ${payload?.id ?? 'runtime'}: ${message}`);
    }

    /**
     * Registra uma sessão sem subir. Use `start(id)` depois, ou `launch()` para
     * registrar e subir de uma vez.
     *
     * @param {string} id
     * @param {object} [overrides] - sobrescreve config do runtime nesta sessão.
     * @returns {Session}
     */
    register(id, overrides = {}) {
        if (this.sessions.has(id)) return this.sessions.get(id);

        const clientId = sanitizeClientId(id);

        const session = new Session({
            id,
            ClientClass: this.ClientClass,
            authStrategyFactory: () =>
                new this.AuthStrategyClass({
                    ...this.authOptions,
                    ...(overrides.authOptions ?? {}),
                    clientId,
                }),
            launchProfile: overrides.launchProfile ?? this.launchProfile,
            launchOverrides: { ...this.launchOverrides, ...(overrides.launchOverrides ?? {}) },
            optimizations: { ...this.optimizations, ...(overrides.optimizations ?? {}) },
            clientOptions: { ...this.clientOptions, ...(overrides.clientOptions ?? {}) },
        });

        session.on('state', (payload) => this.emit('session', payload));
        session.on('error', (err) => this._emitError({ id, error: err }));
        session.on('recycle', (payload) => this.emit('recycle', payload));

        this.sessions.set(id, session);
        return session;
    }

    /** @param {string} id */
    get(id) {
        return this.sessions.get(id) ?? null;
    }

    /**
     * Client do whatsapp-web.js de uma sessão pronta.
     * Retorna null se a sessão não existe ou está hibernada.
     * @param {string} id
     */
    getClient(id) {
        return this.sessions.get(id)?.client ?? null;
    }

    /** Registra e sobe. @param {string} id @param {object} [overrides] */
    async launch(id, overrides = {}) {
        const session = this.register(id, overrides);
        await this.start(id);
        return session;
    }

    /**
     * Sobe uma sessão registrada, respeitando o limite de concorrência.
     * @param {string} id
     * @returns {Promise<Session>}
     */
    start(id) {
        const session = this.sessions.get(id);
        if (!session) return Promise.reject(new Error(`Sessão desconhecida: ${id}`));

        return new Promise((resolve, reject) => {
            this._startQueue.push({ session, resolve, reject });
            this._drainStartQueue();
        });
    }

    _drainStartQueue() {
        while (
            this._activeStarts < this.maxConcurrentStarts &&
            this._startQueue.length > 0
        ) {
            const { session, resolve, reject } = this._startQueue.shift();
            this._activeStarts++;

            const run =
                session.state === SessionState.HIBERNATED
                    ? session.resume()
                    : session.start();

            run.then(resolve, reject).finally(() => {
                this._activeStarts--;
                this._drainStartQueue();
            });
        }
    }

    /**
     * Garante que a sessão está de pé, retomando da hibernação se preciso.
     * É o método a chamar antes de usar o client vindo de uma requisição HTTP.
     *
     * @param {string} id
     * @returns {Promise<Session>}
     */
    async ensureAwake(id) {
        const session = this.sessions.get(id);
        if (!session) throw new Error(`Sessão desconhecida: ${id}`);

        session.touch();
        if (session.state === SessionState.READY) return session;
        return this.start(id);
    }

    /** Inicia o varredor de ociosos. */
    startSweeper() {
        if (this._sweepTimer || this.hibernateAfterMs === null) return;
        this._sweepTimer = setInterval(() => {
            this.sweep().catch((err) => this._emitError({ error: err }));
        }, this.sweepIntervalMs);
        if (typeof this._sweepTimer.unref === 'function') this._sweepTimer.unref();
    }

    stopSweeper() {
        if (this._sweepTimer) {
            clearInterval(this._sweepTimer);
            this._sweepTimer = null;
        }
    }

    /**
     * Hiberna todas as sessões ociosas além do limite.
     * @returns {Promise<string[]>} ids hibernados neste ciclo.
     */
    async sweep() {
        if (this.hibernateAfterMs === null || this._stopping) return [];

        const now = Date.now();
        const candidates = [...this.sessions.values()].filter(
            (s) =>
                s.state === SessionState.READY &&
                now - s.lastActivityAt >= this.hibernateAfterMs,
        );

        const hibernated = [];
        for (const session of candidates) {
            try {
                await session.hibernate();
                hibernated.push(session.id);
                this.emit('hibernate', {
                    id: session.id,
                    idleMs: now - session.lastActivityAt,
                });
            } catch (err) {
                this._emitError({ id: session.id, error: err });
            }
        }

        return hibernated;
    }

    /**
     * Snapshot agregado. `perSession` traz o detalhe; `totals` a soma do que
     * estiver disponível na plataforma.
     */
    async metrics() {
        const perSession = await Promise.all(
            [...this.sessions.values()].map(async (session) => ({
                ...session.describe(),
                memory: await session.metrics(),
            })),
        );

        const live = perSession.filter((s) => s.memory);
        const sum = (key) =>
            live.reduce((acc, s) => acc + (s.memory[key] ?? 0), 0);

        return {
            sessionCount: this.sessions.size,
            readyCount: perSession.filter((s) => s.state === SessionState.READY).length,
            hibernatedCount: perSession.filter(
                (s) => s.state === SessionState.HIBERNATED,
            ).length,
            totals: {
                jsHeapUsedBytes: sum('jsHeapUsedBytes'),
                totalRssBytes: sum('totalRssBytes'),
                jsHeapUsedHuman: formatBytes(sum('jsHeapUsedBytes')),
                totalRssHuman: formatBytes(sum('totalRssBytes')),
            },
            perSession,
        };
    }

    /** Remove uma sessão do runtime (encerra, mantém o disco). @param {string} id */
    async remove(id) {
        const session = this.sessions.get(id);
        if (!session) return false;
        await session.stop();
        this.sessions.delete(id);
        return true;
    }

    /** Encerra tudo. */
    async shutdown() {
        this._stopping = true;
        this.stopSweeper();
        this._startQueue.length = 0;

        await Promise.allSettled(
            [...this.sessions.values()].map((s) => s.stop()),
        );

        this.sessions.clear();
        this._stopping = false;
    }
}

module.exports = { WARuntime, sanitizeClientId };
