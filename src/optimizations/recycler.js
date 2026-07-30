'use strict';

/**
 * Reciclagem periódica do renderer.
 *
 * `page.reload()` zera o heap do renderer. Sai quase de graça aqui porque o
 * whatsapp-web.js já registra um handler de `framenavigated` que reinjeta a
 * camada WWebJS automaticamente, e o upstream já tratou o evento `ready`
 * duplicado na reinjeção.
 *
 * Não resolve a causa do crescimento — resolve a cauda. Uma sessão que recicla
 * a cada 6–12h simplesmente nunca chega nos vários GB, o que costuma ser
 * suficiente porque é o pior caso que dimensiona o servidor.
 *
 * A reciclagem é sempre adiada enquanto houver atividade recente: derrubar o
 * renderer no meio de um envio perde a mensagem.
 */

class Recycler {
    /**
     * @param {import('whatsapp-web.js').Client} client
     * @param {object} [options]
     * @param {number} [options.maxAgeMs=21600000] - idade máxima do renderer (6h).
     * @param {number} [options.idleGraceMs=120000] - silêncio exigido antes de
     *   reciclar (2 min). Se houver atividade, adia para o próximo tick.
     * @param {number} [options.checkIntervalMs=300000]
     * @param {() => number} [options.lastActivityAt] - timestamp ms da última
     *   atividade da sessão. Sem isso a reciclagem só respeita a idade.
     * @param {() => Promise<void>} [options.beforeRecycle]
     * @param {() => Promise<void>} [options.afterRecycle] - use para reaplicar
     *   supressão de render e preferências.
     * @param {(event: object) => void} [options.onRecycle]
     */
    constructor(client, options = {}) {
        this.client = client;
        this.maxAgeMs = options.maxAgeMs ?? 6 * 60 * 60 * 1000;
        this.idleGraceMs = options.idleGraceMs ?? 2 * 60 * 1000;
        this.checkIntervalMs = options.checkIntervalMs ?? 5 * 60 * 1000;
        this.lastActivityAt = options.lastActivityAt;
        this.beforeRecycle = options.beforeRecycle;
        this.afterRecycle = options.afterRecycle;
        this.onRecycle = options.onRecycle;

        this._timer = null;
        this._loadedAt = Date.now();
        this._recycling = false;
    }

    start() {
        if (this._timer) return;
        this._loadedAt = Date.now();
        this._timer = setInterval(() => {
            this._tick().catch(() => {});
        }, this.checkIntervalMs);
        if (typeof this._timer.unref === 'function') this._timer.unref();
    }

    stop() {
        if (this._timer) {
            clearInterval(this._timer);
            this._timer = null;
        }
    }

    /** Marca a página como recém-carregada (chamar após reconexão manual). */
    markLoaded() {
        this._loadedAt = Date.now();
    }

    async _tick() {
        if (this._recycling || !this.client.pupPage) return;

        const age = Date.now() - this._loadedAt;
        if (age < this.maxAgeMs) return;

        if (this.lastActivityAt) {
            const idle = Date.now() - this.lastActivityAt();
            if (idle < this.idleGraceMs) return; // adia: sessão ativa
        }

        await this.recycle();
    }

    /**
     * Recicla o renderer agora, independentemente de idade.
     * @returns {Promise<{ok: boolean, ageMs: number, error?: string}>}
     */
    async recycle() {
        if (this._recycling) return { ok: false, ageMs: 0, error: 'já em curso' };
        this._recycling = true;

        const ageMs = Date.now() - this._loadedAt;
        const event = { ageMs, at: new Date().toISOString() };

        try {
            if (this.beforeRecycle) await this.beforeRecycle();

            await this.client.pupPage.reload({
                waitUntil: 'load',
                timeout: 60000,
            });

            this._loadedAt = Date.now();

            if (this.afterRecycle) await this.afterRecycle();

            event.ok = true;
        } catch (err) {
            event.ok = false;
            event.error = err.message;
        } finally {
            this._recycling = false;
        }

        if (this.onRecycle) this.onRecycle(event);
        return event;
    }
}

module.exports = { Recycler };
