/**
 * Camada de bindings — a única fronteira do projeto com os internos do
 * WhatsApp Web.
 *
 * Regra da arquitetura: **nenhum outro módulo pode escrever
 * `window.require('WAWeb…')`**. Todo acesso passa por `WA_MODULES` e pelo
 * namespace instalado pelo `BindingsRegistry`.
 *
 * O motivo é operacional, não estético. Foram 23 quebras por mudança interna do
 * bundle no upstream em 12 meses. Com a fronteira concentrada, uma renomeação é
 * uma linha em `modules.ts` e um erro de boot que nomeia o módulo — em vez de
 * um `undefined is not a function` espalhado por 145 pontos de uso.
 */

export {
    WA_MODULES,
    WA_MODULE_KEYS,
    CRITICAL_MODULE_KEYS,
    type WAModuleKey,
    type WAModuleSpec,
} from './modules';

export { BindingsRegistry, REGISTRY_GLOBAL } from './registry';

export {
    BindingsContractError,
    type BindingsReport,
    type EvaluatablePage,
    type ModuleResolution,
} from './types';
