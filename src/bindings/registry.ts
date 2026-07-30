import {
    WA_MODULES,
    WA_MODULE_KEYS,
    type WAModuleKey,
    type WAModuleSpec,
} from './modules';
import {
    BindingsContractError,
    type BindingsReport,
    type EvaluatablePage,
    type ModuleResolution,
} from './types';

/** Namespace instalado na página. Curto porque aparece em todo evaluate. */
export const REGISTRY_GLOBAL = '__waRuntimeBindings';

/** Forma serializável de um spec — o que cruza a fronteira para a página. */
interface SerializedSpec {
    key: string;
    id: string;
    expect: string[];
    critical: boolean;
}

function serializeSpecs(keys: readonly WAModuleKey[]): SerializedSpec[] {
    return keys.map((key) => {
        const spec = WA_MODULES[key] as WAModuleSpec;
        return {
            key,
            id: spec.id,
            expect: [...spec.expect],
            critical: 'critical' in spec,
        };
    });
}

/**
 * Resolve e valida os módulos internos do WhatsApp Web numa página.
 *
 * É a única porta de entrada para `window.require('WAWeb*')` no projeto. Todo o
 * resto consome pelo namespace instalado, nunca pela string do bundle — assim
 * uma renomeação aparece num lugar só.
 *
 * @example
 * const registry = new BindingsRegistry(page);
 * await registry.install();
 * await registry.assertHealthy(); // lança nomeando os módulos quebrados
 */
export class BindingsRegistry {
    private readonly page: EvaluatablePage;
    private lastReport: BindingsReport | null = null;

    constructor(page: EvaluatablePage) {
        this.page = page;
    }

    /** Relatório da última instalação, ou null se ainda não instalou. */
    get report(): BindingsReport | null {
        return this.lastReport;
    }

    /**
     * Resolve todos os módulos e instala o namespace na página.
     *
     * Não lança por si — devolve o diagnóstico. Quem decide o que é fatal é
     * `assertHealthy`, para que o chamador possa logar o quadro completo antes
     * de derrubar (ou seguir degradado, se souber o que está fazendo).
     */
    async install(keys: readonly WAModuleKey[] = WA_MODULE_KEYS): Promise<BindingsReport> {
        const specs = serializeSpecs(keys);

        const raw = await this.page.evaluate(
            (payload: { specs: SerializedSpec[]; globalName: string }) => {
                const { specs: list, globalName } = payload;

                const w = window as unknown as {
                    require?: (id: string) => unknown;
                    Debug?: { VERSION?: string };
                    [k: string]: unknown;
                };

                if (typeof w.require !== 'function') {
                    return {
                        waVersion: null,
                        resolutions: list.map((s) => ({
                            key: s.key,
                            id: s.id,
                            resolved: false,
                            missingMembers: s.expect,
                            error: 'window.require indisponível — bundle não carregou',
                            critical: s.critical,
                        })),
                    };
                }

                const modules: Record<string, unknown> = {};
                const resolutions = list.map((spec) => {
                    let mod: unknown;
                    try {
                        mod = w.require!(spec.id);
                    } catch (err) {
                        return {
                            key: spec.key,
                            id: spec.id,
                            resolved: false,
                            missingMembers: spec.expect,
                            error: err instanceof Error ? err.message : String(err),
                            critical: spec.critical,
                        };
                    }

                    if (mod === undefined || mod === null) {
                        return {
                            key: spec.key,
                            id: spec.id,
                            resolved: false,
                            missingMembers: spec.expect,
                            error: 'módulo resolveu para undefined',
                            critical: spec.critical,
                        };
                    }

                    modules[spec.key] = mod;

                    const missingMembers = spec.expect.filter(
                        (member) => !(member in (mod as object)),
                    );

                    return {
                        key: spec.key,
                        id: spec.id,
                        resolved: true,
                        missingMembers,
                        critical: spec.critical,
                    };
                });

                // Namespace consumido por todo o resto do projeto.
                w[globalName] = {
                    modules,
                    get(key: string) {
                        const found = modules[key];
                        if (found === undefined) {
                            throw new Error(
                                `[wa-runtime] módulo "${key}" não resolvido no bundle do WhatsApp Web`,
                            );
                        }
                        return found;
                    },
                };

                return { waVersion: w.Debug?.VERSION ?? null, resolutions };
            },
            { specs, globalName: REGISTRY_GLOBAL },
        );

        const resolutions = raw.resolutions as ModuleResolution[];
        const unresolved = resolutions.filter((r) => !r.resolved);
        const degraded = resolutions.filter(
            (r) => r.resolved && r.missingMembers.length > 0,
        );
        const fatal = [...unresolved, ...degraded].filter((r) => r.critical);

        this.lastReport = {
            ok: fatal.length === 0,
            waVersion: raw.waVersion,
            total: resolutions.length,
            resolvedCount: resolutions.length - unresolved.length,
            unresolved,
            degraded,
            fatal,
        };

        return this.lastReport;
    }

    /**
     * Lança `BindingsContractError` se algum módulo crítico estiver quebrado.
     *
     * É isto que converte "quebra silenciosa em produção às 3h" em "falha no
     * boot nomeando o módulo".
     */
    async assertHealthy(): Promise<BindingsReport> {
        const report = this.lastReport ?? (await this.install());
        if (!report.ok) throw new BindingsContractError(report);
        return report;
    }

    /**
     * Resumo legível do estado. Módulos degradados não derrubam nada, mas são o
     * sinal antecipado da próxima quebra — logue isto na subida.
     */
    describe(): string {
        const r = this.lastReport;
        if (!r) return 'bindings: não instalado';

        const parts = [
            `bindings: ${r.resolvedCount}/${r.total} resolvidos (WA ${r.waVersion ?? '?'})`,
        ];
        if (r.unresolved.length) {
            parts.push(`  ausentes: ${r.unresolved.map((m) => m.id).join(', ')}`);
        }
        if (r.degraded.length) {
            parts.push(
                `  degradados: ${r.degraded
                    .map((m) => `${m.id}[${m.missingMembers.join(',')}]`)
                    .join(', ')}`,
            );
        }
        return parts.join('\n');
    }
}
