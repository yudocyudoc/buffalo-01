// Exact project-backed acquisition for the original comparison tool.
// Deliberately one variable, two runs, same full time grid. No resampling.
import {digest} from './provider-wire.mjs';
import {RUN_ID,validRun} from './project-runs.mjs';
const require=(ok,code)=>{if(!ok)throw Error(code);};
const canon=s=>s.toLowerCase().replace(/[\s_]+/g,'_');
export async function acquireComparison(request,runIds,variable){
 require(Array.isArray(runIds)&&runIds.length===2&&new Set(runIds).size===2&&runIds.every(id=>typeof id==='string'&&RUN_ID.test(id))&&typeof variable==='string'&&variable.trim()&&variable!=='time','VIZ_SELECTION');
 const rows=[],series={};
 for(const id of runIds){
  const r=await request('/project/runs/'+id);require(r.status===200,'VIZ_RUN_UNAVAILABLE_'+r.status);
  const body=await r.text(),run=JSON.parse(body);
  require(['server','client'].includes(run.simulator?.source)&&validRun(run,run.simulator.source),'VIZ_RUN_INVALID');
  const parent=await request('/project/model/revisions/'+run.revision);require(parent.status===200,'VIZ_PARENT_UNAVAILABLE');
  const modelBody=await parent.text();
  require(await digest(modelBody)===run.model_sha256&&parent.headers.get('x-buffalo-model-sha256')===run.model_sha256,'VIZ_PARENT_IDENTITY');
  const model=JSON.parse(modelBody),matches=model.variables.filter(v=>v.name===variable),cols=Object.keys(run.series).filter(k=>k!=='time'&&canon(k)===canon(variable));
  require(matches.length===1&&cols.length===1&&typeof matches[0].units==='string'&&matches[0].units.trim()&&model.specs.timeUnits===run.settings.timeUnits,'VIZ_VARIABLE_OR_UNITS');
  require(run.series.time.length>=2&&run.series.time.length<=1000,'VIZ_SAMPLE_LIMIT');
  const row={run_id:id,revision:run.revision,model_sha256:run.model_sha256,run_sha256:await digest(body),timeUnits:run.settings.timeUnits,units:matches[0].units,samples:run.series.time.length};
  if(rows.length)require(row.timeUnits===rows[0].timeUnits&&row.units===rows[0].units&&JSON.stringify(run.series.time)===JSON.stringify(series[runIds[0]].time),'VIZ_INCOMPATIBLE_GRIDS_OR_UNITS');
  rows.push(row);series[id]={time:run.series.time,[variable]:run.series[cols[0]]};
 }
 return {variable,rows,series,series_sha256:await digest(JSON.stringify(series))};
}
