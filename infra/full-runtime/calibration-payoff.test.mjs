import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {digest} from './provider-wire.mjs';
import {simulationModel} from './simulation-fixture.mjs';
import {loadCalibrationObservations,evaluateCalibrationGrid} from './calibration-payoff.mjs';
async function fixture(){
 const model=simulationModel();model.specs.stopTime=4;
 model.variables[0].units='items/Day';model.variables[2].units='items';
 const identity={revision:1,model_sha256:await digest(JSON.stringify(model))};
 const runs=[];
 for(const value of [4,5,6]){
  const scenario=structuredClone(model);scenario.variables[0].equation=String(value);
  runs.push({run_id:randomUUID(),parameter_value:value,model_sha256:await digest(JSON.stringify(scenario)),model:scenario,
   series:{time:[0,1,2,3,4],Inventory:[0,1,2,3,4].map(t=>10+t*value),Demand:Array(5).fill(value)}});
 }
 const report={status:'completed',analysis_id:randomUUID(),kind:'deterministic_incremental_grid',base:{...identity,model},
  plan:{name:'grid',method:'grid',numRuns:3,variables:[{variableName:'Demand',distribution:'incremental',min:4,max:6}]},
  outputs:['Inventory','Demand'],simulator:{name:'PySD',version:'3.14.0',source:'client',implementation_sha256:'a'.repeat(64)},execution:{integrationMethod:'Euler',dt:1},runs};
 const data={source:{kind:'synthetic_control',label:'analytic fixture; not empirical data'},timeUnits:'Day',time:[0,2,4],
  observations:{Inventory:{units:'items',values:[10,20,30]},Demand:{units:'items/Day',values:[5,5,5]}}};
 const definition={name:'fit',method:'equal_variable_scaled_mse',elements:[{variableName:'Inventory',scale:2},{variableName:'Demand',scale:1}]};
 return {report,data,definition,identity,model};
}
test('known analytic scaled MSE, complete residuals and finite-grid winner',async()=>{
 const {report,data,definition}=await fixture(),raw=JSON.stringify(data),before=JSON.stringify({report,data,definition});
 const result=await evaluateCalibrationGrid(report,raw,definition);
 // Inventory MSE = 20/3, scaled = 5/3; Demand MSE = 1.
 assert(Math.abs(result.evaluations[0].score-4/3)<1e-12);
 assert.equal(result.evaluations[1].score,0);
 assert(Math.abs(result.evaluations[2].score-4/3)<1e-12);
 assert.deepEqual(result.evaluations[0].components[0].residual,[0,-2,-4]);
 assert.deepEqual(result.best_evaluated,{score:0,run_ids:[report.runs[1].run_id]});
 assert.equal(result.dataset_sha256,await digest(raw));
 assert.equal(result.report_sha256,await digest(JSON.stringify(report)));
 assert.equal(JSON.stringify({report,data,definition}),before);
});
test('reject mismatched units, incomplete data, unknown variables and out-of-grid times',async()=>{
 for(const [mutate,error] of [
  [d=>d.timeUnits='hour',/CALIBRATION_TIME_UNITS/],
  [d=>d.observations.Inventory.units='kg',/CALIBRATION_VARIABLE_UNITS/],
  [d=>d.observations.Inventory.values.pop(),/CALIBRATION_INVALID_VALUES/],
  [d=>d.observations.Inventory.values[0]=null,/CALIBRATION_INVALID_VALUES/],
  [d=>d.time[1]=0,/CALIBRATION_INVALID_TIMES/],
  [d=>d.time[1]=2.5,/PAYOFF_OBSERVATION_OFF_GRID/],
  [d=>d.time[2]=5,/CALIBRATION_TIME_RANGE/],
  [d=>{d.observations.Unknown=d.observations.Demand;delete d.observations.Demand;},/CALIBRATION_UNKNOWN_VARIABLE/]
 ]){
  const {report,data,definition}=await fixture();mutate(data);
  await assert.rejects(evaluateCalibrationGrid(report,JSON.stringify(data),definition),error);
 }
});
test('reject incomplete or duplicate payoff elements, nonpositive scales and unsupported weighting',async()=>{
 for(const mutate of [
  d=>d.elements.pop(),d=>d.elements[1].variableName='Inventory',d=>d.elements[0].scale=0,
  d=>d.elements[0].scale=-1,d=>d.elements[0].weight=1
 ]){
  const {report,data,definition}=await fixture();mutate(definition);
  await assert.rejects(evaluateCalibrationGrid(report,JSON.stringify(data),definition),/PAYOFF_EXACT_OBSERVED/);
 }
 const {report,data,definition}=await fixture();definition.method='Stella';
 await assert.rejects(evaluateCalibrationGrid(report,JSON.stringify(data),definition),/PAYOFF_UNSUPPORTED_DEFINITION/);
});
test('bind input bytes and base, reject report missing required output and numeric overflow',async()=>{
 const {report,data,definition,identity,model}=await fixture(),raw=JSON.stringify(data);
 const a=await loadCalibrationObservations(raw,model,identity),b=await loadCalibrationObservations(raw+'\n',model,identity);
 assert.notEqual(a.source_sha256,b.source_sha256);
 await assert.rejects(loadCalibrationObservations(raw,model,{...identity,model_sha256:'0'.repeat(64)}),/CALIBRATION_BASE_IDENTITY/);
 await assert.rejects(loadCalibrationObservations('{',model,identity),/CALIBRATION_INVALID_JSON/);
 await assert.rejects(loadCalibrationObservations(' '.repeat(256*1024+1),model,identity),/CALIBRATION_DATA_SIZE/);
 const missing=structuredClone(report);missing.outputs.pop();for(const r of missing.runs)delete r.series.Demand;
 await assert.rejects(evaluateCalibrationGrid(missing,raw,definition),/PAYOFF_MISSING_OUTPUT/);
 data.observations.Inventory.values[0]=1e308;
 await assert.rejects(evaluateCalibrationGrid(report,JSON.stringify(data),definition),/PAYOFF_NONFINITE_SCORE/);
});
test('tie reports every equal best candidate without pretending to select an optimum',async()=>{
 const {report,data,definition}=await fixture();
 for(const r of report.runs){r.series.Inventory=[10,15,20,25,30];r.series.Demand=[5,5,5,5,5];}
 const result=await evaluateCalibrationGrid(report,JSON.stringify(data),definition);
 assert.deepEqual(result.best_evaluated,{score:0,run_ids:report.runs.map(r=>r.run_id)});
});
