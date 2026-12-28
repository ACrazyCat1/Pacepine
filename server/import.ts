import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { basename, join } from 'node:path'
import { connect, disconnect, external, External, schema, engine } from './database.ts'

const dir=process.env.DATA_DIR || 'data'
const system=join(dir,'system.sqlite')
if (!external || !existsSync(join(dir,'security.key'))) throw Error('An external database and the existing security.key are required.')
const registry=new DatabaseSync(system,{readOnly:true})
const sources=[system]
for(const row of registry.prepare('SELECT slug FROM workspaces').all()){
  const slug=String(row.slug)
  if(!/^[a-z0-9-]{3,32}$/.test(slug) || slug==='system') throw Error('Invalid workspace ID')
  sources.push(slug==='main'?join(dir,'pacepine.sqlite'):join(dir,'workspaces',slug+'.sqlite'))
}
registry.close()
if(!sources.includes(join(dir,'pacepine.sqlite')) || sources.some(path=>!existsSync(path)))
  throw Error('Missing workspace database')

const columns={
  accounts:'id,username,role,hash,disabled,temporaryUntil,revision',
  authenticators:'userId,secret,counter,recovery', identities:'userId,provider,clientId,issuer,subject',
  config:'id,registration',workspaces:'slug,name,created,disabled',providers:'provider,data',
  settings:'key,value',goals:'id,data'
}
await connect(true)
try {
  // MySQL DDL commits implicitly. Create all tables before the data transaction.
  const targets=sources.map(path=>{
    const db=new External(path,path===join(dir,'pacepine.sqlite')?'main':basename(path,'.sqlite'))
    schema(db,'accounts','')
    schema(db,'security','')
    if(path===system) {schema(db,'platform','');schema(db,'providers','')}
    else schema(db,'store','')
    return {db,path}
  })
  const driver=targets[0].db
  driver.exec('BEGIN')
  try {
    for(const {db,path} of targets){
      const source=new DatabaseSync(path,{readOnly:true})
      try{
        for(const [table,fields] of Object.entries(columns)){
          if(['config','workspaces','providers'].includes(table) && path!==system) continue
          if(['settings','goals'].includes(table) && path===system) continue
          if(db.prepare('SELECT 1 FROM '+table+' LIMIT 1').get()) throw Error('Destination is not empty. Import cancelled.')
          const names=fields.split(',')
          const insert=db.prepare('INSERT INTO '+table+' ('+fields+') VALUES ('+names.map(()=>'?').join(',')+')')
          for(const row of source.prepare('SELECT '+fields+' FROM '+table).iterate()){
            insert.run(...names.map(name=>row[name] as string|number|null))
          }
        }
      }finally{source.close()}
    }
    driver.exec('COMMIT')
  }catch(error){driver.exec('ROLLBACK'); throw error}
  console.log('Imported',sources.length-1,'workspaces and system data into',engine)
}finally{await disconnect()}
