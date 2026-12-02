// Offline experimental client tools, on the original SD-AI dynamic tool protocol.
import assert from 'node:assert/strict';
import {isDeepStrictEqual} from 'node:util';
import {sha} from './semantic-live-plan.mjs';
import {TARGETS} from './semantic-packets.mjs';
import {checkPairedComparisonClaim} from '../../../infra/full-runtime/ltm-fidelity.mjs';
import {toolResultToText} from '../../../agent/utilities/ToolResultFormatter.js';

const sections=['trajectories','structure','activity','relative_scores','dominance','normalization'];
const sectionOf={identical_trajectory:'trajectories',constant_offset:'trajectories',peak_to_peak_changed:'trajectories',extrema_times_changed:'trajectories',
 structural_cycles_changed:'structure',normalization_groups_changed:'normalization',normalization_method_changed:'normalization',dominance_changed:'dominance',coalition_membership_shift:'dominance'};
const str={type:'string'},num={type:'number'},bool={type:'boolean'};
const enumeration=values=>({type:'string',enum:values});
const array=items=>({type:'array',items});
const object=(properties,required)=>({type:'object',properties,required});
export const FACT_CLIENT_TOOLS=[
 {name:'get_saved_comparison_facts',description:'Request calculated facts on the complete immutable baseline/intervention grid, with source identities. Choose sections and exact normalized variable names for trajectories. Returns a fact_id. No new simulation.',
  inputSchema:object({sections:array(enumeration(sections)),variables:array(str)},['sections'])},
 {name:'review_saved_comparison_claims',description:'Review structured assertions against facts you actually received. Each claim needs its own relevant fact_id. Use changed true/false for change claims, value for constant_offset, and both partitions, leaving/entering and exact start/end for coalition_membership_shift. Declare any unresolved rubric targets in limits. If accepted, finish with exactly approved_terminal; otherwise revise, request facts or declare limits. No unreviewed prose in this experimental structured output.',
  inputSchema:object({claims:array(object({kind:enumeration(Object.keys(sectionOf)),fact_id:str,variable:str,changed:bool,value:num,start:num,end:num,baseline_partition:num,comparison_partition:num,leaving:str,entering:str},['kind','fact_id'])),limits:array(enumeration(TARGETS))},['claims','limits'])}
];
export const FACT_TOOL_NAMES=FACT_CLIENT_TOOLS.map(t=>'client_'+t.name);

function validList(xs,allowed,max){return Array.isArray(xs)&&xs.length<=max&&new Set(xs).size===xs.length&&xs.every(x=>allowed.includes(x));}
function sameKeys(o,keys){return o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>keys.includes(k));}
export function calculatedFacts(prepared,args,{version=1}={}){
 if(version===2)return calculatedFactsV2(prepared,args);
 const ref=prepared.reference,grid=prepared.selected[0].run.series.time;
 assert(sameKeys(args,['sections','variables'])&&validList(args.sections,sections,sections.length)&&args.sections.length,'FACT_SECTIONS');
 const variables=args.variables??[];
 assert(validList(variables,ref.trajectories.map(t=>t.variable),ref.trajectories.length),'FACT_VARIABLES');
 assert(args.sections.includes('trajectories')?variables.length>0:variables.length===0,'FACT_VARIABLE_SCOPE');
 const payload={contract:'BUFFALO_SAVED_COMPARISON_FACTS_V1',caseId:prepared.caseId,source:{evidence_sha256:prepared.evidence_sha256,identities:ref.identities,aliases:['baseline','intervention']},
  grid:{start:grid[0],end:grid.at(-1),samples:grid.length,time_units:ref.time_units,time_sha256:sha(grid)},scope:{sections:args.sections,variables},facts:{}};
 for(const section of args.sections){
  if(section==='trajectories')payload.facts[section]=ref.trajectories.filter(t=>variables.includes(t.variable));
  if(section==='structure')payload.facts[section]=ref.structural_cycles;
  if(section==='activity')payload.facts[section]=ref.activity;
  if(section==='relative_scores')payload.facts[section]={units:ref.score_units,groups:ref.comparableGroups.map(g=>({cycles:g.cycles,baseline_partition:g.baseline_partition,comparison_partition:g.comparison_partition,loopScores:g.loopScores}))};
  if(section==='dominance')payload.facts[section]={groups:ref.comparableGroups.map(({loopScores,...g})=>g),unmatched:ref.unmatchedGroups,cycle_ids:ref.activity.map(a=>({cycle:a.cycle,baseline:a.baseline.id,comparison:a.comparison.id}))};
  if(section==='normalization')payload.facts[section]={rules:prepared.feedbacks.map(f=>f.normalization),comparable_groups:ref.comparableGroups.map(g=>({cycles:g.cycles,baseline_partition:g.baseline_partition,comparison_partition:g.comparison_partition})),unmatched:ref.unmatchedGroups};
 }
 assert(Buffer.byteLength(JSON.stringify(payload))<=40000,'FACT_PAYLOAD_LIMIT');
 return {...payload,fact_id:sha(payload)};
}

// Exact case/whitespace normalization; never substitute different variables.
const normalizeName=s=>s.trim().toLowerCase().replace(/\s+/g,'_');
export const FACT_CLIENT_TOOLS_V2=FACT_CLIENT_TOOLS.map(t=>t.name==='get_saved_comparison_facts'?{...t,
 description:'Get calculated comparisons on the full saved grid. Omit variables, use [], or ["*"] to obtain all selected reference trajectories. Display names or canonical names are accepted. The reference covers a selected subset of model variables; the response lists supported names and any unreturned requested variables. Other requested sections remain available. No new simulation.'}:t);
function v2Diagnostic(code,available,details={}){
 return {contract:'BUFFALO_FACT_REQUEST_DIAGNOSTIC_V2',status:'REQUEST_REJECTED',error:code,available_variables:available,available_sections:sections,
 instruction:'Use the listed exact names or omit variables for all selected reference trajectories. Request other model variables through the existing saved-series tools; do not substitute a different variable.',...details};
}
function calculatedFactsV2(prepared,args){
 const ref=prepared.reference,grid=prepared.selected[0].run.series.time;
 const available=ref.trajectories.map(t=>t.variable);
 if(!sameKeys(args,['sections','variables'])||!validList(args.sections,sections,sections.length)||!args.sections.length)return v2Diagnostic('INVALID_SECTIONS',available);
 const requested=args.variables??[];
 if(!Array.isArray(requested)||requested.length>128||requested.some(v=>typeof v!=='string'||!v.trim()||v.length>256))return v2Diagnostic('INVALID_VARIABLES',available);
 const wantsTrajectory=args.sections.includes('trajectories');
 const all=requested.length===0||(requested.length===1&&requested[0]==='*');
 if(requested.includes('*')&&!all)return v2Diagnostic('AMBIGUOUS_WILDCARD',available);
 if(!wantsTrajectory&&requested.length)return v2Diagnostic('VARIABLES_REQUIRE_TRAJECTORIES',available);
 const knownModelNames=new Set(prepared.selected.flatMap(run=>(run.model?.variables??[]).map(v=>v.name).filter(n=>Array.isArray(run.run.series[normalizeName(n)])).map(normalizeName)));
 const unmatched=wantsTrajectory&&!all?requested.filter(v=>!available.includes(normalizeName(v))).map(v=>({requested:v,reason:knownModelNames.has(normalizeName(v))?'NOT_IN_SELECTED_REFERENCE':'UNKNOWN_VARIABLE'})):[];
 const variables=wantsTrajectory?(all?[...available]:[...new Set(requested.map(normalizeName).filter(v=>available.includes(v)))]):[];
 const selectedSections=args.sections.filter(k=>k!=='trajectories'||variables.length);
 if(!selectedSections.length)return v2Diagnostic('NO_REQUESTED_TRAJECTORIES_AVAILABLE',available,{unreturned_variables:unmatched});
 const payload={contract:'BUFFALO_SAVED_COMPARISON_FACTS_V2',caseId:prepared.caseId,source:{evidence_sha256:prepared.evidence_sha256,identities:ref.identities,aliases:['baseline','intervention']},
  grid:{start:grid[0],end:grid.at(-1),samples:grid.length,time_units:ref.time_units,time_sha256:sha(grid)},scope:{sections:selectedSections,variables},facts:{},
  coverage:{status:unmatched.length?'PARTIAL':'COMPLETE_REQUESTED_SCOPE',available_variables:available,unreturned_variables:unmatched,trajectory_scope:'SELECTED_REFERENCE_VARIABLES_ONLY'}};
 // Exact all-grid tied extrema compression, no subsampling.
 const compact=ext=>ext.times.length===grid.length&&ext.times.every((t,i)=>t===grid[i])?{value:ext.value,times:{kind:'ALL_SAVED_GRID_TIMES',count:grid.length,time_sha256:sha(grid)}}:structuredClone(ext);
 for(const section of selectedSections){
  if(section==='trajectories')payload.facts[section]=ref.trajectories.filter(t=>variables.includes(t.variable)).map(t=>{
   const row=structuredClone(t);for(const key of ['baseline','comparison','delta'])for(const bound of ['min','max'])row[key][bound]=compact(t[key][bound]);return row;
  });
  else payload.facts[section]=calculatedFacts(prepared,{sections:[section]}).facts[section];
 }
 if(Buffer.byteLength(JSON.stringify({...payload,fact_id:'0'.repeat(64)}))>40000)return v2Diagnostic('FACT_PAYLOAD_LIMIT',available,{instruction:'Request fewer sections or variables per call; no facts were returned.'});
 return {...payload,fact_id:sha(payload)};
}

// Separate offline analysis-lab schema; historical declarations and facts stay unchanged.
const labSections={...sectionOf,cycle_active_samples:'activity',trajectory_endpoint:'trajectories'};
const fieldsByKind={
 identical_trajectory:['variable'],constant_offset:['variable','value'],peak_to_peak_changed:['variable','changed'],
 extrema_times_changed:['variable','changed'],structural_cycles_changed:['changed'],normalization_groups_changed:['changed'],
 normalization_method_changed:['changed'],dominance_changed:['changed'],
 coalition_membership_shift:['baseline_partition','comparison_partition','leaving','entering'],
 cycle_active_samples:['side','loop','value'],trajectory_endpoint:['side','variable','endpoint','value','decimals']
};
export const FACT_CLIENT_TOOLS_LAB=FACT_CLIENT_TOOLS_V2.map(t=>t.name==='review_saved_comparison_claims'?{...t,
 description:'Check proposed claims against delivered facts. For cycle_active_samples use side baseline/comparison, exact loop ID and integer value; for trajectory_endpoint use side, variable, endpoint initial/final, value and decimals. Other kinds use only their relevant fields. Correct contradictions or explicitly limit the analysis. End only with approved_terminal from the last accepted review. This verifies structured propositions, not full scientific coverage.',
 inputSchema:object({claims:array(object({...t.inputSchema.properties.claims.items.properties,kind:enumeration(Object.keys(labSections)),side:enumeration(['baseline','comparison']),loop:str,endpoint:enumeration(['initial','final']),decimals:num},['kind','fact_id'])),limits:array(enumeration(TARGETS))},['claims','limits'])}:t);

export function createStructuredReview(prepared,{version=1,analysisLab=false}={}){
 const claimSections=analysisLab?labSections:sectionOf;
 const grid=prepared.selected[0].run.series.time;
 const reference={...prepared.reference,normalization_rules:prepared.feedbacks.map(f=>f.normalization)};
 const issued=new Map(),history=[];let approved=null;
 // Evidence must be in an actual prior planner tool message with a corresponding
 // completed WS event and matching issued payload, not just a successful client request.
 function delivered(attempts,events){
  const messages=JSON.parse(attempts.filter(a=>a.kind==='planner').at(-1)?.request??'{}').messages??[];
  return new Set(events.filter(e=>e.toolName==='client_get_saved_comparison_facts'&&!e.isError).flatMap(e=>{
   const text=toolResultToText(e.result);
   if(!messages.some(m=>m.role==='tool'&&m.tool_call_id===e.callId&&m.content===text))return [];
   try{const p=JSON.parse(text);return issued.has(p.fact_id)&&isDeepStrictEqual(issued.get(p.fact_id),p)?[p.fact_id]:[];}catch{return [];}
  }));
 }
 function handle(message,attempts,events){
  const {toolName,arguments:args}=message;
  if(toolName==='get_saved_comparison_facts'){
   const payload=calculatedFacts(prepared,args,{version});
   if(!payload.fact_id){history.push({tool:toolName,diagnostic:payload});return payload;}
   issued.set(payload.fact_id,payload);
   history.push({tool:toolName,payload});return payload;
  }
  assert.equal(toolName,'review_saved_comparison_claims','FACT_TOOL_SCOPE');
  approved=null;
  assert(sameKeys(args,['claims','limits'])&&Array.isArray(args.claims)&&args.claims.length<=16&&validList(args.limits,TARGETS,TARGETS.length),'CLAIM_SCHEMA');
  const received=delivered(attempts,events);
  const claims=args.claims.map(c=>{
   const allowed=analysisLab?['kind','fact_id','start','end',...(fieldsByKind[c?.kind]??[])]:['kind','fact_id','variable','changed','value','start','end','baseline_partition','comparison_partition','leaving','entering'];
   assert(sameKeys(c,allowed)&&Object.hasOwn(claimSections,c.kind)&&typeof c.fact_id==='string','CLAIM_SCHEMA');
   if(analysisLab)assert(fieldsByKind[c.kind].every(k=>Object.hasOwn(c,k)),'CLAIM_REQUIRED_FIELDS');
   const section=claimSections[c.kind],p=issued.get(c.fact_id),start=c.start??grid[0],end=c.end??grid.at(-1);
   const interval=grid.includes(start)&&grid.includes(end)&&start<=end;
   const sufficient=interval&&received.has(c.fact_id)&&p.scope.sections.includes(section)&&(section!=='trajectories'||p.scope.variables.includes(c.variable));
   const verdict=checkPairedComparisonClaim(reference,{...c,start,end},grid);
   return {claim:{...c,start,end},execution_evidence:sufficient?'REQUESTED_SCOPE_FACTS_DELIVERED':'REQUESTED_SCOPE_FACTS_NOT_ESTABLISHED',
    reference_verdict:sufficient?verdict:{status:verdict.status,reason:'No relevant fact delivery established; request facts or declare limit.'}};
  });
  const represented=new Set(claims.map(r=>claimSections[r.claim.kind]==='normalization'?'limits':claimSections[r.claim.kind]));
  const omissions=TARGETS.filter(t=>!represented.has(t));
  // A target with any narrow checked assertion is not thereby complete.
  // Limits make omitted targets explicit; the full prose rubric is not certified.
  const missing=omissions.filter(t=>!args.limits.includes(t));
  const accepted=claims.every(r=>r.execution_evidence==='REQUESTED_SCOPE_FACTS_DELIVERED'&&r.reference_verdict.status==='supported')&&!missing.length;
  const result={contract:'BUFFALO_STRUCTURED_CLAIM_REVIEW_V1',status:accepted?'ANNOTATED_CLAIMS_ACCEPTED':'REVIEW_REQUIRED',claims,limits:args.limits,unaddressed_targets:missing,complete_analysis_certified:false};
  if(accepted){
   // Only the checked claims and explicit limitations may be emitted as the terminal.
   const terminal=['Checked saved-grid claims:',...claims.map(r=>JSON.stringify(r.claim)),'Explicit limitations: '+(args.limits.join(', ')||'none'),'Scope: structured claims only; not a complete scientific analysis.'].join('\n');
   result.approved_terminal=terminal;approved=terminal;
  }
  history.push({tool:toolName,received_fact_ids:[...received],result});return result;
 }
 return {handle,history,assertTerminal(text){
  assert(approved!==null&&text===approved,'FULL_STRUCTURED_TERMINAL_NOT_APPROVED');
  return {status:'ANNOTATED_CLAIMS_ACCEPTED',terminal_sha256:sha(text),complete_analysis_certified:false};
 }};
}
