'use strict';

/**
 * Bloqueio de recursos por interceptação de requisição.
 *
 * O whatsapp-web.js já habilita `setRequestInterception(true)` dentro de
 * `Client.initWebVersionCache()`, e o handler dele SEMPRE resolve a requisição
 * (respond para o index.html, continue para o resto). Registrar um segundo
 * handler faz o Puppeteer lançar "Request is already handled".
 *
 * Então a única forma correta de somar bloqueio é substituir o método na
 * instância, replicando o comportamento original e inserindo o filtro no meio.
 *
 * Seguro para mídia: `downloadMedia()` trafega como `fetch`/`xhr`, não como
 * `media`. E `getProfilePicUrl()` devolve uma URL vinda do Store — não depende
 * da imagem ter sido carregada na página.
 */

const DEFAULT_BLOCKED_RESOURCE_TYPES = [
    'image',
    'font',
    'media',
    'texttrack',
    'manifest',
];

/** Promessas de req.abort()/continue() rejeitam se a página navegou no meio. */
function settle(maybePromise) {
    if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch(() => {});
    }
}

/**
 * @param {import('whatsapp-web.js').Client} client
 * @param {object} [options]
 * @param {string[]} [options.blockedResourceTypes] - tipos a abortar.
 *   'stylesheet' fica fora do padrão de propósito: o WhatsApp Web lê computed
 *   styles e bloquear CSS quebra fluxos de forma difícil de diagnosticar.
 * @param {string[]} [options.allowUrlPatterns] - substrings que escapam do bloqueio.
 * @param {(stats: {blocked: number, allowed: number}) => void} [options.onStats]
 * @returns {{stats: {blocked: number, allowed: number}}}
 */
function applyResourceBlocking(client, options = {}) {
    const {
        blockedResourceTypes = DEFAULT_BLOCKED_RESOURCE_TYPES,
        allowUrlPatterns = [],
    } = options;

    const blocked = new Set(blockedResourceTypes);
    const stats = { blocked: 0, allowed: 0 };

    let WebCacheFactory, WhatsWebURL;
    try {
        WebCacheFactory = require('whatsapp-web.js/src/webCache/WebCacheFactory');
        ({ WhatsWebURL } = require('whatsapp-web.js/src/util/Constants'));
    } catch (err) {
        // Deep import quebrou: a lib mudou de layout interno. Degrada em vez de
        // derrubar a sessão — o resto das otimizações continua valendo.
        throw new Error(
            `wa-runtime: não foi possível importar internos do whatsapp-web.js ` +
                `(${err.message}). Verifique a compatibilidade de versão ou ` +
                `desabilite resourceBlocking.`,
        );
    }

    client.initWebVersionCache = async function () {
        const { type: webCacheType, ...webCacheOptions } =
            this.options.webVersionCache;
        const webCache = WebCacheFactory.createWebCache(
            webCacheType,
            webCacheOptions,
        );
        const versionContent = await webCache.resolve(this.options.webVersion);

        await this.pupPage.setRequestInterception(true);

        this.pupPage.on('request', (req) => {
            if (versionContent && req.url() === WhatsWebURL) {
                return settle(
                    req.respond({
                        status: 200,
                        contentType: 'text/html',
                        body: versionContent,
                    }),
                );
            }

            const isAllowlisted =
                allowUrlPatterns.length > 0 &&
                allowUrlPatterns.some((p) => req.url().includes(p));

            if (blocked.has(req.resourceType()) && !isAllowlisted) {
                stats.blocked++;
                return settle(req.abort());
            }

            stats.allowed++;
            return settle(req.continue());
        });

        // Mesmo fallback do upstream: sem versão em cache, captura o index.html
        // da resposta para que o LocalWebCache possa persistir depois.
        if (!versionContent) {
            this.pupPage.on('response', async (res) => {
                if (res.ok() && res.url() === WhatsWebURL) {
                    this.currentIndexHtml = await res.text().catch(() => null);
                }
            });
        }
    };

    return { stats };
}

module.exports = { applyResourceBlocking, DEFAULT_BLOCKED_RESOURCE_TYPES };
