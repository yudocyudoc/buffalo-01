// Buffalo client contract for the deterministic structure analysis.
// Runtime-neutral names shared with the transport ceiling.
export const structureTools=[
 {name:'get_structure_analysis',description:'Read the deterministic structure analysis of the current saved model revision, computed by the server without simulation: for each stock the class of its instantaneous net law (dS/dt = b - k*S) or an explicit reason it cannot be classified, flows that drain it proportionally with their time constant, native delay and smoothing calls with their roles, outflows built from a delay of the stock\'s own inflows, the assumptions used, and formulation best-practice findings (embedded constants, unguarded divisions by stocks, hard-coded time switches, overloaded equations). Use it to explain or check model structure. It does not verify units, initial values or behavior, and it is not a validation of the model.',inputSchema:{type:'object',properties:{},required:[],additionalProperties:false}}
];
export const STRUCTURE_CLIENT_TOOLS=Object.freeze(structureTools.map(t=>'client_'+t.name));
