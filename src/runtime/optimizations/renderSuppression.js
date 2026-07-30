'use strict';

/**
 * Supressão de renderização.
 *
 * O whatsapp-web.js consome apenas a camada de dados da SPA (`window.require('WAWeb*')`).
 * React, DOM e árvore de renderização são peso morto. `display:none` na raiz faz
 * o Blink pular layout, paint e composite da subárvore inteira — os nós continuam
 * existindo, então o InterfaceController segue funcionando.
 *
 * Esta é a variante segura. A variante agressiva (impedir o mount do React
 * reescrevendo o index.html) tem ganho maior e risco alto: partes do sync podem
 * depender do ciclo de vida da UI. Não está implementada aqui de propósito.
 */

const DEFAULT_ROOT_SELECTOR = '#app';

/**
 * Fonte para `evaluateOnNewDocument` — instala um observer que esconde a raiz
 * assim que ela aparece. Rodar antes do bundle significa que o Blink nunca faz
 * o layout inicial da UI completa, o que vale mais do que esconder depois.
 *
 * Retorna uma STRING, não uma função: o Puppeteer serializa funções via
 * `Function.prototype.toString()`, o que quebraria com closures ou bind. O hook
 * `evalOnNewDoc` do Client aceita string.
 *
 * @param {string} [rootSelector]
 * @returns {string}
 */
function buildRenderSuppressionScript(rootSelector = DEFAULT_ROOT_SELECTOR) {
    const selector = JSON.stringify(rootSelector);
    return `
(function () {
    var selector = ${selector};
    var hide = function () {
        var root = document.querySelector(selector);
        if (root && root.style.display !== 'none') {
            root.style.display = 'none';
            return true;
        }
        return false;
    };
    if (hide()) return;
    var observer = new MutationObserver(function () {
        if (hide()) observer.disconnect();
    });
    var start = function () {
        if (!document.documentElement) return;
        observer.observe(document.documentElement, { childList: true, subtree: true });
    };
    if (document.documentElement) start();
    else document.addEventListener('readystatechange', start, { once: true });
})();
`;
}

/**
 * Aplica (ou reaplica) a supressão numa página já carregada. Idempotente —
 * usado depois de reciclagem de renderer.
 *
 * @param {import('whatsapp-web.js').Client} client
 * @param {string} [rootSelector]
 * @returns {Promise<{suppressed: boolean}>}
 */
async function applyRenderSuppression(
    client,
    rootSelector = DEFAULT_ROOT_SELECTOR,
) {
    if (!client.pupPage) return { suppressed: false };

    return client.pupPage
        .evaluate((selector) => {
            const root = document.querySelector(selector);
            if (!root) return { suppressed: false };
            root.style.display = 'none';
            return { suppressed: true };
        }, rootSelector)
        .catch(() => ({ suppressed: false }));
}

module.exports = {
    buildRenderSuppressionScript,
    applyRenderSuppression,
    DEFAULT_ROOT_SELECTOR,
};
