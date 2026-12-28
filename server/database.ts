import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { MessageChannel, Worker, receiveMessageOnPort } from 'node:worker_threads'

type Value = string | number | null
type Row = Record<string,Value>
type Reply = {rows: Row[], changes:number, error?:string}
export type Database = DatabaseSync | External
let worker: Worker | undefined

// Keep the same serialized statement and transaction semantics as DatabaseSync.
// The driver runs on a dedicated thread. Only one request can be outstanding.
function request(sql:string, params:Value[]=[]):Reply {
  const {port1,port2}=new MessageChannel()
  const signal=new Int32Array(new SharedArrayBuffer(4))
  worker!.postMessage({sql,params,signal,port:port2},[port2])
  if (Atomics.wait(signal,0,0,15000)==='timed-out') {
    console.error('Database timeout. Restart required to discard uncertain transaction state.')
    process.exit(1)
  }
  const reply=receiveMessageOnPort(port1)!.message as Reply
  port1.close()
  if (reply.error) throw new Error('External database error ('+reply.error+')')
  return reply
}

export const external=!!process.env.PACEPINE_DATABASE_URL
const mysql=/^(mysql|mariadb):/.test(process.env.PACEPINE_DATABASE_URL || '')
export const engine=external ? (mysql?'MySQL / MariaDB':'PostgreSQL') : 'SQLite'
export async function connect(importing=false) {
  if (!external) return
  const instance=new Worker(new URL('./driver.ts',import.meta.url),{execArgv:[]})
  await new Promise<void>((resolve,reject)=>{
    instance.once('error',()=>reject(new Error('Database driver failed to start')))
    instance.once('message',ready=>ready ? resolve() : reject(new Error('Check PACEPINE_DATABASE_URL, TLS and database access')))
  })
  worker=instance
  instance.on('exit',()=>{if(worker===instance) {console.error('Database connection lost');process.exit(1)}})
  worker.unref()
  if (!importing && existsSync((process.env.DATA_DIR||'data')+'/pacepine.sqlite')) {
    const check=mysql ? 'table_schema=DATABASE()' : 'table_schema=current_schema()'
    if (!request("SELECT 1 FROM information_schema.tables WHERE "+check+" AND table_name='pacepine_main_settings'").rows.length ||
        !request("SELECT 1 FROM pacepine_main_settings WHERE "+(mysql?'`key`':'key')+"='token'").rows.length)
      throw new Error('Existing SQLite installation detected. Run server/import.ts before switching databases.')
  }
}
export function disconnect() {
  const current=worker
  worker=undefined
  return current?.terminate()
}

const tables=/\b(remembered|accounts|authenticators|identities|goals|settings|providers|workspaces|config)\b/g
export class External {
  private path:string
  private prefix:string
  constructor(path:string,slug:string) {
    this.path=path
    if (!/^[a-z0-9-]{3,32}$/.test(slug)) throw new Error('Invalid database scope')
    this.prefix='pacepine_'+slug.replaceAll('-','_')+'_'
  }
  location(){return this.path}
  close(){ /* Shared driver is closed at process shutdown. */ }
  private translate(sql:string) {
    // SQL templates are internal constants. User data is always bound separately.
    sql=sql.replace(tables,this.prefix+'$1')
    if (mysql) return sql.replace(/\b(key|role|counter)\b/g,'`$1`')
    let i=0
    return sql.replaceAll('?',()=>'$'+(++i))
  }
  exec(sql:string) { request(this.translate(sql)) }
  prepare(sql:string) {
    const statement=this.translate(sql)
    const run=(...params:Value[])=>request(statement,params)
    return {run,get:(...params:Value[])=>run(...params).rows[0],all:(...params:Value[])=>run(...params).rows}
  }
}
export function openDatabase(path:string,slug:string):Database {
  if (!external || path===':memory:') return new DatabaseSync(path)
  if (!worker) throw Error('External database has not connected')
  return new External(path,slug)
}
const schemas={
  accounts: `CREATE TABLE IF NOT EXISTS accounts(
      id VARCHAR(36) PRIMARY KEY, username VARCHAR(32) NOT NULL UNIQUE,
      role VARCHAR(10) NOT NULL, hash TEXT NOT NULL, disabled INTEGER NOT NULL DEFAULT 0,
      temporaryUntil BIGINT, revision INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE IF NOT EXISTS remembered(
        digest VARCHAR(64) PRIMARY KEY, id VARCHAR(36) NOT NULL, revision INTEGER NOT NULL, expires BIGINT NOT NULL)`,
  security: `CREATE TABLE IF NOT EXISTS authenticators(userId VARCHAR(36) PRIMARY KEY, secret TEXT NOT NULL,
      counter BIGINT NOT NULL, recovery TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS identities(userId VARCHAR(36) NOT NULL, provider VARCHAR(16) NOT NULL,
        clientId VARCHAR(512) NOT NULL, issuer VARCHAR(512) NOT NULL, subject VARCHAR(255) NOT NULL,
        PRIMARY KEY(userId,provider), UNIQUE(provider,clientId,issuer,subject))`,
  store: `CREATE TABLE IF NOT EXISTS goals(id VARCHAR(36) PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS settings(key VARCHAR(32) PRIMARY KEY, value TEXT NOT NULL)`,
  platform: `CREATE TABLE IF NOT EXISTS workspaces(slug VARCHAR(32) PRIMARY KEY,name TEXT NOT NULL,created VARCHAR(32) NOT NULL,disabled INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS config(id INTEGER PRIMARY KEY, registration INTEGER NOT NULL)`,
  providers: `CREATE TABLE IF NOT EXISTS providers(provider VARCHAR(16) PRIMARY KEY, data TEXT NOT NULL)`
}
export function schema(db:Database, name:keyof typeof schemas, local:string) {
  if (!(db instanceof External)) return db.exec(local)
  for(const statement of schemas[name].split(';').map(s=>s.trim()).filter(Boolean)){
    db.exec(mysql ? statement.replaceAll('TEXT','LONGTEXT').replace(/((?:issuer|clientId) VARCHAR\(512\))/g,'$1 CHARACTER SET ascii COLLATE ascii_bin')+' DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin' : statement)
  }
}
export function upsert(db:Database,table:'providers'|'settings'|'goals',key:string,value:string) {
  const [id,column]=table==='providers'?['provider','data']:table==='settings'?['key','value']:['id','data']
  const suffix=db instanceof External && mysql ? ' ON DUPLICATE KEY UPDATE '+column+'=?' :
    ' ON CONFLICT('+id+') DO UPDATE SET '+column+'=?'
  db.prepare('INSERT INTO '+table+' VALUES (?,?)'+suffix).run(key,value,value)
}
export function insertUnique(db:Database,sql:string,...params:Value[]) {
  try { return db.prepare(sql).run(...params).changes }
  catch(error) {
    if(error instanceof Error && /(?:UNIQUE constraint failed|\(23505\)|\(ER_DUP_ENTRY\))/.test(error.message)) return 0
    throw error
  }
}
