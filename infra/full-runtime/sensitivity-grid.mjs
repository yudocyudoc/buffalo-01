// B1.2 candidate: deterministic scalar one-dimensional incremental grid.
// Reuse the pinned upstream PySD wrapper. No model write, LLM, optimizer,
// probabilistic interpretation, or Stella implementation equivalence.
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createSimulationClient} from './simulation-client.mjs';

const sha=x=>createHash('sha256').update(x).digest('hex');
const digest=x=>sha(JSON.stringify(x));
const require=(ok,code)=>{if(!ok)throw Error(code);};
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const keys=(x,expected)=>object(x)&&Object.keys(x).length===expected.length&&expected.every(k=>Object.hasOwn(x,k));
const finite=Number.isFinite;
const literal=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const canonical=x=>x.toLowerCase().replace(/\s+/g,'_');
const impl=()=>sha(Buffer.concat([
 readFileSync(new URL('./simulation-client.mjs',import.meta.url)),
 readFileSync(new URL('./sensitivity-grid.mjs',import.meta.url)),
 readFileSync(new URL('../../utilities/SDJsonToXMILE.js',import.meta.url)),
 readFileSync(new URL('../../evals/utilities/simulator/PySDSimulator.js',import.meta.url)),
 readFileSync(new URL('../../third-party/PySD-simulator/simulator.py',import.meta.url))
]));
export function prepareGrid(model,plan,outputs){
 require(object(model)&&Array.isArray(model.variables)&&model.variables.length>0&&model.variables.length<=64&&Array.isArray(model.relationships),'GRID_INVALID_MODEL');
 const spec=model.specs;
 require(object(spec)&&spec.integrationMethod==='Euler'&&[spec.startTime,spec.stopTime,spec.dt].every(finite)&&spec.dt>0&&spec.stopTime>=spec.startTime,'GRID_EULER_REQUIRED');
 const steps=(spec.stopTime-spec.startTime)/spec.dt;
 require(finite(steps)&&Number.isSafeInteger(steps)&&steps<=2000&&(spec.saveStep===undefined||spec.saveStep===spec.dt),'GRID_UNSUPPORTED_TIME_GRID');
 require(!model.modules?.length&&!spec.arrayDimensions?.length&&model.variables.every(v=>object(v)&&typeof v.name==='string'&&v.name.trim()&&['stock','flow','variable'].includes(v.type)&&typeof v.equation==='string'&&v.equation.trim()&&!v.arrayEquations&&!v.dimensions?.length&&!v.subType&&!v.additionalProperties&&!v.crossLevelGhostOf&&!v.graphicalFunction?.points?.length),'GRID_SCALAR_FLAT_ONLY');
 require(new Set(model.variables.map(v=>canonical(v.name))).size===model.variables.length&&!model.variables.some(v=>canonical(v.name)==='time'),'GRID_AMBIGUOUS_NAMES');
 require(keys(plan,['name','method','numRuns','variables'])&&typeof plan.name==='string'&&plan.name.trim()&&plan.name.length<=128&&plan.method==='grid'&&Number.isInteger(plan.numRuns)&&plan.numRuns>=2&&plan.numRuns<=16&&Array.isArray(plan.variables)&&plan.variables.length===1,'GRID_UNSUPPORTED_PLAN');
 const variable=plan.variables[0];
 require(keys(variable,['variableName','distribution','min','max'])&&typeof variable.variableName==='string'&&variable.distribution==='incremental'&&finite(variable.min)&&finite(variable.max)&&variable.min<variable.max&&finite(variable.max-variable.min),'GRID_UNSUPPORTED_DISTRIBUTION');
 const target=model.variables.find(v=>v.name===variable.variableName);
 require(target?.type==='variable'&&literal.test(target.equation.trim())&&finite(Number(target.equation)),'GRID_PARAMETER_NOT_LITERAL_AUXILIARY');
 require(Array.isArray(outputs)&&outputs.length>0&&outputs.length<=8&&new Set(outputs).size===outputs.length&&outputs.every(n=>typeof n==='string'&&model.variables.some(v=>v.name===n)),'GRID_INVALID_OUTPUTS');
 const values=Array.from({length:plan.numRuns},(_,i)=>i===plan.numRuns-1?variable.max:variable.min+(variable.max-variable.min)*i/(plan.numRuns-1));
 require(values.every((v,i)=>finite(v)&&(i===0||v>values[i-1])),'GRID_DEGENERATE_VALUES');
 require(values.length*(steps+1)*(outputs.length+1)<=50000,'GRID_OUTPUT_LIMIT');
 return {parameter:target.name,values,steps};
}

export async function runSensitivityGrid(baseModel,plan,outputs,{baseIdentity=null}={}){
 const model=structuredClone(baseModel),definition=structuredClone(plan),requested=structuredClone(outputs);
 const {parameter,values,steps}=prepareGrid(model,definition,requested);
 const baseHash=digest(model);
 if(baseIdentity!==null)require(keys(baseIdentity,['revision','model_sha256'])&&Number.isSafeInteger(baseIdentity.revision)&&baseIdentity.revision>0&&baseIdentity.model_sha256===baseHash,'GRID_BASE_IDENTITY_MISMATCH');
 const simulator={name:'PySD',version:'3.14.0',source:'client',implementation_sha256:impl()};
 const analysis_id=randomUUID(),runs=[];
 const spec=model.specs;
 for(const value of values){
  const scenario=structuredClone(model);
  scenario.variables.find(v=>v.name===parameter).equation=String(value);
  const model_sha256=digest(scenario),run_id=randomUUID();
  const client=createSimulationClient();
  const result=await client.request({type:'run_model'},scenario);
  require(result.simulated===true,'GRID_SIMULATION_FAILED_'+run_id+'_'+String(result.error??'').slice(0,300));
  const raw=client.runs.get(result.runId)?.data;
  const time=raw?.time;
  require(Array.isArray(time)&&time.length===steps+1&&time.every((t,i)=>finite(t)&&Math.abs(t-(spec.startTime+i*spec.dt))<=1e-9*Math.max(1,Math.abs(t))&&(i===0||t>time[i-1])),'GRID_TIME_MISMATCH');
  const entries=[['time',time]];
  for(const name of requested){
   const column=raw[name.replace(/\s+/g,'_')];
   require(Array.isArray(column)&&column.length===time.length&&column.every(finite),'GRID_OUTPUT_MISSING_OR_NONFINITE_'+name);
   entries.push([name,column]);
  }
  require(digest(scenario)===model_sha256,'GRID_SCENARIO_MUTATED');
  runs.push({run_id,parameter_value:value,model_sha256,model:scenario,series:Object.fromEntries(entries)});
 }
 require(digest(model)===baseHash,'GRID_BASE_MUTATED');
 return {status:'completed',analysis_id,kind:'deterministic_incremental_grid',base:{model_sha256:baseHash,...(baseIdentity?{revision:baseIdentity.revision}:{}),model},plan:definition,outputs:requested,simulator,execution:{integrationMethod:'Euler',dt:spec.dt},runs};
}
