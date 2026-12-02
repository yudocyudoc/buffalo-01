// B1.2 candidate: deterministic scalar one-dimensional incremental grid.
// Reuse the pinned upstream PySD wrapper. No model write, LLM, optimizer,
// probabilistic interpretation, or Stella implementation equivalence.
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createSimulationClient} from './simulation-client.mjs';

const sha=x=>createHash('sha256').update(x).digest('hex');
const digest=x=>sha(JSON.stringify(x));
import {prepareGrid} from './sensitivity-grid-contract.mjs';
export {prepareGrid} from './sensitivity-grid-contract.mjs';
const require=(ok,code)=>{if(!ok)throw Error(code);};
const keys=(x,expected)=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===expected.length&&expected.every(k=>Object.hasOwn(x,k));
const finite=Number.isFinite;
const impl=()=>sha(Buffer.concat([
 readFileSync(new URL('./simulation-client.mjs',import.meta.url)),
 readFileSync(new URL('./sensitivity-grid.mjs',import.meta.url)),
 readFileSync(new URL('./sensitivity-grid-contract.mjs',import.meta.url)),
 readFileSync(new URL('../../utilities/SDJsonToXMILE.js',import.meta.url)),
 readFileSync(new URL('../../evals/utilities/simulator/PySDSimulator.js',import.meta.url)),
 readFileSync(new URL('../../third-party/PySD-simulator/simulator.py',import.meta.url))
]));
export async function runSensitivityGrid(baseModel,plan,outputs,{baseIdentity=null}={}){
 const model=structuredClone(baseModel),definition=structuredClone(plan),requested=structuredClone(outputs);
 const {parameter,values,steps}=prepareGrid(model,definition,requested);
 const baseHash=digest(model);
 if(baseIdentity!==null)require(keys(baseIdentity,['revision','model_sha256'])&&Number.isSafeInteger(baseIdentity.revision)&&baseIdentity.revision>0&&baseIdentity.model_sha256===baseHash,'GRID_BASE_IDENTITY_MISMATCH');
 const simulator=scalarSimulatorIdentity();
 const analysis_id=randomUUID(),runs=[];
 const spec=model.specs;
 for(const value of values){
  runs.push(await runScalarScenario(model,parameter,value,requested,steps));
 }
 require(digest(model)===baseHash,'GRID_BASE_MUTATED');
 return {status:'completed',analysis_id,kind:'deterministic_incremental_grid',base:{model_sha256:baseHash,...(baseIdentity?{revision:baseIdentity.revision}:{}),model},plan:definition,outputs:requested,simulator,execution:{integrationMethod:'Euler',dt:spec.dt},runs};
}

// Internal primitive: callers validate model, parameter and budget via prepareGrid.
export const scalarSimulatorIdentity=()=>({name:'PySD',version:'3.14.0',source:'client',implementation_sha256:impl()});
export async function runScalarScenario(model,parameter,value,requested,steps){
 const spec=model.specs;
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
  return {run_id,parameter_value:value,model_sha256,model:scenario,series:Object.fromEntries(entries)};

}
