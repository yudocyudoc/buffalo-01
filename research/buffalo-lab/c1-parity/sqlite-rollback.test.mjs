import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {rollbackAndThrow} from './sqlite-rollback.mjs';
for(const action of ['ABORT','ROLLBACK'])test('preserve SQLite '+action+' error identity and rollback state',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec("CREATE TABLE witness (id INTEGER); CREATE TRIGGER fail_write BEFORE INSERT ON witness BEGIN SELECT RAISE("+action+",'ORIGINAL_WRITE_FAILURE'); END");
  db.exec('BEGIN IMMEDIATE');let original;
  try{db.exec('INSERT INTO witness VALUES(1)');assert.fail('expected SQLite failure');}catch(e){original=e;}
  assert.equal(original.message,'ORIGINAL_WRITE_FAILURE');
  assert.equal(db.isTransaction,action==='ABORT');
  assert.throws(()=>rollbackAndThrow(db,original),e=>e===original);
  assert.equal(db.isTransaction,false);
  assert.equal(db.prepare('SELECT count(*) n FROM witness').get().n,0);
  db.exec('BEGIN IMMEDIATE; COMMIT');
 }finally{db.close();}
});
test('cleanup failure preserves original error identity and cleanup error separately',()=>{
 const original=new Error('ORIGINAL_WRITE_FAILURE'),cleanup=new Error('ROLLBACK_WRITE_FAILURE');
 const db={isTransaction:true,exec(sql){assert.equal(sql,'ROLLBACK');throw cleanup;}};
 assert.throws(()=>rollbackAndThrow(db,original),e=>{
  assert(e instanceof AggregateError);assert.equal(e.cause,original);
  assert.deepEqual(e.errors,[original,cleanup]);return true;
 });
});
test('transaction-state inspection failure preserves both causes',()=>{
 const original=new Error('ORIGINAL_WRITE_FAILURE'),cleanup=new Error('STATE_READ_FAILURE');
 const db={get isTransaction(){throw cleanup;}};
 assert.throws(()=>rollbackAndThrow(db,original),e=>e instanceof AggregateError&&e.cause===original&&e.errors[0]===original&&e.errors[1]===cleanup);
});
