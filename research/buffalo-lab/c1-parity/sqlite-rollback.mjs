// Preserve the operation error even when SQLite already rolled back or cleanup fails.
export function rollbackAndThrow(db,original){
 try{
  // RAISE(ROLLBACK) and some SQLite errors end the transaction themselves.
  // Older runtimes lacking isTransaction still attempt best-effort cleanup.
  if(db.isTransaction!==false)db.exec('ROLLBACK');
 }catch(cleanup){
  throw new AggregateError([original,cleanup],'SQLITE_TRANSACTION_CLEANUP_FAILED',{cause:original});
 }
 throw original;
}
