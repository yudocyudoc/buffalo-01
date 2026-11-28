import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {SOURCE} from './semantic-packets.mjs';
import {PINS,verifyAcceptedCapture,makeLedger} from './semantic-live-plan.mjs';
const input=process.argv[2],output=process.argv[3];assert(input&&output);
function readZip(file,digest,name){
 const path=join(input,file);assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'),digest,'ARCHIVE_DIGEST_MISMATCH');
 const raw=execFileSync('unzip',['-p',path,name],{maxBuffer:32*1024*1024});
 return JSON.parse(raw.toString('utf8'));
}
const families=readZip('families.zip',SOURCE.archive_sha256,'c1-parity-families-false-false-false-false-false-false-false-true.json');
const cases=[];
for(const pin of PINS){
 const c=readZip(pin.caseId+'.zip',pin.archive_sha256,'semantic-capture-'+pin.caseId+'.json');
 cases.push(await verifyAcceptedCapture(families,c,pin));
}
const ledger=makeLedger(cases);
mkdirSync(output,{recursive:true});
writeFileSync(join(output,'ledger.json'),JSON.stringify(ledger,null,2)+'\n');
// Separate reviewer reference and provider inputs: never forward the whole case object.
for(const c of cases){
 const {reference,candidates,...guided}=c;
 writeFileSync(join(output,'reference-'+c.caseId+'.json'),JSON.stringify({caseId:c.caseId,reference,question:c.question},null,2)+'\n');
 writeFileSync(join(output,'guided-'+c.caseId+'.json'),JSON.stringify(guided,null,2)+'\n');
 for(const [arm,packet] of Object.entries(candidates))writeFileSync(join(output,c.caseId+'-'+arm+'.json'),JSON.stringify(packet,null,2)+'\n');
}
console.log('C1_SEMANTIC_LIVE_PLAN_READY '+JSON.stringify({plan_sha256:ledger.plan_sha256,execution:ledger.execution,slots:ledger.rows.length,pilot_max_calls:16,total_max_calls:48,max_completion_tokens_total:ledger.max_completion_tokens_total,pilot_max_completion_tokens:ledger.pilot_max_completion_tokens,case_wires:cases.map(c=>({caseId:c.caseId,candidates:Object.fromEntries(Object.entries(c.candidates).map(([a,p])=>[a,{sha256:p.wire_sha256,bytes:p.bytes}]))})),live_provider_calls:0}));
