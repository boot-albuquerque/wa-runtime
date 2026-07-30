'use strict';

/**
 * Preferências da própria SPA do WhatsApp Web.
 *
 * Este é o item de maior retorno do conjunto e o mais barato: os quatro setters
 * de auto-download já existem no whatsapp-web.js e ninguém chama. Sem eles,
 * TODA mídia recebida é baixada para o heap do renderer sem você ter pedido —
 * é o que transforma uma instância de 400MB em uma de vários GB num tenant com
 * grupos ativos.
 */

const AUTO_DOWNLOAD_SETTERS = [
    'setAutoDownloadPhotos',
    'setAutoDownloadVideos',
    'setAutoDownloadAudio',
    'setAutoDownloadDocuments',
];

/**
 * Aplica as preferências. Chame depois do evento `ready`.
 *
 * @param {import('whatsapp-web.js').Client} client
 * @param {object} [options]
 * @param {boolean} [options.autoDownload=false]
 * @param {boolean} [options.backgroundSync=false] - só vale após restart do client,
 *   conforme documentado no upstream.
 * @returns {Promise<{applied: string[], failed: Array<{name: string, error: string}>}>}
 */
async function applyWaPreferences(client, options = {}) {
    const { autoDownload = false, backgroundSync = false } = options;

    const applied = [];
    const failed = [];

    const run = async (name, fn) => {
        try {
            await fn();
            applied.push(name);
        } catch (err) {
            // Um setter pode sumir se o WhatsApp Web renomear o módulo interno.
            // Isso não deve derrubar a sessão.
            failed.push({ name, error: err.message });
        }
    };

    for (const setter of AUTO_DOWNLOAD_SETTERS) {
        if (typeof client[setter] !== 'function') {
            failed.push({ name: setter, error: 'método ausente na versão instalada' });
            continue;
        }
        await run(setter, () => client[setter](autoDownload));
    }

    if (typeof client.setBackgroundSync === 'function') {
        await run('setBackgroundSync', () =>
            client.setBackgroundSync(backgroundSync),
        );
    }

    return { applied, failed };
}

module.exports = { applyWaPreferences, AUTO_DOWNLOAD_SETTERS };
