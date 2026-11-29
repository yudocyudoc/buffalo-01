import test from 'node:test';
import assert from 'node:assert/strict';
import {quotedCharge,quotedReserve,quotedUsage,rehearsalTransport,endpoint} from './commercial-contract.mjs';
test('published neurons quote rounds up each class and bounds usage',()=>{
 assert.equal(quotedCharge(0,0),0);assert.equal(quotedCharge(50,20),22000);
 assert.equal(quotedReserve({max_completion_tokens:2048}),26224000);
 assert.equal(quotedReserve({max_completion_tokens:8192}),28072000);
 assert.throws(()=>quotedCharge(256001,1),/QUOTE_TOKEN_BOUND/);
 assert.throws(()=>quotedUsage({prompt_tokens:50,completion_tokens:20,total_tokens:71},{max_completion_tokens:2048}),/QUOTE_TOTAL_MISMATCH/);
});
test('transport has no default responder or arbitrary endpoint',()=>{
 assert.throws(()=>rehearsalTransport('1'.repeat(32)),undefined);
 assert.throws(()=>endpoint('https://elsewhere.test'),/ACCOUNT_IDENTITY/);
});
