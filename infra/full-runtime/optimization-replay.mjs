// Reconstruct the scalar search from saved trajectories, not from reported
// scores or a declared winner. This does NOT independently rerun PySD.
import {prepareCalibrationOptimization} from './calibration-optimization-contract.mjs';
import {scoreCalibrationCandidate} from './calibration-payoff.mjs';
import {minimizeScalar} from './scalar-minimize.mjs';
import {digest} from './provider-wire.mjs';
import {RUN_ID} from './project-runs.mjs';
const require=(ok,code)=>{if(!ok)throw Error(code);};
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const keys=(x,n)=>obj(x)&&Object.keys(x).length===n.length&&n.every(k=>Object.hasOwn(x,k));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const id=x=>typeof x==='string'&&RUN_ID.test(x);
const finite=Number.isFinite;
export async function replayOptimization(report,model,identity,sources){
 require(keys(report,['status','kind','optimization_id','base','dataset_id','dataset_record_sha256','dataset_sha256','payoff_id','payoff_record_sha256','payoff_sha256','plan','outputs','simulator','execution','optimizer','search','runs','limitation'])&&report.status==='completed'&&report.kind==='bounded_scalar_calibration_v1'&&id(report.optimization_id),'OPTIMIZATION_REPORT_SHAPE');
 require(same(report.base,{...identity,model}),'OPTIMIZATION_REPORT_BASE');
 const {dataset,payoff,parameter,steps,outputs,min,max,tolerance,numSims,dat,pay}=await prepareCalibrationOptimization(model,identity,sources,report.plan);
 require(report.dataset_id===dat.record_id&&report.dataset_record_sha256===sources.dataset.sha256&&report.dataset_sha256===dataset.source_sha256&&report.payoff_id===pay.record_id&&report.payoff_record_sha256===sources.payoff.sha256&&report.payoff_sha256===await digest(JSON.stringify(payoff)),'OPTIMIZATION_REPORT_SOURCES');
 const {simulator,execution,optimizer}=report;
 require(same(outputs,report.outputs)&&keys(simulator,['name','version','source','implementation_sha256'])&&simulator.name==='PySD'&&simulator.version==='3.14.0'&&simulator.source==='client'&&hash(simulator.implementation_sha256)&&keys(execution,['integrationMethod','dt'])&&execution.integrationMethod==='Euler'&&execution.dt===model.specs.dt&&keys(optimizer,['method','implementation_sha256'])&&optimizer.method==='golden_section_scalar'&&hash(optimizer.implementation_sha256),'OPTIMIZATION_REPORT_ENGINE');
 require(report.limitation==='best evaluated candidate only; interval tolerance is not a global optimality or identifiability certificate','OPTIMIZATION_REPORT_LIMITATION');
 require(Array.isArray(report.runs)&&report.runs.length>=4&&report.runs.length<=numSims,'OPTIMIZATION_REPORT_RUNS');
 let cursor=0;
 const ids=new Set(),spec=model.specs;
 const search=await minimizeScalar({min,max,tolerance,numSims},async value=>{
  const item=report.runs[cursor++];
  require(keys(item,['run','evaluation']),'OPTIMIZATION_REPORT_MISSING_CANDIDATE');
  const r=item.run;
  require(keys(r,['run_id','parameter_value','model_sha256','model','series'])&&id(r.run_id)&&!ids.has(r.run_id)&&r.parameter_value===value&&hash(r.model_sha256),'OPTIMIZATION_REPORT_CANDIDATE');
  ids.add(r.run_id);
  const expected=structuredClone(model);expected.variables.find(v=>v.name===parameter).equation=String(value);
  require(same(r.model,expected)&&await digest(JSON.stringify(expected))===r.model_sha256,'OPTIMIZATION_REPORT_SCENARIO');
  require(keys(r.series,['time',...outputs]),'OPTIMIZATION_REPORT_SERIES');
  const time=r.series.time;
  require(Array.isArray(time)&&time.length===steps+1&&time.every((t,i)=>finite(t)&&Math.abs(t-(spec.startTime+i*spec.dt))<=1e-9*Math.max(1,Math.abs(t))&&(i===0||t>time[i-1]))&&outputs.every(n=>Array.isArray(r.series[n])&&r.series[n].length===time.length&&r.series[n].every(finite)),'OPTIMIZATION_REPORT_SERIES');
  const score=scoreCalibrationCandidate(r,dataset,payoff);
  require(same(score,item.evaluation),'OPTIMIZATION_REPORT_SCORE');
  return score.score;
 });
 require(cursor===report.runs.length&&same(search,report.search),'OPTIMIZATION_REPORT_SEARCH');
 return search;
}
