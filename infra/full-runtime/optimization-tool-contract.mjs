// Bounded Buffalo subset of the documented optimization interface, not Powell.
const str={type:'string'},num={type:'number'},integer={type:'integer'};
const enumeration=(...values)=>({type:'string',enum:values});
const object=(properties,required=Object.keys(properties))=>({type:'object',properties,required,additionalProperties:false});
const array=items=>({type:'array',items});
export const optimizationTools=[
 {name:'get_optimization_scope',description:'Read the host-authorized model revision, fixed calibration payoff, permitted parameter bounds, minimum tolerance and remaining simulation budget. No simulation.',inputSchema:object({})},
 {name:'create_optimization',description:'Define a session-local bounded scalar golden-section calibration search. Use the authorized payoffName and action minimize, one exact parameter within host bounds, explicit tolerance and numSims. No model edit or simulation. This is not Powell.',inputSchema:object({name:str,method:enumeration('golden_section_scalar'),parameters:array(object({variableName:str,min:num,max:num})),payoff:object({payoffName:str,action:enumeration('minimize')}),tolerance:num,numSims:integer})},
 {name:'list_optimization_analyses',description:'List optimization definitions and their status in this session. Completed reports are persistent.',inputSchema:object({})},
 {name:'run_optimization',description:'Execute the specified optimizationIndex once using real PySD. Reserve its full simulation budget before execution. Persist and verify the complete trace before returning. No application of the winning parameter. Budget exhaustion is not convergence.',timeout:120000,inputSchema:object({optimizationIndex:integer})},
 {name:'get_optimization_report',description:'Read a permitted completed optimization report and return its evaluated candidates, termination reason and source identities. No simulation.',inputSchema:object({optimization_id:str})}
];
export const OPTIMIZATION_CLIENT_TOOLS=Object.freeze(optimizationTools.map(t=>'client_'+t.name));
