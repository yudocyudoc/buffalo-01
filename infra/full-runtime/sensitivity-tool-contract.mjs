// Buffalo's deliberately narrower client contract, not Stella's exact schemas.
// Runtime-neutral names shared with the transport ceiling.
const string={type:'string'},number={type:'number'},integer={type:'integer'};
const enumeration=(...values)=>({type:'string',enum:values});
const object=(properties,required=Object.keys(properties))=>({type:'object',properties,required,additionalProperties:false});
const array=items=>({type:'array',items});
export const sensitivityTools=[
 {name:'create_sensitivity_analysis',description:'Define a session-local deterministic grid for ONE scalar literal auxiliary of the current saved Euler model. Only grid and incremental, 2–16 runs. Does not simulate.',inputSchema:object({name:string,method:enumeration('grid'),numRuns:integer,variables:array(object({variableName:string,distribution:enumeration('incremental'),min:number,max:number}))})},
 {name:'list_sensitivity_analyses',description:'List session-local grid definitions and their status. Completed reports persist by analysis_id; definitions do not persist.',inputSchema:object({})},
 {name:'run_sensitivity',description:'Execute a previously defined grid once, using PySD, and persist the complete report before acknowledging. Specify sensitivityIndex and exact output variable names in variablesToPlot; no automatic plotting. Does not change the current model.',timeout:120000,inputSchema:object({sensitivityIndex:integer,variablesToPlot:array(string)})},
 {name:'get_sensitivity_report',description:'Read a completed persisted grid by analysis_id, returning actual initial/final/min/max output values, sample counts and source identities. Historical reports do not describe the current model unless the revision matches. No simulation.',inputSchema:object({analysis_id:string})}
];
export const SENSITIVITY_CLIENT_TOOLS=Object.freeze(sensitivityTools.map(t=>'client_'+t.name));
