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

// Actual native provider usage observed in run 46581226525; full raw bytes in R2.
test('native usage from actual Gemma accepts cache metadata and fractional neurons without changing raw object',()=>{
 const u={prompt_tokens:6957,completion_tokens:11,total_tokens:6968,prompt_tokens_details:{cached_tokens:0},neurons:63.54545211791992};
 const wire={max_completion_tokens:2048},raw=JSON.stringify(u);
 assert.equal(quotedUsage(u,wire,'NATIVE_BINDING'),715000);
 assert.equal(JSON.stringify(u),raw);
 assert.throws(()=>quotedUsage(u,wire),/QUOTE_USAGE_FIELDS/);
 for(const patch of [{total_tokens:6967},{neurons:-1},{neurons:NaN},{neurons:1e6},{prompt_tokens_details:{cached_tokens:6958}},{prompt_tokens_details:{cached_tokens:0,unknown:1}},{unknown_billable_tokens:1}])assert.throws(()=>quotedUsage({...u,...patch},wire,'NATIVE_BINDING'));
 assert.equal(quotedUsage({...u,neurons:70},wire,'NATIVE_BINDING'),770000);
});
