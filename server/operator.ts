import { openDatabase, connect, disconnect } from './database.ts'
import { Accounts } from './accounts.ts'

await connect()
const db = openDatabase((process.env.DATA_DIR || 'data') + '/system.sqlite','system')
try {
  const accounts = new Accounts(db)
  const username = process.argv[3] || 'sysadmin'
  const action=process.argv[2]
  if (!['init','reset'].includes(action)) throw new Error('Choose init or reset, followed by the system username.')
  const temp=action==='init'?await accounts.provision(username):await accounts.recoverAdmin(username)
  console.log('Pacepine system administration · /admin')
  console.log('Username',username)
  console.log('Temporary password (expires in 24 hours)',temp.temporaryPassword)
} catch (error) {
  console.error((error as Error).message)
  process.exitCode=1
} finally {db.close(); await disconnect()}
