'use strict';

const fs = require('fs/promises');

/**
 * Coleta de memória por sessão.
 *
 * Sem medir você não sabe qual alavanca pagou. E principalmente: separe
 * BASELINE (logo após `ready`) de DERIVA (delta em 24h). São problemas
 * diferentes com soluções diferentes — baseline é constante do renderer,
 * deriva é retenção não liberada.
 *
 * RSS por processo só é lido em Linux (via /proc), que é onde isto roda em
 * produção. Em outras plataformas o campo volta null e o heap JS continua
 * disponível, que é o número acionável para tuning.
 */

/** RSS em bytes de um PID no Linux. null em qualquer outra plataforma. */
async function readRssBytes(pid) {
    if (process.platform !== 'linux' || !pid) return null;
    try {
        const status = await fs.readFile(`/proc/${pid}/status`, 'utf8');
        const match = status.match(/^VmRSS:\s+(\d+)\s+kB$/m);
        return match ? Number(match[1]) * 1024 : null;
    } catch {
        return null;
    }
}

/** PIDs filhos diretos de um PID no Linux (renderer, gpu, utility). */
async function readChildPids(pid) {
    if (process.platform !== 'linux' || !pid) return [];
    try {
        const tasks = await fs.readdir(`/proc/${pid}/task`);
        const children = await Promise.all(
            tasks.map((tid) =>
                fs
                    .readFile(`/proc/${pid}/task/${tid}/children`, 'utf8')
                    .catch(() => ''),
            ),
        );
        return [
            ...new Set(
                children
                    .join(' ')
                    .split(/\s+/)
                    .filter(Boolean)
                    .map(Number),
            ),
        ];
    } catch {
        return [];
    }
}

/**
 * Snapshot de memória de uma sessão.
 *
 * @param {import('whatsapp-web.js').Client} client
 * @returns {Promise<{
 *   jsHeapUsedBytes: number|null,
 *   jsHeapTotalBytes: number|null,
 *   domNodes: number|null,
 *   layoutCount: number|null,
 *   browserPid: number|null,
 *   browserRssBytes: number|null,
 *   childRssBytes: number|null,
 *   totalRssBytes: number|null,
 *   processCount: number|null,
 *   error?: string
 * }>}
 */
async function collectSessionMetrics(client) {
    const snapshot = {
        jsHeapUsedBytes: null,
        jsHeapTotalBytes: null,
        domNodes: null,
        layoutCount: null,
        browserPid: null,
        browserRssBytes: null,
        childRssBytes: null,
        totalRssBytes: null,
        processCount: null,
    };

    try {
        if (client.pupPage) {
            const m = await client.pupPage.metrics();
            snapshot.jsHeapUsedBytes = m.JSHeapUsedSize ?? null;
            snapshot.jsHeapTotalBytes = m.JSHeapTotalSize ?? null;
            snapshot.domNodes = m.Nodes ?? null;
            snapshot.layoutCount = m.LayoutCount ?? null;
        }

        const proc = client.pupBrowser?.process?.();
        const pid = proc?.pid ?? null;
        snapshot.browserPid = pid;

        if (pid) {
            snapshot.browserRssBytes = await readRssBytes(pid);
            const childPids = await readChildPids(pid);
            const childRss = await Promise.all(childPids.map(readRssBytes));
            const summedChildren = childRss
                .filter((v) => typeof v === 'number')
                .reduce((a, b) => a + b, 0);

            snapshot.childRssBytes = childPids.length ? summedChildren : null;
            snapshot.processCount = childPids.length ? childPids.length + 1 : null;
            snapshot.totalRssBytes =
                snapshot.browserRssBytes !== null
                    ? snapshot.browserRssBytes + summedChildren
                    : null;
        }
    } catch (err) {
        snapshot.error = err.message;
    }

    return snapshot;
}

/** Formata bytes para leitura humana. */
function formatBytes(bytes) {
    if (bytes === null || bytes === undefined) return 'n/d';
    const units = ['B', 'KB', 'MB', 'GB'];
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit++;
    }
    return `${value.toFixed(1)} ${units[unit]}`;
}

module.exports = { collectSessionMetrics, formatBytes, readRssBytes };
