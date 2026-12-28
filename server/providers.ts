import { type Database, schema, upsert } from './database.ts'
import { randomBytes } from 'node:crypto'
import * as oidc from 'openid-client'
import { z } from 'zod'
import { providers, type Provider, type ProviderInfo } from '../shared.ts'
import type { Vault, Identity } from './security.ts'
import { AppError } from './store.ts'

export const providerId = z.enum(['google','microsoft','openai','claude'])
const options=z.strictObject({
  enabled:z.boolean(), clientId:z.string().trim().min(1).max(512), secret:z.string().trim().max(4096).optional(),
  tenant:z.string().trim().regex(/^(common|organizations|consumers|[a-zA-Z0-9.-]{3,128})$/).default('common'),
  method:z.enum(['basic','post','none']).default('post')
})
type Stored = Omit<ProviderInfo,'hasSecret'> & { secret:string }
type Flow = {
  provider:Provider; config:oidc.Configuration; slug:string; remember:boolean; linkSid?:string; revision:string
  state:string; nonce:string; verifier:string; expires:number; redirect:string
}
const issuer=(p:Provider,tenant:string)=>new URL({
  google:'https://accounts.google.com', microsoft:'https://login.microsoftonline.com/'+tenant+'/v2.0',
  openai:'https://auth.openai.com', claude:'https://identity.anthropic.com/users'
}[p])

export class SignInProviders {
  private db:Database
  private vault:Vault
  private pending=new Map<string,Flow>()
  constructor(db:Database,vault:Vault) {
    this.db=db
    this.vault=vault
    schema(db, 'providers', 'CREATE TABLE IF NOT EXISTS providers(provider TEXT PRIMARY KEY, data TEXT NOT NULL)')
  }
  private raw(p:Provider) {
    return String(this.db.prepare('SELECT data FROM providers WHERE provider=?').get(p)?.data || '')
  }
  private get(p:Provider):Stored {
    const raw=this.raw(p)
    return raw ? JSON.parse(raw) : {provider:p,clientId:'',tenant:'common',enabled:false,method:p==='openai'?'basic':'post',secret:''}
  }
  list():ProviderInfo[] {
    return (Object.keys(providers) as Provider[]).map(p=>{
      const {secret,...info}=this.get(p)
      return {...info,hasSecret:!!secret}
    })
  }
  active() { return this.list().filter(x=>x.enabled).map(x=>x.provider) }
  save(p:Provider,data:unknown) {
    const input=options.parse(data)
    if (p!=='openai' && input.method!=='post') throw new AppError('This provider requires a web client secret.')
    const prev=this.get(p)
    const secret=input.method==='none'?'':input.secret?this.vault.seal(input.secret):prev.clientId===input.clientId?prev.secret:''
    if (input.enabled && !secret && input.method!=='none') throw new AppError('Enter the client secret to enable this provider.')
    upsert(this.db,'providers',p,JSON.stringify({...input,provider:p,secret}))
  }
  async begin(provider:Provider,origin:string,slug:string,linkSid?:string,remember=false) {
    for (const [key,flow] of this.pending) if (flow.expires<=Date.now()) this.pending.delete(key)
    if (this.pending.size>=500) throw new AppError('Please try again later.',429)
    const revision=this.raw(provider)
    const data=this.get(provider)
    if (!data.enabled) throw new AppError('Sign-in provider is unavailable.')
    const secret=data.secret && this.vault.open(data.secret)
    const auth=data.method==='none'?oidc.None():data.method==='basic'?oidc.ClientSecretBasic(secret):oidc.ClientSecretPost(secret)
    const redirect=origin+'/api/oidc/'+provider+'/callback'
    const config=await oidc.discovery(issuer(provider,data.tenant),data.clientId,undefined,auth,{timeout:10})
      .catch(()=>{throw new AppError('Could not reach the sign-in provider. Check its settings.',502)})
    oidc.enableNonRepudiationChecks(config)
    const state=oidc.randomState(), nonce=oidc.randomNonce(), verifier=oidc.randomPKCECodeVerifier()
    const url=oidc.buildAuthorizationUrl(config,{
      redirect_uri:redirect, scope:provider==='openai'?'openid profile email':'openid', response_type:'code', state,nonce,
      code_challenge:await oidc.calculatePKCECodeChallenge(verifier),code_challenge_method:'S256'
    })
    const browser=randomBytes(32).toString('hex')
    this.pending.set(browser,{config,provider,slug,linkSid,remember,state,nonce,verifier,redirect,revision,expires:Date.now()+300000})
    return {browser,url:url.href}
  }
  take(browser:string,url:URL) {
    const flow=this.pending.get(browser)
    this.pending.delete(browser)
    if (!flow || flow.expires<=Date.now() || url.origin+url.pathname!==flow.redirect ||
        flow.revision!==this.raw(flow.provider) || url.searchParams.get('state')!==flow.state)
      throw new AppError('Sign-in expired. Return to your workspace and try again.',400)
    return flow
  }
  async finish(flow:Flow,url:URL):Promise<Identity> {
    const tokens=await oidc.authorizationCodeGrant(flow.config,url,{
      expectedState:flow.state,expectedNonce:flow.nonce,pkceCodeVerifier:flow.verifier,idTokenExpected:true
    })
    const claims=tokens.claims()
    if (!claims?.sub || !claims.iss || this.raw(flow.provider)!==flow.revision) throw new AppError('Identity not verified.')
    return {provider:flow.provider,clientId:flow.config.clientMetadata().client_id,issuer:claims.iss,subject:claims.sub}
  }
}
