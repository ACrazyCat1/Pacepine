import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { TOTP } from 'otpauth'
import { Accounts } from '../server/accounts.ts'
import { makeServer } from '../server/http.ts'
import { Store } from '../server/store.ts'
import { providers } from '../shared.ts'

const password='Pass42!!'
const admin={username:'owner',password}
const cookie=(r:Response)=>r.headers.get('set-cookie')?.split(';')[0]??''
function folder(t:TestContext){
  const dir=mkdtempSync(join(tmpdir(),'pacepine-tenant-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return dir
}
async function start(t:TestContext,dir:string) {
  const db=new Store(join(dir,'pacepine.sqlite'),true)
  const server=makeServer(db)
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const addr=server.address()
  assert.ok(addr && typeof addr==='object')
  const origin='http://127.0.0.1:'+addr.port
  let closed=false
  const close=async()=>{
    if(closed)return
    closed=true
    server.closeAllConnections()
    server.close()
    await once(server,'close')
    db.db.close()
  }
  t.after(close)
  const request=(path:string,auth='',fields?:object,method=fields?'POST':'GET')=>fetch(origin+'/api/'+path,{
    headers:{cookie:auth,'Content-Type':'application/json'},method,body:JSON.stringify(fields),redirect:'manual'
  })
  async function system() {
    const db=new DatabaseSync(join(dir,'system.sqlite'))
    const temp=await new Accounts(db).provision('sysadmin')
    db.close()
    const r=await request('system/login','',{username:'sysadmin',password:temp.temporaryPassword,nextPassword:password})
    assert.equal(r.status,200)
    return cookie(r)
  }
  return {request,close,origin,system}
}

test('workspaces, tokens, sessions and system administrators are independent, including after restart',async t=>{
  const dir=folder(t)
  const first=await start(t,dir)
  const {request}=first
  assert.equal((await request('system/setup','',admin)).status,401)
  const system=await first.system()
  assert.equal((await request('state',system)).status,401)
  assert.equal((await request('system/state',system)).status,404)
  assert.equal((await request('system/token',system)).status,404)
  const main=cookie(await request('setup','',admin))
  assert.equal((await request('system/overview',main)).status,401)
  const add=(slug:string)=>request('register','',{slug,name:slug,...admin})
  for (const bad of ['main','admin','system','../../outside']) assert.ok(!(await add(bad)).ok)
  const a=cookie(await add('team-one')),b=cookie(await add('team-two'))
  assert.equal((await add('team-one')).status,409)
  assert.equal((await request('w/team-one/state',b.replace('team-two','team-one'))).status,401)
  assert.equal((await request('w/team-two/accounts',a)).status,401)
  assert.equal((await request('w/team-one/system/overview',a)).status,404)
  const goal=await (await request('w/team-one/goals',a,{title:'Private'})).json()
  assert.equal((await request('w/team-two/goals/'+goal.id,b,{progress:10},'PATCH')).status,404)
  assert.equal((await (await request('w/team-two/state',b)).json()).goals.length,0)
  assert.equal((await (await request('state',main)).json()).goals.length,12)
  const token=(await (await request('w/team-one/token',a)).json()).token
  const mcp=(slug:string)=>fetch(first.origin+'/mcp/'+slug,{headers:{Authorization:'Bearer '+token}})
  assert.equal((await mcp('team-two')).status,401)
  assert.equal((await mcp('team-one')).status,405)
  assert.equal((await request('system/workspaces/team-one',system,{disabled:true},'PATCH')).status,200)
  assert.equal((await request('w/team-one/state',a)).status,423)
  assert.equal((await mcp('team-one')).status,423)
  await request('system/workspaces/team-one',system,{disabled:false,name:'Updated group'},'PATCH')
  assert.equal((await request('w/team-one/state',a)).status,401)
  await request('system/registration',system,{registration:false},'PATCH')
  assert.equal((await add('team-three')).status,403)
  await first.close()
  const newServer=await start(t,dir)
  const auth=cookie(await newServer.request('w/team-one/login','',admin))
  const state=await (await newServer.request('w/team-one/state',auth)).json()
  assert.equal(state.goals[0].title,'Private')
  assert.equal(state.workspace,'Updated group')
  assert.equal((await (await newServer.request('registration')).json()).registration,false)
})

test('password complexity, encrypted TOTP, replay rejection and single-use recovery',async t=>{
  const dir=folder(t)
  const first=await start(t,dir)
  for (const weak of ['short','password9!','NODIGITS!!a','NoSymbol1','NOLOWER1!']) {
    assert.equal((await first.request('setup','',{...admin,password:weak})).status,400)
  }
  const initial=cookie(await first.request('setup','',admin))
  const prior=cookie(await first.request('login','',admin))
  const {secret,qr}=await (await first.request('mfa/enroll',initial,{password})).json()
  assert.ok(qr.startsWith('data:image/png;base64,'))
  const otp=new TOTP({secret})
  const previous=otp.generate({timestamp:Date.now()-30000})
  const {codes}=await (await first.request('mfa/activate',initial,{code:previous})).json()
  assert.equal(codes.length,8)
  assert.equal((await first.request('state',prior)).status,401)
  await first.close()
  const storage=new DatabaseSync(join(dir,'pacepine.sqlite'),{readOnly:true})
  const row=storage.prepare('SELECT secret,recovery FROM authenticators').get()!
  assert.notEqual(secret,row.secret)
  assert.ok(!String(row.recovery).includes(codes[0]))
  storage.close()
  const {request}=await start(t,dir)
  const challenge=await request('login','',{...admin,remember:true})
  assert.doesNotMatch(challenge.headers.get('set-cookie')!,/Max-Age/i)
  const pending=cookie(challenge)
  assert.equal((await request('state',pending)).status,401)
  assert.equal((await request('verify',pending,{code:previous})).status,400)
  const code=otp.generate()
  const response=await request('verify',pending,{code})
  assert.match(response.headers.get('set-cookie')!,/Max-Age=2592000/)
  const verified=cookie(response)
  assert.equal((await request('state',verified)).status,200)
  const next=cookie(await request('login','',admin))
  assert.equal((await request('verify',next,{code})).status,400)
  assert.equal((await request('verify',next,{code:codes[0]})).status,200)
  const third=cookie(await request('login','',admin))
  assert.equal((await request('verify',third,{code:codes[0]})).status,400)
  assert.equal((await request('mfa/disable',verified,{password,code:codes[1]})).status,200)
  assert.equal((await request('state',cookie(await request('login','',admin)))).status,200)
})

test('provider discovery, PKCE, signed ID tokens, account linking and MFA after SSO',async t=>{
  const {origin,request,system}=await start(t,folder(t))
  const operator=await system()
  const owner=cookie(await request('setup','',admin))
  const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048})
  const original=globalThis.fetch
  let nonce='',challenge='',issuer='',clientId=''
  const encode=(o:object)=>Buffer.from(JSON.stringify(o)).toString('base64url')
  t.mock.method(globalThis,'fetch',async (url:URL|string,init?:RequestInit)=>{
    const target=String(url)
    if(target.startsWith(origin+'/')) return original(url,init)
    if(target.endsWith('/.well-known/openid-configuration')){
      issuer=target.split('/.well-known/')[0]
      return Response.json({issuer,authorization_endpoint:issuer+'/authorize',token_endpoint:issuer+'/token',
        jwks_uri:issuer+'/keys',id_token_signing_alg_values_supported:['RS256']})
    }
    if(target===issuer+'/keys') return Response.json({keys:[{...publicKey.export({format:'jwk'}),kid:'demo',alg:'RS256'}]})
    if(target===issuer+'/token'){
      const form=new URLSearchParams(String(init!.body))
      assert.equal(createHash('sha256').update(form.get('code_verifier')!).digest('base64url'),challenge)
      const iat=Math.floor(Date.now()/1000)
      const data=encode({alg:'RS256',kid:'demo'})+'.'+encode({iss:issuer,sub:'unique-subject',nonce,aud:clientId,iat,exp:iat+300})
      const sig=sign('RSA-SHA256',Buffer.from(data),privateKey).toString('base64url')
      return Response.json({access_token:'test',token_type:'Bearer',id_token:data+'.'+sig})
    }
    throw Error('Unexpected outbound request')
  })
  for(const provider of Object.keys(providers)) {
    clientId=provider+'-client'
    const cfg={enabled:true,clientId,secret:'mock-client-value',method:provider==='openai'?'basic':'post'}
    const path='system/providers/'+provider
    assert.equal((await request(path,owner,cfg,'PATCH')).status,401)
    assert.equal((await request(path,operator,cfg,'PATCH')).status,200)
    assert.ok(!(await (await request('system/overview',operator)).text()).includes(cfg.secret))
    const flow=async(link:boolean)=>{
      const start=await request('sso/start',link?owner:'',{provider,link,password})
      assert.equal(start.status,200)
      const params=new URL((await start.json()).url).searchParams
      assert.equal(params.get('scope'),provider==='openai'?'openid profile email':'openid')
      assert.equal(params.get('redirect_uri'),origin+'/api/oidc/'+provider+'/callback')
      nonce=params.get('nonce')!;challenge=params.get('code_challenge')!
      const callback='oidc/'+provider+'/callback?code=demo&state='+params.get('state')
      assert.equal((await request(callback)).status,400)
      const r=await request(callback,cookie(start))
      assert.equal((await request(callback,cookie(start))).status,400)
      return r
    }
    assert.equal((await flow(false)).headers.get('location'),'/?sso=unlinked')
    assert.equal((await flow(true)).headers.get('location'),'/?sso=linked')
    if (provider==='claude') {
      const otp=await (await request('mfa/enroll',owner,{password})).json()
      assert.equal((await request('mfa/activate',owner,{code:new TOTP({secret:otp.secret}).generate()})).status,200)
    }
    const signed=await flow(false)
    assert.equal(signed.headers.get('location'),'/?sso=signed-in')
    const auth=signed.headers.getSetCookie().find(x=>x.startsWith('pacepine='))!.split(';')[0]
    const session=await (await request('session',auth)).json()
    if(provider==='claude') assert.ok(!session.user && session.pending)
    else assert.equal(session.user.username,'owner')
  }
})

test('system admin rename requires proof and signs out other sessions',async t=>{
  const {request,system}=await start(t,folder(t))
  const sid=await system()
  const previous={username:'sysadmin',password}
  const other=cookie(await request('system/login','',previous))
  const next={username:'Operator',password}
  assert.equal((await request('system/username',sid,{...next,password:'incorrect'})).status,403)
  assert.equal((await request('system/username',sid,next)).status,200)
  assert.equal((await request('system/overview',sid)).status,200)
  assert.equal((await request('system/overview',other)).status,401)
  assert.equal((await request('system/login','',previous)).status,401)
  assert.equal((await request('system/login','',next)).status,200)
})

test('system operators manage accounts only in the selected workspace',async t=>{
  const {request,system}=await start(t,folder(t))
  const operator=await system()
  const owner=cookie(await request('register','',{slug:'team-one',name:'One',...admin}))
  await request('register','',{slug:'team-two',name:'Two',...admin})
  const path='system/workspaces/team-one/accounts'
  assert.equal((await request(path,owner)).status,401)
  const [account]=await (await request(path,operator)).json()
  assert.equal(account.username,'owner')
  assert.equal(account.hash,undefined)
  const target=path+'/'+account.id
  assert.equal((await request(target,operator,{disabled:true},'PATCH')).status,409)
  assert.equal((await request(target,operator,{role:'member'},'PATCH')).status,409)
  assert.equal((await request(target.replace('team-one','team-two')+'/reset',operator,{})).status,404)
  const reset=await (await request(target+'/reset',operator,{})).json()
  assert.ok(reset.temporaryPassword)
  assert.equal((await request('w/team-one/state',owner)).status,401)
  assert.equal((await request('w/team-one/login','',admin)).status,401)
  assert.equal((await request('w/team-one/login','',{username:'owner',password:reset.temporaryPassword,nextPassword:'NewPass2!'})).status,200)
  assert.equal((await request('w/team-two/login','',admin)).status,200)
  assert.equal((await request(path,operator,{username:'tester',role:'member'})).status,201)
  const users=await (await request(path,operator)).json()
  const member=path+'/'+users.find((u:{username:string})=>u.username==='tester').id
  for(const patch of [{disabled:true},{disabled:false},{role:'admin'}])
    assert.equal((await request(member,operator,patch,'PATCH')).status,200)
})

test('remembered workspace and system sessions survive restarts until logout or expiry',async t=>{
  const dir=folder(t)
  const first=await start(t,dir)
  await first.request('setup','',admin)
  await first.system()
  const regular=await first.request('login','',admin)
  assert.doesNotMatch(regular.headers.get('set-cookie')!,/Max-Age/i)
  const login=await first.request('login','',{...admin,remember:true})
  const sid=cookie(login)
  assert.match(login.headers.get('set-cookie')!,/HttpOnly; Path=\/; SameSite=Strict; Max-Age=2592000/)
  const system=cookie(await first.request('system/login','',{username:'sysadmin',password,remember:true}))
  await first.close()
  const db=new DatabaseSync(join(dir,'pacepine.sqlite'),{readOnly:true})
  const saved=db.prepare('SELECT digest FROM remembered').get()!
  assert.equal(saved.digest,createHash('sha256').update(sid.split('=')[1]).digest('hex'))
  db.close()
  const second=await start(t,dir)
  assert.equal((await second.request('state',cookie(regular))).status,401)
  assert.equal((await second.request('state',sid)).status,200)
  assert.equal((await second.request('system/overview',system)).status,200)
  assert.equal((await second.request('logout',sid,{})).status,200)
  await second.close()
  const third=await start(t,dir)
  assert.equal((await third.request('state',sid)).status,401)
  const future=Date.now()+31*86400000
  t.mock.method(Date,'now',()=>future)
  assert.equal((await third.request('system/overview',system)).status,401)
})
