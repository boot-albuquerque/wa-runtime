/**
 * wa-runtime — cliente WhatsApp Web em TypeScript.
 *
 * Arquitetura em camadas, da mais volátil para a mais estável:
 *
 *   bindings/  única fronteira com os internos do WhatsApp Web (129 módulos)
 *   page/      injeção, CDP, ciclo de vida da página            [a construir]
 *   domain/    Message, Chat, Contact — tipos puros, sem browser [a construir]
 *   client/    API pública                                       [a construir]
 *   runtime/   pool, hibernação, memória, multi-tenancy          [JS, a portar]
 *
 * A regra que sustenta o desenho: nenhuma camada acima de `bindings` pode
 * escrever `window.require('WAWeb…')`. Concentrar a fronteira é o que permite
 * absorver as ~23 mudanças anuais de bundle do WhatsApp com uma edição em
 * `bindings/modules.ts`, em vez de uma caçada por 145 pontos de uso.
 */

export * from './bindings';

// Camada de runtime — ainda CommonJS/JS durante a migração.
// eslint-disable-next-line @typescript-eslint/no-require-imports
export const runtime = require('./runtime') as {
    WARuntime: unknown;
    Session: unknown;
    SessionState: Record<string, string>;
    sanitizeClientId: (id: string) => string;
    buildLaunchOptions: (profile?: string, overrides?: object) => unknown;
    collectSessionMetrics: (client: unknown) => Promise<unknown>;
    formatBytes: (bytes: number | null) => string;
    optimizations: Record<string, unknown>;
};
