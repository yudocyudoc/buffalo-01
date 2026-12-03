// Single saved run, exact scalar names and two finite full-grid series.
// No sampling, interpolation or silently dropped variables.
import {digest} from './provider-wire.mjs';
import {RUN_ID,validRun} from './project-runs.mjs';
const require=(ok,code)=>{if(!ok)throw Error(code);};
const canon=s=>s.toLowerCase().replace(/[\s_]+/g,'_');
export async function acquireSingleRun(request,id,variables){
 require(typeof id==='string'&&RUN_ID.test(id)&&Array.isArray(variables)&&variables.length===2&&new Set(variables).size===2&&variables.every(v=>typeof v==='string'&&v.trim()&&v!=='time'),'VIZ_SINGLE_SELECTION');
 const response=await request('/project/runs/'+id);
 require(response.status===200,'VIZ_RUN_UNAVAILABLE_'+response.status);
 const body=await response.text(),run=JSON.parse(body);
 require(['server','client'].includes(run.simulator?.source)&&validRun(run,run.simulator.source),'VIZ_RUN_INVALID');
 const parent=await request('/project/model/revisions/'+run.revision);
 require(parent.status===200,'VIZ_PARENT_UNAVAILABLE');
 const modelBody=await parent.text();
 require(await digest(modelBody)===run.model_sha256&&parent.headers.get('x-buffalo-model-sha256')===run.model_sha256,'VIZ_PARENT_IDENTITY');
 const model=JSON.parse(modelBody),time=run.series.time;
 require(time.length>=2&&time.length<=401&&model.specs.timeUnits===run.settings.timeUnits,'VIZ_SINGLE_GRID');
 const data={time},units={};
 for(const v of variables){
  const names=model.variables.filter(x=>x.name===v),cols=Object.keys(run.series).filter(k=>k!=='time'&&canon(k)===canon(v));
  require(names.length===1&&names[0].type==='stock'&&cols.length===1&&typeof names[0].units==='string'&&names[0].units.trim(),'VIZ_SINGLE_VARIABLE');
  data[v]=run.series[cols[0]];units[v]=names[0].units;
 }
 require(units[variables[0]]===units[variables[1]],'VIZ_SINGLE_UNITS');
 const series={[id]:data};
 return {run_id:id,revision:run.revision,model_sha256:run.model_sha256,run_sha256:await digest(body),variables:[...variables],units,timeUnits:run.settings.timeUnits,samples:time.length,series,series_sha256:await digest(JSON.stringify(series))};
}
