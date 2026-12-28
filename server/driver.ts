import { readFileSync } from 'node:fs'
import { parentPort } from 'node:worker_threads'
import { Client } from 'pg'
import { createConnection, type ResultSetHeader } from 'mysql2/promise'

async function start(){
  const url=new URL(process.env.PACEPINE_DATABASE_URL!)
  const mysql=['mysql:','mariadb:'].includes(url.protocol)
  if(!mysql && !['postgres:','postgresql:'].includes(url.protocol)) throw Error()
  const mode=url.searchParams.get('sslmode') || 'verify-full'
  if(!['disable','verify-full'].includes(mode)||[...url.searchParams.keys()].some(k=>k!=='sslmode')) throw Error()
  const options={
    host:url.hostname.replace(/^\[|\]$/g,''),port:Number(url.port || (mysql?3306:5432)),
    user:decodeURIComponent(url.username),password:decodeURIComponent(url.password),
    database:decodeURIComponent(url.pathname.slice(1))
  }
  if(!options.database||!options.user) throw Error()
  const connection=mysql ? await createConnection({...options,connectTimeout:8000,charset:'utf8mb4',
    serverPublicKey:process.env.PACEPINE_MYSQL_PUBLIC_KEY ? readFileSync(process.env.PACEPINE_MYSQL_PUBLIC_KEY) : undefined,
    ssl:mode==='disable'?undefined:{rejectUnauthorized:true,verifyIdentity:true}}) :
    new Client({...options,connectionTimeoutMillis:8000,ssl:mode==='disable'?false:{rejectUnauthorized:true}})
  if(connection instanceof Client) await connection.connect()
  const lost=()=>process.exit(1)
  if(connection instanceof Client) connection.on('error',lost)
  else connection.on('error',lost)
  parentPort!.on('message',async ({sql,params,signal,port})=>{
    try {
      let rows,changes
      if(connection instanceof Client){
        const result=await connection.query(sql,params)
        rows=result.rows
        changes=result.rowCount
      }else{
        const [result]=params.length ? await connection.execute(sql,params) : await connection.query(sql)
        rows=Array.isArray(result)?result:[]
        changes=(result as ResultSetHeader).affectedRows
      }
      for(const row of rows as Record<string,unknown>[]){
        for(const field of ['userId','clientId','temporaryUntil']){
          const lower=field.toLowerCase()
          if(lower in row){row[field]=row[lower];delete row[lower]}
        }
        for(const field of ['temporaryUntil','counter','n']) if(row[field]!=null) row[field]=Number(row[field])
      }
      port.postMessage({rows,changes})
    }catch(error){
      port.postMessage({error:(error as {code?:string}).code||'query failed'})
    }finally{
      port.close()
      Atomics.store(signal,0,1)
      Atomics.notify(signal,0)
    }
  })
  parentPort!.postMessage(true)
}
start().catch(()=>{parentPort!.postMessage(false);process.exitCode=1})
