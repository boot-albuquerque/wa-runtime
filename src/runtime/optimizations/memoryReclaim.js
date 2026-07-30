'use strict';

/**
 * Recuperação periódica de memória do renderer.
 *
 * Ataca as duas estruturas que crescem sem teto dentro da SPA:
 *
 *  1. `WAWebMediaInMemoryBlobCache.InMemoryMediaBlobCache` — o whatsapp-web.js
 *     LÊ dessa cache ao baixar mídia e nada nunca despeja. Provável maior fonte
 *     isolada de retenção.
 *  2. `WAWebCollections.Msg` — coleção de mensagens em memória, sem limite.
 *
 * Depois disso, força GC e sinaliza pressão crítica: sob pressão o Chromium
 * purga caches internas que o GC comum não toca.
 *
 * AVISO: a API de eviction do blob cache varia entre versões do bundle do
 * WhatsApp Web e NÃO foi validada contra uma sessão real. Por isso a
 * implementação faz introspecção e reporta o que encontrou em vez de assumir um
 * nome de método. Rode `inspectBlobCache()` uma vez na sua versão e ajuste
 * `blobCacheMethods` se necessário.
 */

const KNOWN_BLOB_CACHE_METHODS = ['clear', 'reset', 'evictAll', 'purge', 'removeAll'];

/**
 * Descobre a superfície do blob cache na versão instalada do WhatsApp Web.
 * Use uma vez para calibrar; não é chamado no caminho quente.
 *
 * @param {import('whatsapp-web.js').Client} client
 * @returns {Promise<{available: boolean, ownKeys?: string[], protoKeys?: string[], error?: string}>}
 */
async function inspectBlobCache(client) {
    if (!client.pupPage) return { available: false, error: 'página ausente' };

    return client.pupPage
        .evaluate(() => {
            const mod = window.require('WAWebMediaInMemoryBlobCache');
            const cache = mod && mod.InMemoryMediaBlobCache;
            if (!cache) return { available: false, error: 'módulo ou export ausente' };
            const proto = Object.getPrototypeOf(cache);
            return {
                available: true,
                ownKeys: Object.getOwnPropertyNames(cache),
                protoKeys: proto ? Object.getOwnPropertyNames(proto) : [],
            };
        })
        .catch((err) => ({ available: false, error: err.message }));
}

/**
 * Gerencia o ciclo de recuperação de memória de uma sessão.
 */
class MemoryReclaimer {
    /**
     * @param {import('whatsapp-web.js').Client} client
     * @param {object} [options]
     * @param {number} [options.intervalMs=300000] - período do ciclo (5 min).
     * @param {number} [options.keepMessages=500] - mensagens mantidas na coleção
     *   em memória. Não afeta o IndexedDB nem o histórico no servidor.
     * @param {boolean} [options.purgeBlobCache=true]
     * @param {boolean} [options.pruneCollections=true]
     * @param {boolean} [options.simulatePressure=true]
     * @param {string[]} [options.blobCacheMethods] - sobrescreve os nomes tentados.
     * @param {(result: object) => void} [options.onCycle]
     */
    constructor(client, options = {}) {
        this.client = client;
        this.intervalMs = options.intervalMs ?? 5 * 60 * 1000;
        this.keepMessages = options.keepMessages ?? 500;
        this.purgeBlobCacheEnabled = options.purgeBlobCache !== false;
        this.pruneCollectionsEnabled = options.pruneCollections !== false;
        this.simulatePressureEnabled = options.simulatePressure !== false;
        this.blobCacheMethods =
            options.blobCacheMethods ?? KNOWN_BLOB_CACHE_METHODS;
        this.onCycle = options.onCycle;

        this._timer = null;
        this._cdp = null;
        this._cdpPage = null;
        this._running = false;
    }

    async start() {
        if (this._timer) return;
        this._timer = setInterval(() => {
            this.reclaim().catch(() => {});
        }, this.intervalMs);
        // Não segura o event loop se for a única coisa pendente.
        if (typeof this._timer.unref === 'function') this._timer.unref();
    }

    async stop() {
        if (this._timer) {
            clearInterval(this._timer);
            this._timer = null;
        }
        if (this._cdp) {
            await this._cdp.detach().catch(() => {});
            this._cdp = null;
            this._cdpPage = null;
        }
    }

    /**
     * Sessão de CDP preguiçosa, amarrada à instância de página atual: se o
     * client reconectou e trocou de página, a sessão antiga está morta.
     */
    async _cdpSession() {
        const page = this.client.pupPage;
        if (this._cdp && this._cdpPage === page) return this._cdp;

        if (this._cdp) await this._cdp.detach().catch(() => {});
        this._cdp = await page.createCDPSession();
        this._cdpPage = page;
        return this._cdp;
    }

    /**
     * Executa um ciclo. Reentrância é ignorada — se um ciclo ainda roda, o
     * próximo tick é descartado em vez de empilhar.
     *
     * @returns {Promise<object>}
     */
    async reclaim() {
        if (this._running) return { skipped: 'ciclo anterior em andamento' };
        if (!this.client.pupPage) return { skipped: 'página ausente' };

        this._running = true;
        const result = { at: new Date().toISOString() };

        try {
            if (this.pruneCollectionsEnabled) {
                result.prune = await this._pruneCollections();
            }
            if (this.purgeBlobCacheEnabled) {
                result.blobCache = await this._purgeBlobCache();
            }

            const cdp = await this._cdpSession();
            await cdp.send('HeapProfiler.collectGarbage').catch(() => {});
            if (this.simulatePressureEnabled) {
                await cdp
                    .send('Memory.simulatePressureNotification', {
                        level: 'critical',
                    })
                    .catch(() => {});
            }
            result.ok = true;
        } catch (err) {
            result.ok = false;
            result.error = err.message;
        } finally {
            this._running = false;
        }

        if (this.onCycle) this.onCycle(result);
        return result;
    }

    async _pruneCollections() {
        return this.client.pupPage
            .evaluate((keep) => {
                const collections = window.require('WAWebCollections');
                const Msg = collections && collections.Msg;
                if (!Msg || typeof Msg.remove !== 'function' || !Array.isArray(Msg.models)) {
                    return { ok: false, reason: 'coleção Msg indisponível' };
                }
                const excess = Msg.models.length - keep;
                if (excess <= 0) return { ok: true, removed: 0, size: Msg.models.length };
                // slice antes de remover: remove() muta models durante a iteração.
                const doomed = Msg.models.slice(0, excess);
                Msg.remove(doomed);
                return { ok: true, removed: doomed.length, size: Msg.models.length };
            }, this.keepMessages)
            .catch((err) => ({ ok: false, reason: err.message }));
    }

    async _purgeBlobCache() {
        return this.client.pupPage
            .evaluate((candidates) => {
                const mod = window.require('WAWebMediaInMemoryBlobCache');
                const cache = mod && mod.InMemoryMediaBlobCache;
                if (!cache) return { ok: false, reason: 'módulo ou export ausente' };

                for (const name of candidates) {
                    if (typeof cache[name] === 'function') {
                        cache[name]();
                        return { ok: true, method: name };
                    }
                }

                const proto = Object.getPrototypeOf(cache);
                return {
                    ok: false,
                    reason: 'nenhum método de eviction conhecido',
                    ownKeys: Object.getOwnPropertyNames(cache),
                    protoKeys: proto ? Object.getOwnPropertyNames(proto) : [],
                };
            }, this.blobCacheMethods)
            .catch((err) => ({ ok: false, reason: err.message }));
    }
}

module.exports = { MemoryReclaimer, inspectBlobCache, KNOWN_BLOB_CACHE_METHODS };
