import { startCache, stopCache } from './cache.ts'
import { connect, disconnect } from './database.ts'
import { mkdirSync } from 'node:fs'
import { Store } from './store.ts'
import { makeServer } from './http.ts'

if (process.env.PACEPINE_BIND && !['127.0.0.1', '::1'].includes(process.env.PACEPINE_BIND) &&
    !(process.env.PACEPINE_PASSWORD && process.env.PACEPINE_ORIGIN)) {
  throw new Error('Set PACEPINE_PASSWORD and PACEPINE_ORIGIN before binding Compose to an external address.')
}

const dir = process.env.DATA_DIR || 'data'
mkdirSync(dir, { recursive: true })
await connect()
startCache()
const store = new Store(dir + '/pacepine.sqlite', process.env.SEED_DEMO !== 'false')
const server = makeServer(store, process.env.PACEPINE_PASSWORD, process.env.PACEPINE_ORIGIN)
const port = Number(process.env.PORT || 4180)
server.listen(port, process.env.HOST || '127.0.0.1', () => console.log('Pacepine listening on port', port))
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  server.close(async () => { stopCache(); store.db.close(); await disconnect(); process.exit(0) })
})
