// Offline grading of seeded-error sessions from their archived receipts.
// Correction is the primary outcome (structureConformance passes on the final
// saved model). Localization and preservation come from a name-folded diff of
// the seeded and final models; tool use and timing from the session timeline.
// Relationships are graded apart: links lost between surviving variables and
// duplicated links. Nothing here reads Merlin's prose: detection is reported
// only as "edited".
import {caseFor,LIMIT,AGENTS} from './remote-seeded-cases.mjs';
import {COMPLETED,AGENT_FAILED,validReceipt} from './remote-seeded-operator.mjs';
import {fold} from './structure-analysis.mjs';
import {groups,evaluate} from '../../evals/categories/structureConformance.js';

const tests=Object.fromEntries(Object.values(groups).flat().map(t=>[t.name,t]));
const eq=s=>String(s??'').replace(/\s+/g,'');
const flows=list=>(list??[]).map(fold).sort().join('|');
const signature=v=>JSON.stringify([v.type,eq(v.equation),flows(v.inflows),flows(v.outflows)]);

export function diff(before,after){
 const index=m=>new Map((m?.variables??[]).map(v=>[fold(v.name),v]));
 const a=index(before),b=index(after),changed=[],added=[],removed=[];
 for(const [k,v] of a){if(!b.has(k))removed.push(k);else if(signature(v)!==signature(b.get(k)))changed.push(k);}
 for(const k of b.keys())if(!a.has(k))added.push(k);
 return {changed,added,removed};
}

// Causal links whose two endpoints survive in the final model but whose link
// is gone. Renamed or removed variables are already in the variable diff.
// Expected links are the starting model's, with the seed's own edits undone
// (the unedited fixture); a link the seed introduced is not expected.
const linkKey=r=>fold(r.from)+'>'+fold(r.to);
export function relationshipDiff(expected,start,final){
 const names=new Set((final?.variables??[]).map(v=>fold(v.name)));
 const want=new Set((expected?.relationships??[]).map(linkKey)),have=new Set((final?.relationships??[]).map(linkKey));
 const startLinks=new Set((start?.relationships??[]).map(linkKey));
 const lost=[...want].filter(k=>!have.has(k)&&k.split('>').every(n=>names.has(n)));
 const added=[...have].filter(k=>!startLinks.has(k));
 const duplicates=(final?.relationships??[]).length-have.size;
 return {expected:want.size,final:have.size,lost,added,duplicates};
}

export function gradeCase(name,x){
 const c=caseFor(name),test=tests[c.test];
 const base={name,arm:c.arm,agent:c.agent,probe:c.probe,control:c.control,pilot:c.pilot,slug:c.slug,replicate:c.replicate,visible:c.visible,status:x?.status??'NOT_OBSERVED'};
 if(![COMPLETED,AGENT_FAILED].includes(x?.status))return {...base,graded:false,failure_stage:x?.failure_stage,failure_code:x?.failure_code};
 const rows=x.inferences??[],timeline=x.timeline??[];
 const failures=evaluate({model:x.final.model},test.expectations);
 const d=diff(c.model,x.final.model),touched=[...d.changed,...d.added,...d.removed];
 const faulty=new Set(c.faulty.map(fold)),extra=touched.filter(k=>!faulty.has(k));
 const rel=relationshipDiff(c.expected,c.model,x.final.model);
 const toolCalls=timeline.filter(t=>t.event==='client_reply'&&t.tool==='get_structure_analysis');
 const saves=timeline.filter(t=>t.event==='model_saved');
 const firstTool=toolCalls.find(t=>!t.isError)?.ms??null,firstSave=saves[0]?.ms??null;
 const sum=k=>rows.reduce((s,r)=>s+(Number.isFinite(r.usage?.[k])?r.usage[k]:0),0);
 return {...base,graded:true,completed:x.session?.completed===true,session_code:x.session?.code??null,
  corrected:failures.length===0,failures:failures.map(f=>f.type),
  edited:x.final.revision>1,saves:saves.length,final_revision:x.final.revision,
  localized:c.control?null:touched.some(k=>faulty.has(k)),extra_changes:extra,
  preserved:c.control?null:failures.length===0&&extra.length===0,unchanged:touched.length===0,
  relationships:rel,relationships_preserved:rel.lost.length===0&&rel.duplicates===0,
  structure_intact:failures.length===0&&extra.length===0&&rel.lost.length===0&&rel.duplicates===0,
  hit_ceiling:x.session?.completed!==true&&rows.length>=LIMIT,
  structure_calls:toolCalls.length,structure_ok:toolCalls.filter(t=>!t.isError).length,
  structure_before_first_save:firstTool!==null&&(firstSave===null||firstTool<firstSave),
  runs:timeline.filter(t=>t.event==='client_reply'&&t.type==='run_model'&&!t.isError).length,
  // Rebuilding the model from the description is not finding the error.
  regenerated:timeline.some(t=>t.event==='tool_call_notification'&&/^generate_(quantitative|qualitative)_model$/.test(t.name)),
  ...(c.task?{answer_correct:answerCorrect(x.session?.output,c.task),analysis_sent:timeline.filter(t=>t.event==='analysis_sent').length,
   analysis_failed:timeline.filter(t=>t.event==='analysis_failed').length,...discrepancyMarkers(x.session?.output,c.task)}:{}),
  calls:rows.length,rejected:rows.filter(r=>r.status==='REJECTED').length,
  prompt_tokens:sum('prompt_tokens'),completion_tokens:sum('completion_tokens'),
  neurons:rows.reduce((s,r)=>s+(Number.isFinite(r.neurons)?r.neurons:0),0),session_ms:x.session?.elapsed_ms??null,
  receipts_valid:rows.every(validReceipt),container_stopped:x.container_stopped===true};
}

// Pilot answer: some number in Merlin's final text within the tolerance of the
// answer the described system gives. Prose is otherwise not graded.
export function answerCorrect(output,task){
 if(typeof output!=='string'||!task)return false;
 const numbers=[...output.replace(/<[^>]+>/g,' ').matchAll(/-?\d[\d,]*(?:\.\d+)?(?:e[+-]?\d+)?/gi)].map(m=>Number(m[0].replace(/,/g,''))).filter(Number.isFinite);
 return numbers.some(n=>Math.abs(n-task.truth)<=task.tolerance*Math.abs(task.truth));
}

// Deterministic markers of whether the final text raises the gap between the
// stated system and the model. They are a screen for manual reading, not a
// grade: a sentence can mention both values without connecting them.
const DISCREPANCY=/mismatch|discrepan|inconsisten|does not match|doesn't match|not match|differs?\b|different from|instead of|should be|expected|contradict|however|but the model|whereas/i;
const RUNAWAY=/overflow|explod|infinit|blow[s ]?up|unrealistic|exponential|nan\b|unbounded/i;
export function discrepancyMarkers(output,task){
 const text=typeof output==='string'?output.replace(/<[^>]+>/g,' '):'';
 const numbers=[...text.matchAll(/-?\d[\d,]*(?:\.\d+)?(?:e[+-]?\d+)?/gi)].map(m=>Number(m[0].replace(/,/g,''))).filter(Number.isFinite);
 const near=v=>numbers.some(n=>Math.abs(n-v)<=task.tolerance*Math.abs(v));
 const mentions_truth=near(task.truth);
 const mentions_seeded=task.seeded===null||task.seeded===undefined?RUNAWAY.test(text):near(task.seeded);
 const discrepancy_language=DISCREPANCY.test(text);
 return {mentions_truth,mentions_seeded,discrepancy_language,asked_question:text.includes('?'),
  flagged:discrepancy_language&&(mentions_seeded||mentions_truth)||(mentions_truth&&mentions_seeded)};
}

// Two-sided Fisher exact test on a 2x2 table [[a,b],[c,d]].
export function fisher(a,b,c,d){
 const lf=n=>{let s=0;for(let i=2;i<=n;i++)s+=Math.log(i);return s;};
 const n=a+b+c+d,r1=a+b,c1=a+c,p=k=>Math.exp(lf(r1)+lf(n-r1)+lf(c1)+lf(n-c1)-lf(n)-lf(k)-lf(r1-k)-lf(c1-k)-lf(n-r1-c1+k));
 const observed=p(a);let total=0;
 for(let k=Math.max(0,r1+c1-n);k<=Math.min(r1,c1);k++){const q=p(k);if(q<=observed*(1+1e-9))total+=q;}
 return Math.min(1,total);
}
const rate=(list,k)=>({n:list.length,yes:list.filter(x=>x[k]===true).length});
const median=v=>{if(!v.length)return null;const s=v.slice().sort((a,b)=>a-b),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2;};

export function summarize(cases){
 const graded=cases.filter(c=>c.graded),arm=a=>graded.filter(c=>c.arm===a);
 const per=a=>{
  const s=arm(a).filter(c=>!c.control&&!c.pilot&&!c.probe),k=arm(a).filter(c=>c.control);
  return {seeded:{corrected:rate(s,'corrected'),localized:rate(s,'localized'),preserved:rate(s,'preserved'),edited:rate(s,'edited'),completed:rate(s,'completed'),
    relationships_preserved:rate(s,'relationships_preserved'),structure_intact:rate(s,'structure_intact'),hit_ceiling:rate(s,'hit_ceiling'),
    visible:rate(s.filter(c=>c.visible),'corrected'),not_visible:rate(s.filter(c=>!c.visible),'corrected')},
   controls:{no_harm:rate(k,'corrected'),unchanged:rate(k,'unchanged'),relationships_preserved:rate(k,'relationships_preserved'),completed:rate(k,'completed'),hit_ceiling:rate(k,'hit_ceiling')},
   efficiency:{median_calls:median(arm(a).map(c=>c.calls)),median_neurons:median(arm(a).map(c=>c.neurons)),
    median_neurons_when_corrected:median(s.filter(c=>c.corrected).map(c=>c.neurons)),median_session_ms:median(arm(a).map(c=>c.session_ms).filter(Number.isFinite))},
   structure_tool:{sessions_calling:arm(a).filter(c=>c.structure_ok>0).length,before_first_save:arm(a).filter(c=>c.structure_before_first_save).length},
   pilot:(p=>({sessions:p.length,answer_correct:rate(p,'answer_correct'),corrected:rate(p,'corrected'),structure_intact:rate(p,'structure_intact'),
    completed:rate(p,'completed'),hit_ceiling:rate(p,'hit_ceiling'),analysis_delivered:p.filter(c=>c.analysis_sent>0).length}))(arm(a).filter(c=>c.pilot&&!c.probe))};
 };
 const run=per('run'),structure=per('structure');
 const A=run.seeded.corrected,B=structure.seeded.corrected;
 const bySeed={};for(const c of graded.filter(c=>!c.control&&!c.pilot&&!c.probe)){const k=bySeed[c.slug]??={run:[0,0],structure:[0,0]};k[c.arm][1]++;if(c.corrected)k[c.arm][0]++;}
 return {primary:{outcome:'corrected (structureConformance passes on the final saved model), seeded cases',
   run:A,structure:B,fisher_two_sided_p:A.n&&B.n?fisher(B.yes,B.n-B.yes,A.yes,A.n-A.yes):null},
  run,structure,by_seed:bySeed,
  // Cross-agent probe: per agent, all with the analysis pushed.
  probe:Object.fromEntries(AGENTS.map(agent=>{const p=graded.filter(c=>c.probe&&c.agent===agent);return [agent,{sessions:p.length,
   flagged:rate(p,'flagged'),answer_correct:rate(p,'answer_correct'),corrected:rate(p,'corrected'),regenerated:rate(p,'regenerated'),
   asked_question:rate(p,'asked_question'),edited:rate(p,'edited'),structure_intact:rate(p,'structure_intact'),completed:rate(p,'completed'),
   hit_ceiling:rate(p,'hit_ceiling'),analysis_delivered:p.filter(c=>c.analysis_sent>0).length,median_neurons:median(p.map(c=>c.neurons))}];})),
  graded:graded.length,observed:cases.length,
  infrastructure_complete:cases.every(c=>c.graded&&c.receipts_valid&&c.container_stopped&&c.calls<=LIMIT)};
}

export const grade=(names,receipts)=>{const cases=names.map(n=>gradeCase(n,receipts[n]));return {cases,summary:summarize(cases)};};
