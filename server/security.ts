import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { type Database, schema, insertUnique } from './database.ts'
import { Secret, TOTP } from 'otpauth'
import QRCode from 'qrcode'
import { AppError } from './store.ts'
import type { Provider } from '../shared.ts'

export class Vault {
  private key: Buffer
  constructor(path?: string) {
    if (path && !existsSync(path)) writeFileSync(path, randomBytes(32), {mode:0o600,flag:'wx'})
    this.key = path ? readFileSync(path) : randomBytes(32)
    if (this.key.length !== 32) throw new Error('Invalid Pacepine security key.')
  }
  seal(value: string) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.key, iv)
    const body = Buffer.concat([cipher.update(value,'utf8'),cipher.final()])
    return Buffer.concat([iv,cipher.getAuthTag(),body]).toString('base64')
  }
  open(value: string) {
    const bytes = Buffer.from(value,'base64')
    const cipher = createDecipheriv('aes-256-gcm', this.key, bytes.subarray(0,12))
    cipher.setAuthTag(bytes.subarray(12,28))
    return Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString('utf8')
  }
}

export type Identity = {provider:Provider; clientId:string; issuer:string; subject:string}
const digest = (id:string, code:string) => createHash('sha256').update(id + ':' + code.replaceAll('-','').toUpperCase()).digest('hex')
const wrongCode = () => new AppError('Invalid or already used code. Try the next code or a recovery code.',400)
function counter(secret:string, code:string, previous = -1) {
  const otp = new TOTP({secret: Secret.fromBase32(secret), period:30, digits:6})
  const timestamp = Date.now()
  const diff = otp.validate({token:code,window:1,timestamp})
  if (diff === null || otp.counter({timestamp}) + diff <= previous) throw wrongCode()
  return otp.counter({timestamp}) + diff
}

export class Factors {
  private db: Database
  private vault: Vault
  private enrolling = new Map<string,{secret:string;expires:number}>()
  constructor(db: Database, vault:Vault) {
    this.db=db
    this.vault=vault
    schema(db, 'security', `CREATE TABLE IF NOT EXISTS authenticators(userId TEXT PRIMARY KEY, secret TEXT NOT NULL,
      counter INTEGER NOT NULL, recovery TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS identities(userId TEXT NOT NULL, provider TEXT NOT NULL,
        clientId TEXT NOT NULL, issuer TEXT NOT NULL, subject TEXT NOT NULL,
        PRIMARY KEY(userId,provider), UNIQUE(provider,clientId,issuer,subject));`)
  }
  enabled(id:string) {
    return !!this.db.prepare('SELECT 1 FROM authenticators WHERE userId=?').get(id)
  }
  info(id:string) {
    const row = this.db.prepare('SELECT recovery FROM authenticators WHERE userId=?').get(id)
    return {mfa:!!row,remaining:row ? JSON.parse(String(row.recovery)).length : 0,
      linked:this.db.prepare('SELECT provider FROM identities WHERE userId=?').all().map(r=>r.provider as Provider)}
  }
  async begin(sid:string, label:string) {
    for (const [key,entry] of this.enrolling) if (entry.expires < Date.now()) this.enrolling.delete(key)
    const otp = new TOTP({issuer:'Pacepine',label,secret:new Secret({size:20}),digits:6,period:30})
    const secret=otp.secret.base32
    this.enrolling.set(sid,{secret,expires:Date.now()+600000})
    return { secret, qr:await QRCode.toDataURL(otp.toString(), {margin:2,width:230}) }
  }
  finish(sid:string, id:string, code:string) {
    const request=this.enrolling.get(sid)
    if (!request || request.expires <= Date.now() || this.enabled(id)) throw new AppError('Start authenticator setup again.')
    const current=counter(request.secret,code)
    const codes=Array.from({length:8},()=>randomBytes(12).toString('hex').toUpperCase().match(/.{6}/g)!.join('-'))
    this.db.prepare('INSERT INTO authenticators VALUES(?,?,?,?)')
      .run(id,this.vault.seal(request.secret),current,JSON.stringify(codes.map(c=>digest(id,c))))
    this.enrolling.delete(sid)
    return codes
  }
  check(id:string, code:string) {
    const auth=this.db.prepare('SELECT * FROM authenticators WHERE userId=?').get(id)
    if (!auth) throw wrongCode()
    if (/^\d{6}$/.test(code)) {
      const next=counter(this.vault.open(String(auth.secret)),code,Number(auth.counter))
      if (!this.db.prepare('UPDATE authenticators SET counter=? WHERE userId=? AND counter<?').run(next,id,next).changes) throw wrongCode()
    } else {
      const old=String(auth.recovery)
      const codes:string[]=JSON.parse(old)
      const pos=codes.indexOf(digest(id,code))
      if (pos===-1) throw wrongCode()
      codes.splice(pos,1)
      if (!this.db.prepare('UPDATE authenticators SET recovery=? WHERE userId=? AND recovery=?').run(JSON.stringify(codes),id,old).changes) throw wrongCode()
    }
  }
  disable(id:string) {
    this.db.prepare('DELETE FROM authenticators WHERE userId=?').run(id)
  }
  resolve(identity:Identity) {
    const {provider,clientId,issuer,subject}=identity
    return this.db.prepare('SELECT userId FROM identities WHERE provider=? AND clientId=? AND issuer=? AND subject=?')
      .get(provider,clientId,issuer,subject)?.userId as string | undefined
  }
  link(id:string,identity:Identity) {
    const {provider,clientId,issuer,subject}=identity
    if (!insertUnique(this.db,'INSERT INTO identities VALUES(?,?,?,?,?)',id,provider,clientId,issuer,subject))
      throw new AppError('That identity or provider is already connected.',409)
  }
  unlink(id:string,provider:Provider) {
    this.db.prepare('DELETE FROM identities WHERE userId=? AND provider=?').run(id,provider)
  }
}
