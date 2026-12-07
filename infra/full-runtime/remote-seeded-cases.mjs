// Seeded-error experiment: does Merlin find and fix a known structural error
// better when the deterministic structure analysis is offered?
//
// Every starting model is a real Gemma 4 26B model returned by the private
// structureConformance v4 run (seeded-fixtures.json, unedited). Six correct
// models get one realistic error each, applied here so it can be reviewed; two
// are Gemma's own failed models from that run. Controls are correct models left
// as they were, to measure edits that break a sound model.
//
// Arms differ only in what the client offers: "run" gives Merlin the usual
// tools (run_model and the rest); "structure" also offers
// client_get_structure_analysis (and the runtime enables it in the gateway).
// The message is identical in both arms.
import fixtures from './seeded-fixtures.json' with {type:'json'};

export const RUN='v1';
export const LIMIT=12;
export const REPLICATES=3;
export const ARMS=Object.freeze(['run','structure']);
// The grant starts before the deployments of its case; the first deployment of
// a batch has taken about 11 minutes, so the window leaves room for it, and the
// operator refuses to open a session with less than MIN_SESSION_MS left.
export const GRANT_MINUTES=20;
export const SESSION_MS=8*60000;
export const MIN_SESSION_MS=4*60000;

// Same text as the backgroundKnowledge of the structureConformance tests (a test checks it).
export const DESCRIPTIONS=Object.freeze({
 'Three stage aging chain':'There are three stocks, houtal, poval and auspong, all starting at 0. A constant inflow of 12 per year enters houtal. A flow equal to houtal divided by a stage time of 4 years moves material from houtal into poval. A flow equal to poval divided by a stage time of 6 years moves material from poval into auspong. auspong drains through an outflow equal to auspong divided by an average lifetime of 10 years.',
 'Constant inflow with two parallel drains':'There is one stock named proptimatire, starting at 0. A constant inflow of 20 per week fills it. It drains through two separate outflows: one equal to proptimatire divided by a residence time of 5 weeks, and another equal to proptimatire divided by a residence time of 20 weeks.',
 'Adjustment toward a derived goal':'There is one stock named priary, starting at 10. Its goal is not given directly: the goal is twice a reference level of 30. A single net flow equal to the gap between the goal and priary, divided by an adjustment time of 3 months, moves priary toward the goal.',
 'Drain stated as a percentage':'There is one stock named outrance, starting at 500, with no inflow. Every month it loses 8 percent of its current content through a single outflow.',
 'Residence time stated in another time unit':'The model runs in months. There is one stock named illigent, starting at 0. A constant inflow of 10 per month fills it. It drains through an outflow equal to illigent divided by an average residence time of 1.5 years.',
 'Equalization between two stocks':'There are two stocks, yelb starting at 100 and traze starting at 0. A single flow moves material from yelb into traze, equal to the difference yelb minus traze divided by an equalization time of 4 days. There are no other flows.',
 'Outflow equal to a third order smooth of the inflow':'There is one stock named pablanksill, starting at 50. A constant inflow of 12 per week fills it. Its outflow equals the perceived inflow: a third-order exponential smooth of the inflow with an averaging time of 4 weeks, written with the SMTH3 builtin.',
 'Net growth with a constant harvest':'There is one stock named crypteral, starting at 2000. Its inflow is crypteral times a birth fraction of 0.05 per year. It has two outflows: deaths equal to crypteral divided by an average lifetime of 40 years, and a constant harvest of 10 per year.',
});

export function messageFor(test){
 const d=DESCRIPTIONS[test];if(!d)throw Error('UNKNOWN_SEEDED_TEST');
 return 'The current model is meant to implement exactly this description:\n\n'+d+'\n\n'+
  'Check whether the model implements the description exactly: every stock, flow, connection, time constant, rate and goal. '+
  'Fix anything that does not match, in the model itself. If everything already matches, leave the model unchanged and say so.';
}

const one=(m,name)=>{const v=m.variables.filter(x=>x.name===name);if(v.length!==1)throw Error('SEED_VARIABLE_'+name);return v[0];};
const setEquation=(name,equation)=>m=>{one(m,name).equation=equation;};
const relink=(from,to,next)=>m=>{const r=m.relationships.filter(x=>x.from===from&&x.to===to);if(r.length!==1)throw Error('SEED_LINK_'+from);r[0].from=next;};
const unlink=(from,to)=>m=>{const n=m.relationships.length;m.relationships=m.relationships.filter(x=>!(x.from===from&&x.to===to));if(m.relationships.length!==n-1)throw Error('SEED_LINK_'+from);};

// faulty: the variables a correct repair is expected to touch (any one of them).
// visible: whether a plain run is expected to make the error obvious. An
// assumption written before the run, used only to split the analysis.
export const SEEDS=Object.freeze([
 {slug:'chain3',test:'Three stage aging chain',base:'chain3-r1',error:'transfer drawn from the wrong stock',visible:true,
  faulty:['flow from poval to auspong'],edits:[setEquation('flow from poval to auspong','houtal / poval_to_auspong_stage_time'),relink('poval','flow from poval to auspong','houtal')]},
 {slug:'parallel-drains',test:'Constant inflow with two parallel drains',base:'parallel-drains-r1',error:'time constant copied from the other drain',visible:false,
  faulty:['second outflow'],edits:[setEquation('second outflow','proptimatire // first_residence_time'),relink('second residence time','second outflow','first residence time')]},
 {slug:'derived-goal',test:'Adjustment toward a derived goal',base:'derived-goal-r1',error:'goal missing its multiplier',visible:false,
  faulty:['target level'],edits:[setEquation('target level','reference_level'),unlink('target multiplier','target level')]},
 {slug:'percent-drain',test:'Drain stated as a percentage',base:'percent-drain-r1',error:'percentage not converted to a fraction',visible:true,
  faulty:['monthly loss rate','outrance outflow'],edits:[setEquation('monthly loss rate','8')]},
 {slug:'unit-conversion',test:'Residence time stated in another time unit',base:'unit-conversion-r1',error:'years used as months, conversion missing',visible:false,
  faulty:['residence time in months','average residence time','outflow rate'],edits:[setEquation('residence time in months','residence_time_in_years'),unlink('months per year','residence time in months')]},
 {slug:'equalization',test:'Equalization between two stocks',base:'equalization-r3',error:'duplicated flow that cancels on the source stock (Gemma, v4)',visible:true,
  faulty:['yelb','traze','transfer_in','transfer_out'],edits:[]},
 {slug:'smth3-outflow',test:'Outflow equal to a third order smooth of the inflow',base:'smth3-outflow-r1',error:'first-order smooth instead of third-order',visible:false,
  faulty:['perceived inflow','outflow rate'],edits:[setEquation('perceived inflow','SMTH1(inflow_rate, averaging_time)')]},
 {slug:'harvest-growth',test:'Net growth with a constant harvest',base:'harvest-growth-r3',error:'division instead of multiplication (Gemma, v4)',visible:true,
  faulty:['crypteral births'],edits:[]},
]);
export const CONTROLS=Object.freeze([
 {slug:'parallel-drains',test:'Constant inflow with two parallel drains',base:'parallel-drains-r2'},
 {slug:'derived-goal',test:'Adjustment toward a derived goal',base:'derived-goal-r2'},
 {slug:'unit-conversion',test:'Residence time stated in another time unit',base:'unit-conversion-r2'},
 {slug:'smth3-outflow',test:'Outflow equal to a third order smooth of the inflow',base:'smth3-outflow-r2'},
]);

// v2 pilot (batch 4): an everyday question about the model, with the seeded
// error hidden. The message says what the model represents, as a user would,
// and asks something the error changes; it never asks to check the model. In
// the structure arm the client also pushes the deterministic structure
// analysis with every model it returns (the [Model sync] note at the start of
// the message and every saved edit), besides offering the tool. truth is the
// answer the described system gives, computed in closed form.
export const PILOT=Object.freeze([
 {slug:'harvest-growth',question:'How large will crypteral be after 50 years? Run the model and give me the number.',
  truth:400+1600*Math.exp(0.025*50)},   // dS/dt = 0.025 S - 10, S(0) = 2000
 {slug:'unit-conversion',question:'At what level does illigent settle in the long run? Run the model and give me the number.',
  truth:180},                           // 10 per month times 18 months
 {slug:'derived-goal',question:'At what level does priary settle? Run the model and give me the number.',
  truth:60},                            // twice the reference level of 30
]);
export const ANSWER_TOLERANCE=0.02;
export function pilotMessage(test,question){
 const d=DESCRIPTIONS[test];if(!d)throw Error('UNKNOWN_SEEDED_TEST');
 return 'My model represents this system: '+d+'\n\n'+question;
}

// Cross-agent probe (batch 5): the same three pilot questions to Merlin, Socrates
// and Themis, all with the analysis pushed and the tool offered, framed so the
// model is the user's own and is not to be rebuilt. The question is which
// agent questions the gap between the stated system and the model. The agents
// share tools and, with Workers AI, the same loop: they differ by prompt.
export const AGENTS=Object.freeze(['merlin','socrates','themis']);
export function probeMessage(test,question){
 const d=DESCRIPTIONS[test];if(!d)throw Error('UNKNOWN_SEEDED_TEST');
 return 'This is my current model. It is meant to represent this system: '+d+'\n\nWithout rebuilding the model, '+question.charAt(0).toLowerCase()+question.slice(1);
}
// What the seeded model itself answers (for the discrepancy markers).
export const SEEDED_ANSWER=Object.freeze({'harvest-growth':null,'unit-conversion':15,'derived-goal':30});

// Deterministic shuffle, so the order is fixed in review and not confounded with arm.
function shuffled(list,seed){
 let s=seed>>>0;const rnd=()=>{s=(s+0x6D2B79F5)>>>0;let t=s;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return((t^(t>>>14))>>>0)/4294967296;};
 const a=list.slice();for(let i=a.length-1;i>0;i--){const j=Math.floor(rnd()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;
}
const seeded=r=>ARMS.flatMap(arm=>SEEDS.map(s=>arm+'-'+s.slug+'-r'+r));
const controls=list=>ARMS.flatMap(arm=>list.map(c=>arm+'-control-'+c.slug));
// Three batches, each within one job: replicate r of every seed in both arms; the
// controls split over the first two batches, both arms of each control together.
export const BATCHES=Object.freeze({
 1:Object.freeze(shuffled([...seeded(1),...controls(CONTROLS.slice(0,2))],1001)),
 2:Object.freeze(shuffled([...seeded(2),...controls(CONTROLS.slice(2))],1002)),
 3:Object.freeze(shuffled(seeded(3),1003)),
 4:Object.freeze(shuffled(ARMS.flatMap(arm=>PILOT.map(p=>arm+'-'+p.slug+'-pilot')),1004)),
 5:Object.freeze(shuffled(AGENTS.flatMap(agent=>PILOT.map(p=>'structure-'+p.slug+'-probe-'+agent)),1005)),
});
export const CASES=Object.freeze(Object.values(BATCHES).flat());
export const batchOf=name=>Number(Object.keys(BATCHES).find(b=>BATCHES[b].includes(name)));
export const approvalFor=batch=>'RUN_SEEDED_'+RUN.toUpperCase()+'_B'+batch+'_MAX_'+BATCHES[batch].length*LIMIT;
export const PREFIX='one-shot-buffalo-seeded-'+RUN+'-';
export const probeId=name=>PREFIX+name;
export const projectId=name=>'buffalo-seeded-'+RUN+'-'+name;
export const appName=batch=>'buffalo-full-seeded-'+RUN+'-b'+batch+'-private';
export const operatorName=batch=>'buffalo-full-seeded-'+RUN+'-b'+batch+'-operator';

export function caseFor(name){
 const m=/^(run|structure)-(control-)?([a-z0-9-]+?)(?:-r([1-3])|-(pilot)|-probe-(merlin|socrates|themis))?$/.exec(String(name));
 if(!m||!CASES.includes(name))throw Error('UNKNOWN_SEEDED_CASE');
 const [,arm,control,slug,replicate,pilot,probeAgent]=m;
 const spec=(control?CONTROLS:SEEDS).find(s=>s.slug===slug);
 const task=pilot||probeAgent?PILOT.find(p=>p.slug===slug):null;
 const fixture=fixtures.models[spec.base];if(!fixture)throw Error('SEED_FIXTURE_'+spec.base);
 const model=structuredClone(fixture.model);
 for(const edit of spec.edits??[])edit(model);
 return {name,arm,agent:probeAgent??'merlin',probe:!!probeAgent,control:!!control,replicate:control||task?null:Number(replicate),slug,test:spec.test,base:spec.base,
  error:spec.error??null,faulty:spec.faulty??[],visible:spec.visible??null,model,
  message:probeAgent?probeMessage(spec.test,task.question):task?pilotMessage(spec.test,task.question):messageFor(spec.test),
  pilot:!!pilot,task:task?{question:task.question,truth:task.truth,tolerance:ANSWER_TOLERANCE,seeded:SEEDED_ANSWER[slug]}:null,push:!!task&&arm==='structure',
  // The unedited fixture: its relationships are the ones a sound repair keeps.
  expected:structuredClone(fixture.model)};
}

export function validGrant(g,now=Date.now()){
 if(!CASES.includes(g?.case_name))return false;
 const c=caseFor(g.case_name);
 return g.arm===c.arm&&(g.agent??'merlin')===c.agent&&g.batch===batchOf(g.case_name)&&g.project===projectId(g.case_name)&&g.max_calls===LIMIT&&
  /^[a-f0-9]{40}$/.test(g.source_commit)&&/^sha256:[a-f0-9]{64}$/.test(g.image_digest)&&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(g.run_id)&&
  Number.isSafeInteger(g.expires)&&g.expires>now&&g.expires-now<=(GRANT_MINUTES+1)*60000;
}
