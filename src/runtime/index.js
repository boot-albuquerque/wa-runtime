'use strict';

/**
 * Camada de runtime: processo, ciclo de vida, memória e multi-tenancy.
 *
 * Ainda em JavaScript — é o próximo alvo do port para TypeScript. Não toca em
 * internos do WhatsApp Web via `window.require`: quando precisar deles, deve
 * consumir a camada `bindings`.
 */

const { WARuntime, sanitizeClientId } = require('./WARuntime');
const { Session, SessionState } = require('./Session');
const launchProfiles = require('./launchProfiles');
const metrics = require('./metrics');
const optimizations = require('./optimizations');

module.exports = {
    WARuntime,
    Session,
    SessionState,
    sanitizeClientId,

    ...launchProfiles,
    ...metrics,

    /**
     * Otimizações avulsas, para aplicar sobre um Client que você já gerencia
     * sem adotar o WARuntime.
     */
    optimizations,
};
