import { cacheStatus } from './cache.ts'
import { engine, type Database, openDatabase, schema, insertUnique, External } from './database.ts'
import { dirname, join } from 'node:path'
import { existsSync, mkdirSync } from 'node:fs'
import { z } from 'zod'
import { Accounts } from './accounts.ts'
import { AppError, Store } from './store.ts'
import { Vault } from './security.ts'
import { SignInProviders } from './providers.ts'
import type { Group } from '../shared.ts'

const name = z.string().trim().min(2).max(60)
const registration = z.strictObject({
  name, slug:z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$/,
    'Choose 3–32 lowercase letters, numbers or hyphens. Start and end with a letter or number.'),
  username:z.string(),password:z.string()
})
const reserved=new Set(['main','system','admin','api','login','signup','mcp','health'])
type GroupRow = Omit<Group,'disabled'> & {disabled:number}
type Space = { store:Store; accounts:Accounts }
export const groupPath = (slug:string) => slug==='system' ? '/admin' : slug==='main' ? '/' : '/w/'+slug
export const cookieName = (slug:string) => slug==='main' ? 'pacepine' : 'pacepine_'+slug

export class Platform {
  db:Database
  system:Accounts
  providers:SignInProviders
  private dir:string | undefined
  private spaces=new Map<string,Space>()
  private vault:Vault
  private pending=new Set<string>()
  private signups:number[]=[]
  constructor(main:Store, setupKey:string) {
    const location=main.db.location()
    this.dir=location ? dirname(location) : undefined
    if (this.dir) mkdirSync(join(this.dir,'workspaces'),{recursive:true})
    this.vault=new Vault(this.dir ? join(this.dir,'security.key') : undefined)
    this.db=openDatabase(this.dir ? join(this.dir,'system.sqlite') : ':memory:','system')
    schema(this.db, 'platform', `PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS workspaces(slug TEXT PRIMARY KEY,name TEXT NOT NULL,created TEXT NOT NULL,disabled INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS config(id INTEGER PRIMARY KEY, registration INTEGER NOT NULL);
      INSERT OR IGNORE INTO config VALUES(1,1);`)
    if(this.db instanceof External) insertUnique(this.db,'INSERT INTO config VALUES(1,1)')
    insertUnique(this.db,"INSERT INTO workspaces(slug,name,created) VALUES('main','Main workspace',?)",new Date().toISOString())
    this.system=new Accounts(this.db,'',this.vault)
    this.providers=new SignInProviders(this.db,this.vault)
    this.spaces.set('main',{store:main,accounts:new Accounts(main.db,setupKey,this.vault)})
  }
  registration() { return !!this.db.prepare('SELECT registration FROM config WHERE id=1').get()!.registration }
  setRegistration(data:unknown) {
    const value=z.strictObject({registration:z.boolean()}).parse(data)
    this.db.prepare('UPDATE config SET registration=? WHERE id=1').run(Number(value.registration))
  }
  private file(slug:string) { return this.dir ? join(this.dir,'workspaces',slug+'.sqlite') : ':memory:' }
  group(slug:string):Group {
    const row=this.db.prepare('SELECT * FROM workspaces WHERE slug=?').get(slug) as GroupRow|undefined
    if (!row) throw new AppError('Workspace not found. Check the workspace ID.',404)
    return {...row,disabled:!!row.disabled}
  }
  space(slug:string, includeDisabled=false):Space {
    const group=this.group(slug)
    if (!includeDisabled && group.disabled) throw new AppError('Workspace disabled. Contact the system administrator.',423)
    const current=this.spaces.get(slug)
    if (current) return current
    const file=this.file(slug)
    if (!(this.db instanceof External) && !existsSync(file)) throw new AppError('Workspace storage is unavailable.',503)
    const store=new Store(file,false,slug)
    const next={store,accounts:new Accounts(store.db,'',this.vault)}
    this.spaces.set(slug,next)
    return next
  }
  async register(data:unknown) {
    if (!this.registration()) throw new AppError('Workspace registration is closed.',403)
    this.signups=this.signups.filter(t=>t>Date.now()-60000)
    if (this.signups.length>=15) throw new AppError('Too many registrations. Try again in a minute.',429)
    this.signups.push(Date.now())
    const {slug,name,username,password}=registration.parse(data)
    const path=this.file(slug)
    if (reserved.has(slug) || this.pending.has(slug) || this.db.prepare('SELECT 1 FROM workspaces WHERE slug=?').get(slug)
      || (!(this.db instanceof External) && this.dir && existsSync(path))) throw new AppError('This workspace ID is in use.',409)
    this.pending.add(slug)
    let store:Store|undefined
    try {
      // Validate and hash first, so invalid registrations never create workspace files.
      const owner=await Accounts.prepareOwner({username,password})
      if (!this.registration()) throw new AppError('Workspace registration is closed.',403)
      store=new Store(path,false,slug)
      const accounts=new Accounts(store.db,'',this.vault)
      const sid=accounts.createOwner(owner)
      this.db.prepare('INSERT INTO workspaces(slug,name,created) VALUES(?,?,?)').run(slug,name,new Date().toISOString())
      this.spaces.set(slug,{store,accounts})
      return {sid,slug}
    } catch (error) {
      store?.db.close()
      throw error
    } finally { this.pending.delete(slug) }
  }
  summary() {
    const groups=this.db.prepare('SELECT slug FROM workspaces ORDER BY created DESC').all().map(({slug})=>{
      const group=this.group(String(slug))
      const {store}=this.space(group.slug,true)
      const count=(table:string)=>store.db.prepare('SELECT count(*) AS n FROM '+table).get()!.n
      return {...group,members:count('accounts'),goals:count('goals')}
    })
    return {groups, engine, redis:cacheStatus(), registration:this.registration(),providers:this.providers.list()}
  }
  edit(slug:string,data:unknown) {
    const group=this.group(slug)
    const changes=z.strictObject({name:name.optional(),disabled:z.boolean().optional()}).parse(data)
    const disabled=changes.disabled ?? group.disabled
    this.db.prepare('UPDATE workspaces SET name=?,disabled=? WHERE slug=?').run(changes.name??group.name,Number(disabled),slug)
    if (disabled) this.spaces.get(slug)?.accounts.revokeSessions()
  }
  close() {
    for (const [slug,{store}] of this.spaces) if (slug!=='main') store.db.close()
    this.db.close()
  }
}
