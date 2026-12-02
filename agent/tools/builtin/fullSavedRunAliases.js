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

const ANALYSIS_TOOLS = new Set(['discuss_model_across_runs', 'discuss_model_with_seldon', 'generate_ltm_narrative']);

// In Full alias sessions, validate before executing the native analysis handler.
// Preserve the original arguments: no coercion, guessed prompt or automatic repair.
export async function invokeFullAnalysisTool(session, name, toolDef, input) {
  if (session?.context?.savedRunIdentity !== FULL_SAVED_RUN_ALIASES || !ANALYSIS_TOOLS.has(name)) {
    return toolDef.handler(input);
  }
  const parsed = toolDef.inputSchema.safeParse(input);
  const errors = parsed.success ? [] : parsed.error.issues.map(issue => ({
    path: issue.path.join('.') || '(arguments)', message: issue.message
  }));
  const allowed = FULL_RUN_ALIASES.join(', ');
  if (input?.runName !== undefined && !FULL_RUN_ALIASES.includes(input.runName)) {
    errors.push({path: 'runName', message: FULL_ALIAS_ERROR});
  }
  const ids = input?.parameters?.runIds;
  if (Array.isArray(ids)) {
    ids.forEach((id, index) => {
      if (!FULL_RUN_ALIASES.includes(id)) errors.push({path: 'parameters.runIds.' + index, message: FULL_ALIAS_ERROR});
    });
    if (new Set(ids).size !== ids.length) errors.push({path: 'parameters.runIds', message: 'Duplicate run identifiers are not allowed'});
  }
  if (errors.length) return {isError: true, content: [{type: 'text', text: JSON.stringify({
    error: 'FULL_TOOL_ARGUMENTS_INVALID', tool: name, allowed_run_aliases: FULL_RUN_ALIASES,
    errors, instruction: 'Correct all listed fields. Use the required top-level prompt for discussion tools; allowed run aliases: ' + allowed
  })}]};
  return toolDef.handler(input);
}
