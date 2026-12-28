import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { Accounts } from './accounts.ts'

const slug = process.argv[3] || 'main'
if (!/^[a-z0-9-]{3,32}$/.test(slug)) throw new Error('Invalid workspace ID.')
const path = (process.env.DATA_DIR || 'data') + (slug === 'main' ? '/pacepine.sqlite' : '/workspaces/' + slug + '.sqlite')
if (!existsSync(path)) throw new Error('Workspace not found.')
const db = new DatabaseSync(path)
try {
  const result = await new Accounts(db).recoverAdmin(process.argv[2] ?? '')
  console.log('Temporary password for', result.username, '(valid for 24 hours)')
  console.log(result.temporaryPassword)
} catch (error) {
  console.error((error as Error).message)
  process.exitCode = 1
} finally { db.close() }
