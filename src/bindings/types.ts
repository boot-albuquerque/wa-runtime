/**
 * Tipos da camada de bindings.
 *
 * Esta camada não conhece Puppeteer de propósito: ela só precisa de algo capaz
 * de avaliar uma função no contexto da página. Isso mantém `bindings` testável
 * sem browser e permite trocar o transporte (CDP direto, outra automação) sem
 * tocar em nada aqui.
 */

/** Contrato mínimo de página que a camada de bindings exige. */
export interface EvaluatablePage {
    evaluate<Args extends unknown[], Result>(
        fn: (...args: Args) => Result,
        ...args: Args
    ): Promise<Awaited<Result>>;
}

/** Resultado da resolução de um módulo. */
export interface ModuleResolution {
    /** Chave lógica usada no projeto. */
    key: string;
    /** Identificador no bundle do WhatsApp Web. */
    id: string;
    /** O módulo existe e foi carregado. */
    resolved: boolean;
    /** Membros declarados em `expect` que não estão presentes. */
    missingMembers: string[];
    /** Mensagem do erro de resolução, se houve. */
    error?: string;
    /** Reflete `critical` do spec. */
    critical: boolean;
}

/** Diagnóstico completo de uma instalação do registry. */
export interface BindingsReport {
    /** Nenhum módulo crítico com problema. */
    ok: boolean;
    /** `window.Debug.VERSION` no momento da checagem. */
    waVersion: string | null;
    total: number;
    resolvedCount: number;
    /** Módulos que não existem no bundle. */
    unresolved: ModuleResolution[];
    /** Módulos presentes, mas com membros faltando. */
    degraded: ModuleResolution[];
    /** Subconjunto de unresolved/degraded marcado como crítico. */
    fatal: ModuleResolution[];
}

/**
 * Erro lançado quando o bundle do WhatsApp Web mudou de forma incompatível.
 *
 * Carrega o relatório inteiro: a mensagem nomeia os módulos críticos, e
 * `report` traz também os degradados não-fatais, que são o sinal antecipado da
 * próxima quebra.
 */
export class BindingsContractError extends Error {
    readonly report: BindingsReport;

    constructor(report: BindingsReport) {
        const fatal = report.fatal
            .map((m) =>
                m.resolved
                    ? `${m.id} (membros ausentes: ${m.missingMembers.join(', ')})`
                    : `${m.id} (módulo não existe)`,
            )
            .join('\n  - ');

        super(
            `O bundle do WhatsApp Web mudou de forma incompatível ` +
                `(versão ${report.waVersion ?? 'desconhecida'}).\n` +
                `Módulos críticos com problema:\n  - ${fatal}\n` +
                `Total: ${report.resolvedCount}/${report.total} resolvidos, ` +
                `${report.degraded.length} degradados.`,
        );

        this.name = 'BindingsContractError';
        this.report = report;
    }
}
