// One private project per structureConformance test: a hard one-call ceiling
// per case and eight calls for the whole run. The request itself travels in the
// grant, prepared by the manual script from the eval category, so the operator
// Worker stays free of the eval code.
export const CASES=Object.freeze(['drain','growth','net-growth','inflow-drain','goal-seek','aging-chain','delay3','smth1']);
// Exact structureConformance test names, in the same order.
export const TEST_NAMES=Object.freeze(['Proportional drain with no inflow','Proportional growth with no outflow','Net growth from births and deaths',
 'Constant inflow with a proportional drain','Goal seeking adjustment','Two stage aging chain',
 'Third order material delay with the builtin','First order information smoothing']);
export const LIMIT=1;
// v2 adds the private capture of rejected engine responses; v1 rows stay as recorded.
export const PREFIX='one-shot-buffalo-structure-conformance-v2-';
export const probeId=name=>PREFIX+name;
export const projectId=name=>'buffalo-structure-v2-'+name;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export function validRequest(r){
 return r!==null&&typeof r==='object'&&!Array.isArray(r)&&Object.keys(r).sort().join()==='backgroundKnowledge,problemStatement,prompt'&&
  ['prompt','problemStatement','backgroundKnowledge'].every(k=>typeof r[k]==='string'&&r[k].length>0&&r[k].length<=4000);
}
export function validGrant(g,now=Date.now()){
 return CASES.includes(g?.case_name)&&g.test_name===TEST_NAMES[CASES.indexOf(g.case_name)]&&g.project===projectId(g.case_name)&&
  g.max_calls===LIMIT&&validRequest(g.request)&&/^[a-f0-9]{40}$/.test(g.source_commit)&&/^sha256:[a-f0-9]{64}$/.test(g.image_digest)&&
  uuid.test(g.run_id)&&Number.isSafeInteger(g.expires)&&g.expires>now&&g.expires-now<=22*60000;
}
