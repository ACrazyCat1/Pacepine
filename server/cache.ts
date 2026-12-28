import { createClient } from 'redis'
import { randomUUID, createHmac } from 'node:crypto'
import type { Goal } from '../shared.ts'

let client:ReturnType<typeof createClient> | undefined
export function startCache(url=process.env.PACEPINE_REDIS_URL) {
  if(!url) return
  try {
    client=createClient({url,disableOfflineQueue:true,commandsQueueMaxLength:256,
      socket:{connectTimeout:1500,reconnectStrategy:n=>Math.min(5000,250*(n+1))}})
    client.on('error',()=>{})
    void client.connect().catch(()=>{})
  } catch { throw new Error('Invalid PACEPINE_REDIS_URL') }
}
export function cacheStatus(){ return !client?'off':client.isReady?'connected':'unavailable' }
export function stopCache(){ if(client?.isOpen) client.destroy(); client=undefined }

// Each Store has a private generation. A restart or mutation retires every
// previous key, even if Redis was offline during the write.
export class GoalCache {
  private generation=randomUUID()
  private secret=randomUUID()
  invalidate(){ this.generation=randomUUID() }
  async read(load:()=>Goal[]):Promise<Goal[]> {
    if(!client?.isReady) return load()
    const generation=this.generation
    const key='pacepine:goals:'+generation
    const redis=client.withCommandOptions({timeout:150})
    const sign=(value:string)=>createHmac('sha256',this.secret).update(key).update(value).digest('hex')
    try{
      const raw=await redis.get(key)
      if(generation!==this.generation) return load()
      if(raw && raw.slice(0,64)===sign(raw.slice(64))) return JSON.parse(raw.slice(64))
    }catch{ return load() }
    const goals=load()
    const value=JSON.stringify(goals)
    void redis.set(key,sign(value)+value,{EX:60}).catch(()=>{})
    return goals
  }
}
