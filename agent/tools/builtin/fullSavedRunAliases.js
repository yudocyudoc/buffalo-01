export const FULL_SAVED_RUN_ALIASES = 'BUFFALO_FULL_SESSION_ALIASES_V1';
export const FULL_RUN_ALIASES = Object.freeze(['baseline', 'intervention']);
export const FULL_ALIAS_ERROR = 'FULL_UNKNOWN_SAVED_RUN: use baseline or intervention';

export function validateAnalysisRunAliases(session, runIds, runName) {
  if (session.context?.savedRunIdentity !== FULL_SAVED_RUN_ALIASES) return;
  if ((runIds !== undefined && (!Array.isArray(runIds) || new Set(runIds).size !== runIds.length ||
      runIds.some(id => !FULL_RUN_ALIASES.includes(id)))) ||
      (runName !== undefined && !FULL_RUN_ALIASES.includes(runName))) {
    throw Error(FULL_ALIAS_ERROR);
  }
}
