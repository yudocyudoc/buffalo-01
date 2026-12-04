// Compatible bounded Buffalo calibration contract; not exact Stella schemas.
// Raw observations and fixed scales are supplied by the trusted host, not Merlin.
const str={type:'string'},num={type:'number'},integer={type:'integer'};
const object=(properties,required=Object.keys(properties))=>({type:'object',properties,required,additionalProperties:false});
const array=items=>({type:'array',items});
export const calibrationTools=[
 {name:'load_calibration_data',description:'Select the host-authorized, already stored observation dataset for the current model revision. Returns its UUID runId, observed variable names, units, fixed scales and provenance. No file dialog or generated observations.',inputSchema:object({requestedVariables:array(str)},[])},
 {name:'create_payoff',description:'Create an immutable calibration payoff using the loaded calibrationRunId and every returned variable with its exact host-authorized scale. isCalibration must be true. No automatic Stella weighting.',inputSchema:object({name:str,isCalibration:{type:'boolean'},calibrationRunId:str,elements:array(object({variableName:str,scale:num}))})},
 {name:'list_payoffs',description:'List payoffs created by this adapter in this session. Completed definitions remain in project storage.',inputSchema:object({})},
 {name:'evaluate_calibration_grid',description:'Ask the server to score an authorized persisted sensitivity grid against a session payoff; no new simulation or optimization. Requires analysis_id and payoffIndex. Returns exact candidate scores and source references.',inputSchema:object({analysis_id:str,payoffIndex:integer})},
 {name:'get_calibration_evaluation',description:'Read an authorized completed calibration evaluation by UUID. Returns a bounded summary, not raw observation data.',inputSchema:object({evaluation_id:str})}
];
export const CALIBRATION_CLIENT_TOOLS=Object.freeze(calibrationTools.map(t=>'client_'+t.name));
