// One private project per case: a hard two-call ceiling per case (the model,
// then its explanation and title). A run measures one structureConformance
// group, each test repeated in independent projects. The request itself
// travels in the grant, prepared by the manual script from the eval category,
// so the operator Worker stays free of the eval code.
// One version names every ledger row, project and private resource of a run.
// v2 captured rejected responses, v3 deferred the narrative, v4 measures the
// harder group with replicates. Earlier rows and resources stay as recorded.
export const RUN='v4';
export const GROUP='harderStructures';
export const REPLICATES=3;
export const LIMIT=2;
// Short case slugs and the exact test names of the group, in the same order.
export const SLUGS=Object.freeze(['chain3','parallel-drains','derived-goal','percent-drain','unit-conversion','equalization','smth3-outflow','harvest-growth']);
export const TEST_NAMES=Object.freeze(['Three stage aging chain','Constant inflow with two parallel drains','Adjustment toward a derived goal',
 'Drain stated as a percentage','Residence time stated in another time unit','Equalization between two stocks',
 'Outflow equal to a third order smooth of the inflow','Net growth with a constant harvest']);
export const CASES=Object.freeze(SLUGS.flatMap(slug=>Array.from({length:REPLICATES},(_,i)=>slug+'-r'+(i+1))));
export const testNameFor=name=>{const slug=String(name).replace(/-r\d+$/,'');return TEST_NAMES[SLUGS.indexOf(slug)];};
export const PREFIX='one-shot-buffalo-structure-conformance-'+RUN+'-';
export const probeId=name=>PREFIX+name;
export const projectId=name=>'buffalo-structure-'+RUN+'-'+name;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function validRequest(r){
 return r!==null&&typeof r==='object'&&!Array.isArray(r)&&Object.keys(r).sort().join()==='backgroundKnowledge,problemStatement,prompt'&&
  ['prompt','problemStatement','backgroundKnowledge'].every(k=>typeof r[k]==='string'&&r[k].length>0&&r[k].length<=4000);
}
export function validGrant(g,now=Date.now()){
 return CASES.includes(g?.case_name)&&g.test_name===testNameFor(g.case_name)&&g.project===projectId(g.case_name)&&
  g.max_calls===LIMIT&&validRequest(g.request)&&/^[a-f0-9]{40}$/.test(g.source_commit)&&/^sha256:[a-f0-9]{64}$/.test(g.image_digest)&&
  uuid.test(g.run_id)&&Number.isSafeInteger(g.expires)&&g.expires>now&&g.expires-now<=22*60000;
}
