import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {simulationModel} from './simulation-fixture.mjs';
import {runSensitivityGrid} from './sensitivity-grid.mjs';
const sha=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const model=simulationModel();model.specs.stopTime=4;
const before=structuredClone(model);
const plan={name:'Inventory sensitivity',method:'grid',numRuns:3,variables:[{variableName:'Demand',distribution:'incremental',min:4,max:6}]};
const report=await runSensitivityGrid(model,plan,['Inventory','Demand']);
assert.equal(report.status,'completed');assert.equal(report.base.model_sha256,sha(before));
assert.deepEqual(report.runs.map(r=>r.parameter_value),[4,5,6]);
assert.equal(new Set(report.runs.map(r=>r.run_id)).size,3);
for(const r of report.runs){
 const expected=structuredClone(before);expected.variables[0].equation=String(r.parameter_value);
 assert.deepEqual(r.model,expected);assert.equal(r.model_sha256,sha(expected));
 assert.deepEqual(r.series.time,[0,1,2,3,4]);
 assert.deepEqual(r.series.Inventory,[0,1,2,3,4].map(t=>10+t*r.parameter_value));
 assert.deepEqual(r.series.Demand,Array(5).fill(r.parameter_value));
}
assert.deepEqual(model,before);
console.log(JSON.stringify(report));
