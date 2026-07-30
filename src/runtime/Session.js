'use strict';

const EventEmitter = require('events');

const { buildLaunchOptions } = require('./launchProfiles');
const { collectSessionMetrics } = require('./metrics');
const { applyResourceBlocking } = require('./optimizations/resourceBlocking');
const { applyWaPreferences } = require('./optimizations/waPreferences');
const {
    buildRenderSuppressionScript,
    applyRenderSuppression,
} = require('./optimizations/renderSuppression');
const { MemoryReclaimer } = require('./optimizations/memoryReclaim');
const { Recycler } = require('./optimizations/recycler');

/**
 * Estados possíveis de uma sessão.
 * @readonly
 */
const SessionState = {
    IDLE: 'idle',
    STARTING: 'starting',
    READY: 'ready',
    HIBERNATED: 'hibernated',
    STOPPED: 'stopped',
    FAILED: 'failed',
};

/** Eventos do Client que contam como atividade da sessão. */
const ACTIVITY_EVENTS = [
    'message',
    'message_create',
    'message_ack',
    'message_edit',
    'message_reaction',
    'call',
];

/** Eventos repassados do Client para quem consome a Session. */
const FORWARDED_EVENTS = [
    'qr',
    'code',
    'authenticated',
    'auth_failure',
    'ready',
    'disconnected',
    'change_state',
    'loading_screen',
    ...ACTIVITY_EVENTS,
    'group_join',
    'group_leave',
    'group_update',
    'contact_changed',
    'vote_update',
    'media_uploaded',
];

/**
 * Ciclo de vida de uma sessão de WhatsApp, com as otimizações aplicadas nos
 * pontos certos.
 *
 * A sessão constrói um Client novo a cada start/resume em vez de reutilizar o
 * anterior: depois de `destroy()` as referências de página e browser ficam
 * inválidas, e reaproveitar a instância é fonte de bug silencioso.
 *
 * @fires Session#state
 * @fires Session#qr
 * @fires Session#ready
 * @fires Session#error
 */
class Session extends EventEmitter {
    /**
     * @param {object} config
     * @param {string} config.id - identificador estável (tenant + número).
     * @param {Function} config.ClientClass - o `Client` do whatsapp-web.js.
     * @param {() => object} config.authStrategyFactory - devolve uma auth
     *   strategy NOVA a cada chamada (elas guardam referência ao client).
     * @param {object} [config.optimizations]
     * @param {object} [config.clientOptions] - mesclado por último nas opções do Client.
     * @param {string} [config.launchProfile='balanced']
     * @param {object} [config.launchOverrides]
     */
    constructor(config) {
        super();

        if (!config?.id) throw new Error('Session requer um id');
        if (typeof config.ClientClass !== 'function') {
            throw new Error('Session requer ClientClass (o Client do whatsapp-web.js)');
        }
        if (typeof config.authStrategyFactory !== 'function') {
            throw new Error('Session requer authStrategyFactory');
        }

        this.id = config.id;
        this.ClientClass = config.ClientClass;
        this.authStrategyFactory = config.authStrategyFactory;
        this.clientOptions = config.clientOptions ?? {};
        this.launchProfile = config.launchProfile ?? 'balanced';
        this.launchOverrides = config.launchOverrides ?? {};

        this.optimizations = {
            resourceBlocking: true,
            waPreferences: true,
            renderSuppression: true,
            memoryReclaim: true,
            recycler: true,
            ...(config.optimizations ?? {}),
        };

        this.client = null;
        this.state = SessionState.IDLE;
        this.startedAt = null;
        this.lastError = null;

        this._lastActivityAt = Date.now();
        this._reclaimer = null;
        this._recycler = null;
    }

    /** Timestamp ms da última atividade observada. */
    get lastActivityAt() {
        return this._lastActivityAt;
    }

    /** Marca atividade manualmente (ex.: chamada de API vinda do seu backend). */
    touch() {
        this._lastActivityAt = Date.now();
    }

    _setState(state, extra = {}) {
        this.state = state;
        /**
         * @event Session#state
         * @type {{id: string, state: string}}
         */
        this.emit('state', { id: this.id, state, ...extra });
    }

    /**
     * Emite 'error' sem derrubar o processo.
     *
     * O EventEmitter do Node lança quando 'error' não tem listener. Num runtime
     * multi-tenant isso significa matar todas as sessões porque uma teve um
     * soluço — exatamente o oposto do objetivo. Sem listener, degrada para
     * warning.
     */
    _emitError(error) {
        if (this.listenerCount('error') > 0) {
            this.emit('error', error);
        } else {
            console.warn(
                `[wa-runtime] sessão ${this.id}: ${error?.message ?? error}`,
            );
        }
    }

    _buildClient() {
        const { puppeteer } = buildLaunchOptions(
            this.launchProfile,
            this.launchOverrides,
        );

        const options = {
            authStrategy: this.authStrategyFactory(),
            puppeteer,
            ...this.clientOptions,
        };

        // Suprimir o render antes do bundle carregar vale mais que esconder
        // depois: o Blink nunca faz o layout inicial da UI completa.
        if (this.optimizations.renderSuppression && !options.evalOnNewDoc) {
            options.evalOnNewDoc = buildRenderSuppressionScript();
        }

        const client = new this.ClientClass(options);

        // Precisa vir ANTES de initialize(): o override troca o método que
        // instala a interceptação de requisições.
        if (this.optimizations.resourceBlocking) {
            applyResourceBlocking(
                client,
                typeof this.optimizations.resourceBlocking === 'object'
                    ? this.optimizations.resourceBlocking
                    : {},
            );
        }

        this._wireEvents(client);
        return client;
    }

    _wireEvents(client) {
        for (const event of FORWARDED_EVENTS) {
            client.on(event, (...args) => {
                if (ACTIVITY_EVENTS.includes(event)) {
                    this._lastActivityAt = Date.now();
                }
                this.emit(event, ...args);
            });
        }

        client.on('ready', () => {
            this._setState(SessionState.READY);
            // Passa o client explicitamente: se a sessão for hibernada ou
            // encerrada enquanto isto roda, `this.client` vira null no meio.
            this._onReady(client).catch((err) => this._emitError(err));
        });

        client.on('disconnected', (reason) => {
            this._setState(SessionState.STOPPED, { reason });
        });
    }

    /**
     * @param {object} client - o Client que emitiu `ready`.
     *
     * Cada etapa revalida que `this.client` ainda é esse client: o varredor de
     * ociosos ou um `stop()` podem chegar no meio, e aí não há mais página para
     * otimizar. Abortar em silêncio é o comportamento correto — a sessão que
     * subir depois refaz tudo.
     */
    async _onReady(client) {
        const results = {};
        const stale = () => this.client !== client;

        if (stale()) return;

        if (this.optimizations.waPreferences) {
            results.waPreferences = await applyWaPreferences(
                client,
                typeof this.optimizations.waPreferences === 'object'
                    ? this.optimizations.waPreferences
                    : {},
            );
        }

        if (stale()) return;

        if (this.optimizations.renderSuppression) {
            results.renderSuppression = await applyRenderSuppression(client);
        }

        if (stale()) return;

        if (this.optimizations.memoryReclaim && !this._reclaimer) {
            this._reclaimer = new MemoryReclaimer(
                client,
                typeof this.optimizations.memoryReclaim === 'object'
                    ? this.optimizations.memoryReclaim
                    : {},
            );
            await this._reclaimer.start();
        }

        if (stale()) {
            await this._teardownTimers();
            return;
        }

        if (this.optimizations.recycler && !this._recycler) {
            const recyclerOptions =
                typeof this.optimizations.recycler === 'object'
                    ? this.optimizations.recycler
                    : {};
            this._recycler = new Recycler(client, {
                ...recyclerOptions,
                lastActivityAt: () => this._lastActivityAt,
                afterRecycle: async () => {
                    if (stale()) return;
                    // O framenavigated do upstream reinjeta a WWebJS sozinho,
                    // mas a supressão de render e as preferências são nossas.
                    if (this.optimizations.renderSuppression) {
                        await applyRenderSuppression(client);
                    }
                    if (this.optimizations.waPreferences) {
                        await applyWaPreferences(client).catch(() => {});
                    }
                },
                onRecycle: (event) => this.emit('recycle', { id: this.id, ...event }),
            });
            this._recycler.start();
        }

        this.emit('optimized', { id: this.id, ...results });
    }

    /** Sobe a sessão. Idempotente se já estiver subindo ou pronta. */
    async start() {
        if (this.state === SessionState.STARTING || this.state === SessionState.READY) {
            return this;
        }

        this._setState(SessionState.STARTING);
        this.lastError = null;

        try {
            this.client = this._buildClient();
            await this.client.initialize();
            this.startedAt = Date.now();
            this._lastActivityAt = Date.now();
        } catch (err) {
            this.lastError = err;
            this._setState(SessionState.FAILED, { error: err.message });
            throw err;
        }

        return this;
    }

    /**
     * Derruba o Chromium preservando a sessão autenticada em disco.
     *
     * Funciona porque `LocalAuth` não sobrescreve `destroy()` — só `logout()`
     * apaga o userDataDir. Ao retomar, o Client reconstrói a partir do mesmo
     * diretório e não pede QR.
     */
    async hibernate() {
        if (this.state !== SessionState.READY) return this;

        await this._teardownTimers();

        try {
            await this.client.destroy();
        } catch (err) {
            this._emitError(err);
        }

        this.client = null;
        this._setState(SessionState.HIBERNATED);
        return this;
    }

    /** Retoma uma sessão hibernada. */
    async resume() {
        if (this.state !== SessionState.HIBERNATED) return this;
        this._setState(SessionState.IDLE);
        return this.start();
    }

    /** Encerra definitivamente (mantém a sessão em disco). */
    async stop() {
        await this._teardownTimers();

        if (this.client) {
            try {
                await this.client.destroy();
            } catch (err) {
                this._emitError(err);
            }
            this.client = null;
        }

        this._setState(SessionState.STOPPED);
        return this;
    }

    async _teardownTimers() {
        if (this._recycler) {
            this._recycler.stop();
            this._recycler = null;
        }
        if (this._reclaimer) {
            await this._reclaimer.stop().catch(() => {});
            this._reclaimer = null;
        }
    }

    /** Força um ciclo de recuperação de memória agora. */
    async reclaim() {
        if (!this._reclaimer) return { skipped: 'reclaimer inativo' };
        return this._reclaimer.reclaim();
    }

    /** Snapshot de memória. Retorna null se a sessão não estiver de pé. */
    async metrics() {
        if (!this.client) return null;
        return collectSessionMetrics(this.client);
    }

    /** Resumo serializável para health check. */
    describe() {
        return {
            id: this.id,
            state: this.state,
            startedAt: this.startedAt,
            lastActivityAt: this._lastActivityAt,
            idleMs: Date.now() - this._lastActivityAt,
            lastError: this.lastError?.message ?? null,
        };
    }
}

module.exports = { Session, SessionState, ACTIVITY_EVENTS, FORWARDED_EVENTS };
