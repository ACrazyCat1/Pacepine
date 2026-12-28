import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { type Database, schema, insertUnique } from './database.ts'
import { z } from 'zod'
import { Factors, Vault, type Identity } from './security.ts'
import { passwordHint, type Provider, type Account, type Role, type User } from '../shared.ts'
import { AppError } from './store.ts'

const username = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9._-]{2,31}$/,
  'Use 3–32 letters, numbers, dots, underscores or hyphens. Start with a letter or number.')
const password = z.string().min(8,passwordHint).max(256)
  .refine(v => /[A-Z]/.test(v) && /[a-z]/.test(v) && /[0-9]/.test(v) && /[^A-Za-z0-9\s]/.test(v),passwordHint)
const proof = z.object({password:z.string().max(256),code:z.string().trim().max(64).optional()})
const submittedCode = z.object({code:z.string().trim().min(1).max(64)})
const role = z.enum(['member','admin'])
const create = z.strictObject({ username, role })
const login = z.strictObject({ username: z.string().trim().toLowerCase().max(64),
  password: z.string().max(256), nextPassword: password.optional(), remember:z.boolean().optional() })
const credentials = z.strictObject({ username, password, setupKey: z.string().max(1024).optional() })
const changePassword = z.strictObject({ password: z.string().max(256), nextPassword: password })
const update = z.union([z.strictObject({ role }), z.strictObject({ disabled: z.boolean() })])
type Row = User & { hash: string; disabled: number; temporaryUntil: number | null; revision: number }
export const rememberSeconds=30*24*60*60
const digest=(sid:string)=>createHash('sha256').update(sid).digest('hex')
type Ticket = { remember:boolean; id: string; revision: number; expires: number; pending:boolean }

export function equal(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

async function derive(value: string, salt = randomBytes(16).toString('hex')) {
  const key = await new Promise<Buffer>((resolve, reject) => {
    scrypt(value, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (err, result) => err ? reject(err) : resolve(result))
  })
  return salt + ':' + key.toString('hex')
}

function publicUser({id, username, role}: Row): User { return {id, username, role} }
function requireAdmin(user: User) {
  if (user.role !== 'admin') throw new AppError('Workspace admin access required.', 403)
}
const invalid = () => new AppError('Incorrect username or password, or temporary password expired.', 401)
const conflict = () => new AppError('Account changed. Please try again.', 409)
const temporary = () => ({ temporaryPassword: randomBytes(18).toString('base64url'), temporaryUntil: Date.now() + 86400000 })

type Manager = string | {system:Accounts; sid:string}

export class Accounts {
  private db: Database
  private sessions = new Map<string, Ticket>()
  private attempts = new Map<string, number[]>()
  private setupKey: string

  private factors: Factors
  constructor(db: Database, setupKey = '', vault = new Vault()) {
    this.factors = new Factors(db,vault)
    this.db = db
    this.setupKey = setupKey
    schema(db, 'accounts', `CREATE TABLE IF NOT EXISTS accounts(
      id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      role TEXT NOT NULL CHECK(role IN ('member','admin')), hash TEXT NOT NULL,
      disabled INTEGER NOT NULL DEFAULT 0, temporaryUntil INTEGER, revision INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS remembered(
      digest TEXT PRIMARY KEY, id TEXT NOT NULL, revision INTEGER NOT NULL, expires INTEGER NOT NULL)`)
  }
  private byId(id: string) {
    return this.db.prepare('SELECT * FROM accounts WHERE id=?').get(id) as Row | undefined
  }
  private byName(name: string) {
    return this.db.prepare('SELECT * FROM accounts WHERE username=?').get(name.toLowerCase()) as Row | undefined
  }
  empty() { return !this.db.prepare('SELECT 1 FROM accounts LIMIT 1').get() }
  status(sid: string) {
    const setup = this.empty()
    return { user: this.current(sid), setup, needsKey: setup && !!this.setupKey }
  }
  current(sid: string): User | null {
    const ticket = this.findTicket(sid)
    if (!ticket || ticket.pending) return null
    const row = this.byId(ticket.id)
    if (!row || row.disabled || row.temporaryUntil || row.revision !== ticket.revision || ticket.expires <= Date.now()) {
      this.logout(sid)
      return null
    }
    return publicUser(row)
  }
  authorize(sid: string, admin = false) {
    const user = this.current(sid)
    if (!user) throw new AppError('Sign in to Pacepine.', 401)
    if (admin) requireAdmin(user)
    return user
  }
  private findTicket(sid:string):Ticket|undefined {
    if (!sid) return
    const local=this.sessions.get(sid)
    if (local) return local
    const saved=this.db.prepare('SELECT id,revision,expires FROM remembered WHERE digest=?').get(digest(sid))
    if (saved) return {id:String(saved.id),revision:Number(saved.revision),expires:Number(saved.expires),pending:false,remember:true}
  }
  remembered(sid:string) {
    const ticket=this.findTicket(sid)
    return !!ticket?.remember && !ticket.pending
  }
  logout(sid: string) {
    if (sid && !this.sessions.delete(sid)) this.db.prepare('DELETE FROM remembered WHERE digest=?').run(digest(sid))
  }
  private keepCurrent(sid:string,revision:number) {
    const local=this.sessions.get(sid)
    if (local) local.revision=revision
    else this.db.prepare('UPDATE remembered SET revision=? WHERE digest=?').run(revision,digest(sid))
  }
  private ticket(row: Row, verified = false, remember=false) {
    const pending = !verified && this.factors.enabled(row.id)
    const sid = randomBytes(32).toString('hex')
    for (const [key, t] of this.sessions) if (t.expires <= Date.now()) this.sessions.delete(key)
    if (remember && !pending) {
      const now=Date.now()
      this.db.prepare('DELETE FROM remembered WHERE expires<=? OR (id=? AND revision<>?)').run(now,row.id,row.revision)
      this.db.prepare('INSERT INTO remembered(digest,id,revision,expires) VALUES(?,?,?,?)')
        .run(digest(sid),row.id,row.revision,now+rememberSeconds*1000)
    } else {
      this.sessions.set(sid, {id:row.id, revision:row.revision, pending, remember, expires: Date.now() + (pending ? 300000 : 604800000)})
    }
    return sid
  }

  // Count in-flight attempts too, before starting an expensive password check.
  private limit(key: string, max: number) {
    const now = Date.now()
    for (const [k, times] of this.attempts) if (times.at(-1)! < now - 60000) this.attempts.delete(k)
    const recent = (this.attempts.get(key) || []).filter(t => t >= now - 60000)
    if (recent.length >= max) throw new AppError('Too many attempts. Please wait a minute.', 429)
    this.attempts.set(key, [...recent, now])
  }
  pending(sid:string) {
    const t=this.sessions.get(sid)
    return !!t?.pending && t.expires>Date.now()
  }
  verify(sid:string,data:unknown) {
    const t=this.sessions.get(sid)
    if (!t || !this.pending(sid)) throw invalid()
    const row=this.byId(t.id)
    if (!row || row.revision!==t.revision || row.disabled || row.temporaryUntil) throw invalid()
    this.limit('verify:'+row.id,10)
    this.factors.check(row.id,submittedCode.parse(data).code)
    this.sessions.delete(sid)
    return this.ticket(row,true,t.remember)
  }
  security(sid:string) { return this.factors.info(this.authorize(sid).id) }
  private refresh(sid:string) {
    const {id}=this.authorize(sid)
    this.db.prepare('UPDATE accounts SET revision=revision+1 WHERE id=?').run(id)
    this.keepCurrent(sid,this.byId(id)!.revision)
  }
  async confirm(sid:string,data:unknown) {
    const row=this.byId(this.authorize(sid).id)!
    const input=proof.parse(data)
    this.limit('proof:'+row.id,10)
    const actual=await derive(input.password,row.hash.split(':')[0])
    this.authorize(sid)
    if (!equal(actual,row.hash)) throw new AppError('Incorrect current password.',403)
    if (this.factors.enabled(row.id)) this.factors.check(row.id,input.code || '')
    return row.id
  }
  async enroll(sid:string,data:unknown,workspace:string) {
    const id=await this.confirm(sid,data)
    const user=this.authorize(sid)
    if (this.factors.enabled(id)) throw new AppError('Authenticator is already enabled.')
    return this.factors.begin(sid,workspace+' / '+user.username)
  }
  activate(sid:string,data:unknown) {
    const {id}=this.authorize(sid)
    this.limit('activate:'+id,10)
    const codes=this.factors.finish(sid,id,submittedCode.parse(data).code)
    this.refresh(sid)
    return {codes}
  }
  async disableMfa(sid:string,data:unknown) {
    const id=await this.confirm(sid,data)
    this.authorize(sid)
    this.factors.disable(id)
    this.refresh(sid)
  }
  link(sid:string,identity:Identity) {
    this.factors.link(this.authorize(sid).id,identity)
    this.refresh(sid)
  }
  async unlink(sid:string,data:unknown,provider:Provider) {
    const id=await this.confirm(sid,data)
    this.authorize(sid)
    this.factors.unlink(id,provider)
    this.refresh(sid)
  }
  federatedLogin(identity:Identity,remember=false) {
    const id=this.factors.resolve(identity)
    const row=id && this.byId(id)
    if (!row || row.disabled || row.temporaryUntil) throw new AppError('Sign in with your password first and connect this provider in My account.',403)
    return this.ticket(row,false,remember)
  }
  async provision(name:string) {
    if (!this.empty()) throw new AppError('System administrator already exists.')
    const temp=temporary()
    const hash=await derive(temp.temporaryPassword)
    const added=this.db.prepare(`INSERT INTO accounts(id,username,role,hash,temporaryUntil)
      SELECT ?,?,'admin',?,? WHERE NOT EXISTS(SELECT 1 FROM accounts)`)
      .run(randomUUID(),username.parse(name),hash,temp.temporaryUntil)
    if (!added.changes) throw conflict()
    return temp
  }
  revokeSessions() { this.sessions.clear(); this.db.exec('DELETE FROM remembered') }
  async setup(data: unknown) {
    if (!this.empty()) throw new AppError('Setup is complete. Sign in instead.', 409)
    this.limit('setup', 10)
    const input = credentials.parse(data)
    if (this.setupKey && !equal(input.setupKey ?? '', this.setupKey)) throw new AppError('Incorrect workspace setup key.', 403)
    return this.createOwner(await Accounts.prepareOwner({username:input.username,password:input.password}))
  }
  static async prepareOwner(data:unknown) {
    const input=credentials.parse(data)
    return {username:input.username,hash:await derive(input.password)}
  }
  createOwner(input:{username:string;hash:string}) {
    const {hash}=input
    const id = randomUUID()
    // Two browsers may finish password hashing at the same time. Only the first insert can succeed.
    const added = this.db.prepare(`INSERT INTO accounts(id,username,role,hash)
      SELECT ?,?,'admin',? WHERE NOT EXISTS(SELECT 1 FROM accounts)`).run(id,input.username,hash)
    if (!added.changes) throw conflict()
    return this.ticket(this.byId(id)!)
  }
  async login(data: unknown, address: string) {
    const input = login.parse(data)
    this.limit('ip:' + address, 40)
    this.limit('login:' + input.username, 10)
    const row = this.byName(input.username)
    const actual = await derive(input.password, row?.hash.split(':')[0])
    if (!row || row.disabled || !equal(actual,row.hash) || (row.temporaryUntil && row.temporaryUntil <= Date.now()) ||
        this.byId(row.id)?.revision !== row.revision) throw invalid()
    this.attempts.delete('login:' + input.username)
    if (row.temporaryUntil) {
      if (!input.nextPassword) return null
      if (input.password === input.nextPassword) throw new AppError('Choose a new password.')
      return this.replacePassword(row, input.nextPassword, undefined, input.remember)
    }
    return this.ticket(row,false,input.remember)
  }
  async changeUsername(sid:string,data:unknown) {
    const user=this.authorize(sid,true)
    const input=proof.extend({username}).parse(data)
    if(input.username===user.username) throw new AppError('Choose a different username.')
    await this.confirm(sid,input)
    this.authorize(sid,true)
    if(this.byName(input.username)) throw new AppError('That username is already taken.',409)
    const row=this.byId(user.id)!
    const updated=this.db.prepare('UPDATE accounts SET username=?, revision=revision+1 WHERE id=? AND revision=?')
      .run(input.username,user.id,row.revision)
    if(!updated.changes) throw conflict()
    this.keepCurrent(sid,row.revision+1)
    return input.username
  }
  async changePassword(sid: string, data: unknown) {
    const row = this.byId(this.authorize(sid).id)!
    this.limit('change:' + row.id, 10)
    const input = changePassword.parse(data)
    if (!equal(await derive(input.password, row.hash.split(':')[0]), row.hash))
      throw new AppError('Current password is incorrect.', 403)
    if (input.password === input.nextPassword) throw new AppError('Choose a different password.')
    return this.replacePassword(row, input.nextPassword, sid, this.remembered(sid))
  }
  private async replacePassword(row: Row, next: string, sid?: string, remember=false) {
    const hash = await derive(next)
    if (sid) this.authorize(sid)
    const written = this.db.prepare(`UPDATE accounts SET hash=?, temporaryUntil=NULL, revision=revision+1
      WHERE id=? AND revision=? AND disabled=0 AND (temporaryUntil IS NULL OR temporaryUntil>?)`)
      .run(hash, row.id, row.revision, Date.now())
    if (!written.changes) throw conflict()
    return this.ticket(this.byId(row.id)!, !!sid, remember)
  }
  private manager(actor:Manager) {
    if(typeof actor==='string') return this.authorize(actor,true)
    actor.system.authorize(actor.sid,true)
    return null
  }
  list(sid: Manager): Account[] {
    this.manager(sid)
    return this.db.prepare('SELECT * FROM accounts ORDER BY username').all().map(value => {
      const row = value as Row
      return { ...publicUser(row), disabled: !!row.disabled, temporaryUntil: row.temporaryUntil }
    })
  }
  async add(sid: Manager, data: unknown) {
    this.manager(sid)
    const input = create.parse(data)
    const temp = temporary()
    const hash = await derive(temp.temporaryPassword)
    this.manager(sid)
    const added = insertUnique(this.db, 'INSERT INTO accounts(id,username,role,hash,temporaryUntil) VALUES(?,?,?,?,?)',randomUUID(),input.username,input.role,hash,temp.temporaryUntil)
    if (!added) throw new AppError('That username is already taken.',409)
    return { ...temp, username: input.username }
  }
  private other(sid: Manager, id: string) {
    const admin = this.manager(sid)
    if (id === admin?.id) throw new AppError('You cannot change your own admin access.',403)
    const row = this.byId(id)
    if (!row) throw new AppError('Account not found.',404)
    return row
  }
  update(sid: Manager, id: string, data: unknown) {
    const row = this.other(sid,id)
    const patch = update.parse(data)
    const nextRole: Role = 'role' in patch ? patch.role : row.role
    const disabled = 'disabled' in patch ? Number(patch.disabled) : row.disabled
    if (row.role==='admin' && !row.disabled && (disabled || nextRole!=='admin') &&
        !this.db.prepare("SELECT 1 FROM accounts WHERE role='admin' AND disabled=0 AND id<>? LIMIT 1").get(id))
      throw new AppError('Promote another active workspace admin first.',409)
    this.db.prepare('UPDATE accounts SET role=?, disabled=?, revision=revision+1 WHERE id=?').run(nextRole, disabled, id)
  }
  async reset(sid: Manager, id: string) {
    const row = this.other(sid,id)
    if(row.disabled) throw new AppError('Enable this account before resetting its password.',409)
    return this.issueTemporary(row, sid)
  }
  async recoverAdmin(name: string) {
    const row = this.byName(name)
    if (row?.role !== 'admin' || row.disabled) throw new AppError('Specify an active admin username.')
    return this.issueTemporary(row)
  }
  private async issueTemporary(row: Row, sid?: Manager) {
    const temp = temporary()
    const hash = await derive(temp.temporaryPassword)
    if (sid) this.other(sid,row.id)
    const changed = this.db.prepare('UPDATE accounts SET hash=?, temporaryUntil=?, revision=revision+1 WHERE id=? AND revision=?')
      .run(hash,temp.temporaryUntil,row.id,row.revision)
    if (!changed.changes) throw conflict()
    return { ...temp, username: row.username }
  }
}
