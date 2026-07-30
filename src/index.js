'use strict';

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
