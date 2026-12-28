// Run only against a dedicated disposable database and Redis instance.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { connect, disconnect, engine, external } from '../server/database.ts'
import { startCache, stopCache, cacheStatus } from '../server/cache.ts'
import { Store } from '../server/store.ts'
import { Platform } from '../server/platform.ts'
import { setTimeout as delay } from 'node:timers/promises'
assert.ok(external && process.env.PACEPINE_REDIS_URL)
const dir=mkdtempSync(join(tmpdir(),'pp-test-'))
process.env.DATA_DIR=dir
try{
  await connect()
  startCache()
  const main=new Store(join(dir,'pacepine.sqlite'),false)
  const platform=new Platform(main,'')
  const slug='check-'+randomUUID().slice(0,8)
  const credentials={username:'owner',password:'Pass42!!'}
  const {sid}=await platform.register({...credentials,slug,name:'Test group'})
  const {store,accounts}=platform.space(slug)
  assert.equal(accounts.authorize(sid).role,'admin')
  const goal=store.write({title:'Test 🌲'})
  for(let i=0;i<40 && cacheStatus()!=='connected';i++) await delay(50)
  assert.equal(cacheStatus(),'connected')
  assert.equal((await store.cachedState()).goals[0].title,goal.title)
  assert.equal((await store.cachedState()).goals[0].id,goal.id)
  assert.equal((await main.cachedState()).goals.length,0)
  const done=store.write({completed:true},goal.id)
  assert.ok((await store.cachedState()).goals[0].completedAt)
  assert.ok(platform.summary().groups.some(g=>g.slug===slug))
  stopCache()
  startCache('redis://127.0.0.1:1')
  assert.equal(cacheStatus(),'unavailable')
  assert.equal((await store.cachedState()).goals[0].version,done.version)
  const reopenedGoal=store.write({completed:false},goal.id)
  stopCache()
  startCache()
  for(let i=0;i<40 && cacheStatus()!=='connected';i++) await delay(50)
  assert.equal(cacheStatus(),'connected')
  assert.equal((await store.cachedState()).goals[0].version,reopenedGoal.version)
  platform.close()
  const reopened=new Platform(main,'')
  const team=reopened.space(slug)
  assert.ok(await team.accounts.login(credentials,'local'))
  team.store.remove(goal.id,reopenedGoal.version)
  assert.equal(team.store.state().goals.length,0)
  reopened.close()
  console.log(engine,'passed')
} finally {
  stopCache()
  await disconnect()
  rmSync(dir,{recursive:true,force:true})
}
