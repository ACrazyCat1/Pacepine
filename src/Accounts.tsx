import { useCallback, useEffect, useState, type ReactNode, type FormEvent } from 'react'
import { ArrowLeft, Check, ChevronRight, Copy, Eye, EyeOff, KeyRound, LockKeyhole, LogOut, ShieldCheck, UserPlus, UserRound, UsersRound } from 'lucide-react'
import { providers, passwordHint, type Account, type Session, type User, type Security, type Provider } from '../shared.ts'
import { Landscape } from './Landscape.tsx'
import { api, system, type Panel } from './ui.tsx'

function Username({focus=true}:{focus?:boolean}) {
  return <label>Username<span className="withIcon"><UserRound size={17}/>
    <input name="username" autoFocus={focus} required maxLength={32} autoComplete="username" autoCapitalize="none"
      spellCheck={false} placeholder="Username"/></span></label>
}

function Password({ label, name, fresh = false }: { label: string; name: string; fresh?: boolean }) {
  const [show, reveal] = useState(false)
  return <label>{label}<span className="withIcon"><LockKeyhole size={16}/>
    <input name={name} type={show ? 'text' : 'password'} required autoComplete={fresh ? 'new-password' : 'current-password'}
      minLength={fresh ? 8 : 1} maxLength={name === 'setupKey' ? 1024 : 256}
      placeholder={fresh && name !== 'confirm' ? 'At least 8 characters' : label}/>
    <button type="button" className="iconBtn" onClick={() => reveal(!show)}
      aria-label={(show ? 'Hide ' : 'Show ') + label.toLowerCase()}>{show ? <EyeOff size={17}/> : <Eye size={17}/>}</button>
  </span></label>
}

function NewPassword() {
  return <><Password label="New password" name="nextPassword" fresh/><Password label="Confirm password" name="confirm" fresh/><small className="pwHint">{passwordHint}</small></>
}

function fields(form: HTMLFormElement) {
  const values = Object.fromEntries(new FormData(form)) as Record<string,string>
  if (values.confirm !== undefined && values.confirm !== values.nextPassword)
    throw new Error('The passwords don’t match.')
  delete values.confirm
  return values
}

function Code({enrolling=false}:{enrolling?:boolean}) {
  return <label>{enrolling?'Authenticator code':'Authenticator or recovery code'}
    <input name="code" required maxLength={64} autoComplete="one-time-code" placeholder="6-digit code"
      inputMode={enrolling?'numeric':'text'}/></label>
}

function WorkspaceEntry({brand,signup}:{brand:ReactNode;signup:boolean}) {
  const [error,fail]=useState('')
  const [busy,wait]=useState(false)
  const [registration,set]=useState<boolean>()
  const [name,setName]=useState('')
  const [slug,change]=useState<string>()
  const suggested=name.toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(0,32).replace(/^-|-$/g,'')
  useEffect(()=>{api('registration').then(data=>set(data.registration)).catch(()=>fail('Unable to load registration.'))},[])
  return <main className="authPage center"><div className="authCard card">
    <div className="authBanner overall"><Landscape/>{brand}</div>
    <form className="form authForm" onSubmit={async e=>{
      e.preventDefault(); wait(true); fail('')
      try {
        const {name,slug,username,nextPassword}=fields(e.currentTarget)
        if (!signup) {location.assign('/w/'+slug.toLowerCase());return}
        const result=await api('register','POST',{name,slug,username,password:nextPassword})
        location.assign(result.path)
      } catch(err){fail((err as Error).message);wait(false)}
    }}>
      <div><h1>{signup?'Create a workspace':'Find your workspace'}</h1>
        <p>{signup?'Start a private space for your team. You’ll be its first admin.':'Enter the workspace ID from your team’s link.'}</p></div>
      {error && <p role="alert" className="error">{error}</p>}
      {signup && registration===false ? <p>Workspace registration is closed.</p> : <>
        {signup && <label>Workspace name<input autoFocus required name="name" minLength={2} maxLength={60} value={name} onChange={e=>setName(e.target.value)} placeholder="North Ridge Studio"/></label>}
        <label>Workspace ID<span className="slugInput"><span>/w/</span><input autoFocus={!signup} name="slug" required
          pattern="[a-z0-9][a-z0-9\-]{1,30}[a-z0-9]" maxLength={32} value={slug??suggested} placeholder="north-ridge"
          title="3–32 lowercase letters, numbers or hyphens" onChange={e=>change(e.target.value.toLowerCase())}/></span></label>
        {signup && <><Username focus={false}/><NewPassword/></>}
        <button className="primary" disabled={busy || (signup && !registration)}>{signup?'Create workspace':'Continue'}</button>
      </>}
      <div className="authLinks">{signup ? <a href="/login">Sign in to an existing workspace</a> : <>
        <a href="/">Main workspace</a>{registration && <a href="/signup">Create workspace</a>}<a href="/admin">System admin</a>
      </>}</div>
    </form>
  </div></main>
}

export function AuthGate({ children, brand }: { children: (user:User)=>ReactNode; brand: ReactNode }) {
  if (location.pathname==='/signup' || location.pathname==='/login') return <WorkspaceEntry signup={location.pathname==='/signup'} brand={brand}/>
  return <SignIn brand={brand}>{children}</SignIn>
}
function SignIn({children,brand}:{children:(user:User)=>ReactNode;brand:ReactNode}) {
  const [remember,setRemember]=useState(false)
  const [session, set] = useState<Session>()
  const [temporary, pending] = useState<Record<string,string>>()
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const [sso] = useState(()=>new URLSearchParams(location.search).get('sso'))
  const load = useCallback(async () => {
    try { set(await api('session')) }
    catch (err) { fail((err as Error).message) }
  }, [])
  useEffect(() => {
    if (sso) history.replaceState(null,'',location.pathname)
    load()
    function expired() { set(undefined); pending(undefined); fail(''); load() }
    window.addEventListener('signedOut', expired)
    return () => window.removeEventListener('signedOut', expired)
  }, [load,sso])
  if (!session) return <div className="center">{brand}{error && <><p>{error}</p>
    <button className="secondary" onClick={load}>Retry</button><a className="link" href="/login">Find workspace</a></>}</div>
  if (session.user) return <>{children(session.user)}{sso && sso!=='signed-in' && <LinkNotice success={sso==='linked'}/>}</>
  const setup = session.setup, challenge=session.pending
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    wait(true); fail('')
    try {
      const data = fields(e.currentTarget)
      const result = challenge ? await api('verify','POST',data) : setup
        ? await api('setup', 'POST', { username: data.username, password: data.nextPassword, setupKey:data.setupKey })
        : await api('login', 'POST', { ...temporary, ...data, remember })
      if (result.mustChange) pending(data)
      else { pending(undefined); await load() }
    } catch (err) {
      fail((err as Error).message)
      if (setup) await load()
    } finally { wait(false) }
  }
  const heading=challenge?'Two-step verification':setup?'Create workspace admin':temporary?'Choose your password':system?'System administration':'Welcome back'
  const detail=challenge?'Use your authenticator app or a saved recovery code.':setup?'Manage people and goals in one shared workspace.':temporary?
    'Choose a personal password for '+temporary.username+' to finish signing in.':system?'Sign in with your system administrator account.':'Sign in to '+session.workspace+'.'
  return <main className="authPage center">
    <div className="authCard card">
      <div className="authBanner overall"><Landscape/>{brand}</div>
      <form className="form authForm" key={challenge?'mfa':temporary ? 'change' : setup ? 'setup' : 'login'} onSubmit={submit}>
        <div><h1>{heading}</h1><p>{detail}</p></div>
        {error && <p className="error" role="alert">{error}</p>}
        {!error && (sso==='failed'||sso==='unlinked') && <p className="error" role="alert">{sso==='unlinked'?
          'Sign in with your password first, then link this provider under My account.':'Provider sign-in failed. Please try again.'}</p>}
        {challenge?<Code/>:<>
          {!temporary && <Username/>}
          {setup && session.needsKey && <Password label="Workspace setup key" name="setupKey"/>}
          {setup || temporary ? <NewPassword/> : <Password label="Password" name="password"/>}
        </>}
        {!setup && !temporary && !challenge && <label className="rememberDevice">
          <input type="checkbox" checked={remember} onChange={e=>setRemember(e.target.checked)}/>
          Remember me on this device for 30 days
        </label>}
        <button className="primary" disabled={busy}>{setup && <ShieldCheck size={18}/>}{challenge?'Verify code':setup ? 'Create admin account' :
          temporary ? 'Set password and sign in' : 'Sign in'}</button>
        {temporary || challenge ? <button type="button" className="link" onClick={async () => {
          if (challenge) {await api('logout','POST',{}); await load()}
          pending(undefined); fail('')
        }}><ArrowLeft size={15}/>Back to sign in</button> : <>
          {!setup && session.providers.map(provider=><button className="secondary" type="button" key={provider} disabled={busy}
            onClick={async()=>{wait(true);try{location.assign((await api('sso/start','POST',{provider,remember})).url)}
              catch(err){fail((err as Error).message);wait(false)}}}>Continue with {providers[provider]}</button>)}
          <div className="authLinks">
            <a href="/login">{system?'Workspace login':'Find workspace'}</a>
            {!system && session.registration && <a href="/signup">Create workspace</a>}
            {!system && <a href="/admin">System admin</a>}
          </div>
        </>}
      </form>
    </div>
  </main>
}

function LinkNotice({success}:{success:boolean}) {
  const [visible,show]=useState(true)
  return visible?<button className="toast" onClick={()=>show(false)}>{success?'Sign-in provider connected':'Could not connect that identity. Check your security settings.'} ×</button>:null
}
type FactorAction='enable'|'disable'|Provider
function AccountSecurity({back}:{back:()=>void}) {
  const [config,set]=useState<Security>()
  const [action,choose]=useState<FactorAction>()
  const [enrollment,enroll]=useState<{secret:string;qr:string}>()
  const [codes,issued]=useState<string[]>()
  const [error,fail]=useState('')
  const [busy,wait]=useState(false)
  const load=useCallback(async()=>{
    try {set(await api('security'))} catch(err){fail((err as Error).message)}
  },[])
  useEffect(()=>{load()},[load])
  const available=config && Array.from(new Set([...config.providers,...config.linked]))
  const connected=action && action!=='enable' && action!=='disable' && config?.linked.includes(action)
  const title=action==='enable'?'Set up authenticator':action==='disable'?'Turn off authenticator':
    action?(connected?'Disconnect ':'Connect ')+providers[action]:'Security'
  function clear() {choose(undefined);enroll(undefined);issued(undefined);fail('')}
  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault(); wait(true);fail('')
    try {
      const data=fields(e.currentTarget)
      if (enrollment) {
        const result=await api('mfa/activate','POST',data)
        clear();issued(result.codes)
      } else if (action==='enable') {
        enroll(await api('mfa/enroll','POST',data));return
      } else if (action==='disable') {
        await api('mfa/disable','POST',data);clear()
      } else if (connected) {
        await api('sso/unlink','POST',{...data,provider:action});clear()
      } else {
        location.assign((await api('sso/start','POST',{...data,provider:action,link:true})).url);return
      }
      await load()
    }catch(err){fail((err as Error).message)}
    finally{wait(false)}
  }
  return <div className="form security">
    {!codes && <button className="link" onClick={action?clear:back}><ArrowLeft size={15}/>{action?'Security':'My account'}</button>}
    {error && <p className="error" role="alert">{error}</p>}
    {codes ? <>
      <h3>Save your recovery codes</h3>
      <p>Two-step verification is on. Store these codes offline. Each works once and this is the only time the full list is shown.</p>
      <pre>{codes.join('\n')}</pre>
      <a className="secondary" href={'data:text/plain;charset=utf-8,'+encodeURIComponent(codes.join('\n'))} download="pacepine-recovery-codes.txt">Download codes</a>
      <button className="primary" onClick={clear}>I saved my codes</button>
    </> : action ? <form key={enrollment?'confirm':action} onSubmit={submit} className="form">
      <h3>{title}</h3>
      {enrollment ? <>
        <p>Scan with an authenticator app or enter the setup key manually. Then enter the current six-digit code.</p>
        <img src={enrollment.qr} width={216} alt="Authenticator setup QR code"/>
        <label>Setup key<input value={enrollment.secret} readOnly onFocus={e=>e.target.select()}/></label>
        <Code enrolling/>
      </> : <>
        <p>Confirm your identity to change your sign-in options.</p>
        <Password name="password" label="Current password"/>
        {config?.mfa && <Code/>}
      </>}
      <button className="primary" disabled={busy}>{enrollment?'Verify and enable':action==='enable'?'Show setup key':title}</button>
    </form> : config && <>
      <h3>Two-step verification</h3>
      <p>{config.mfa?'Authenticator enabled. '+config.remaining+' recovery codes left.':'Require a time-based code after password or provider sign-in.'}</p>
      <button className="secondary" onClick={()=>choose(config.mfa?'disable':'enable')}>{config.mfa?'Turn off authenticator':'Set up authenticator'}</button>
      <h3>Connected sign-in providers</h3>
      {!available?.length && <p>Your system admin hasn’t enabled any providers yet.</p>}
      {available?.map(p=><button key={p} className="secondary" onClick={()=>choose(p)}>{config.linked.includes(p)?'Disconnect':'Connect'} {providers[p]}</button>)}
    </>}
  </div>
}
const workspaceRole = (user:User) => user.role === 'admin' ? 'Workspace admin' : 'Member'
export const roleName = (user: User) => system?'System admin':workspaceRole(user)
export function Avatar({user}: {user: User}) {
  return <span className="avatar">{user.username.slice(0,2).toUpperCase()}</span>
}
function Identity({user, note}: {user: User; note?: string}) {
  return <span className="identity"><Avatar user={user}/><span><b>{user.username}</b><small>{note || roleName(user)}</small></span></span>
}

function RenameAdmin({user,back}:{user:User;back:()=>void}) {
  const [security,setSecurity]=useState<Security>()
  const [error,fail]=useState('')
  const [busy,wait]=useState(false)
  useEffect(()=>{api('security').then(setSecurity).catch(err=>fail(err.message))},[])
  return <form className="form" onSubmit={async e=>{
    e.preventDefault()
    wait(true);fail('')
    try {
      await api('username','POST',fields(e.currentTarget))
      window.location.reload()
    }catch(err){fail((err as Error).message);wait(false)}
  }}>
    <button type="button" className="link" disabled={busy} onClick={back}><ArrowLeft size={15}/>My account</button>
    <h3>Change username</h3>
    <p>Currently signed in as <strong>{user.username}</strong>. Other sessions will be signed out.</p>
    <label>New username<input name="username" autoFocus required minLength={3} maxLength={32} autoComplete="username" autoCapitalize="none" spellCheck={false}/></label>
    <small>Use 3–32 letters, numbers, dots, hyphens or underscores. Start with a letter or number. Names are saved in lowercase.</small>
    <Password label="Current password" name="password"/>
    {security?.mfa && <Code/>}
    {error && <p className="error" role="alert">{error}</p>}
    <button className="primary" disabled={busy || !security}>Update username</button>
  </form>
}

export function Profile({user, open}: {user: User; open: (p:Panel) => void}) {
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [saved, save] = useState(false)
  const [security,show]=useState(false)
  const [renaming,rename]=useState(false)
  if (renaming) return <RenameAdmin user={user} back={()=>rename(false)}/>
  if (security) return <AccountSecurity back={()=>show(false)}/>
  return <div className="form">
    <Identity user={user}/>
    {user.role==='admin' && <button className="secondary" onClick={()=>rename(true)}><UserRound size={16}/>Change username</button>}
    <button className="secondary" onClick={()=>show(true)}><ShieldCheck size={16}/>Sign-in & security</button>
    {!system && user.role === 'admin' && <button className="secondary" onClick={() => open({kind:'accounts'})}><UsersRound size={16}/>Manage accounts</button>}
    <form className="form accountPassword" onSubmit={async e => {
      e.preventDefault()
      const form = e.currentTarget
      wait(true); fail(''); save(false)
      try { await api('password', 'POST', fields(form)); form.reset(); save(true) }
      catch (err) { fail((err as Error).message) }
      finally { wait(false) }
    }}>
      <h3>Change password</h3>
      <input type="hidden" name="username" value={user.username} autoComplete="username" disabled/>
      <Password label="Current password" name="password"/>
      <NewPassword/>
      {error && <p className="error" role="alert">{error}</p>}
      {saved && <p className="success" role="status">Password updated. Other sessions were signed out.</p>}
      <button className="primary" disabled={busy}>Update password</button>
    </form>
    <button className="secondary" disabled={busy} onClick={async () => {
      try { await api('logout', 'POST', {}); window.location.reload() }
      catch (err) { fail((err as Error).message) }
    }}><LogOut size={16}/>Sign out</button>
  </div>
}

type Issued = { username: string; temporaryPassword: string; temporaryUntil: number }
type Edit = 'add' | Account
function accountStatus(account: Account) {
  if (account.disabled) return 'Disabled'
  if (account.temporaryUntil) return account.temporaryUntil > Date.now() ? 'Pending sign-in' : 'Password expired'
  return 'Active'
}

export function ManageAccounts({user,workspace}: {user: User; workspace?:string}) {
  const endpoint=workspace ? 'workspaces/'+workspace+'/accounts' : 'accounts'
  const self=workspace ? undefined : user.id
  const [query,filter]=useState('')
  const [list, setList] = useState<Account[]>([])
  const [edit, select] = useState<Edit>()
  const [secret, issue] = useState<Issued>()
  const [copied, copy] = useState(false)
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [confirm, ask] = useState<'role'|'disabled'|'reset'>()
  const load = useCallback(async () => {
    try { setList(await api(endpoint)) } catch (err) { fail((err as Error).message) }
  }, [endpoint])
  useEffect(() => { load() }, [load])
  function show(next?: Edit) {
    fail(''); ask(undefined); issue(undefined); copy(false); select(next)
  }
  async function send(path: string, method: string, data: object) {
    wait(true); fail('')
    try {
      const result = await api(path, method, data)
      show()
      if (result.temporaryPassword) issue(result)
      await load()
    } catch (err) { fail((err as Error).message) }
    finally { wait(false) }
  }
  const account = edit && edit !== 'add' ? edit : undefined
  const path = endpoint+'/' + account?.id
  const admin = account?.role === 'admin'
  const action = confirm === 'role' ? admin ? 'Make member' : 'Make workspace admin' :
    confirm === 'reset' ? 'Reset password' : account?.disabled ? 'Enable account' : 'Disable account'
  return <div className="form management">
    {error && <p className="error" role="alert">{error}</p>}
    {secret ? <>
      <div className="success"><Check size={18}/>Temporary password ready for {secret.username}</div>
      <p>Share this password privately. It’s shown once and expires in 24 hours. They’ll choose a new password at sign-in.</p>
      <div className="tokenLine"><label>Temporary password<input className="secret" value={secret.temporaryPassword} readOnly onFocus={e => e.target.select()}/></label>
        <button className="secondary" title={copied ? 'Copied' : 'Copy password'} onClick={async () => {
          try {await navigator.clipboard.writeText(secret.temporaryPassword); copy(true)}
          catch {fail('Select the temporary password and copy it manually.')}
        }}>{copied ? <Check size={17}/> : <Copy size={17}/>}</button>
      </div>
      <button className="primary" onClick={() => show()}>Done</button>
    </> : edit === 'add' ? <form className="form" onSubmit={e => {
      e.preventDefault()
      send(endpoint, 'POST', fields(e.currentTarget))
    }}>
      <h3>New account</h3>
      <Username/>
      <small>Use 3–32 letters, numbers, dots, underscores or hyphens.</small>
      <label>Role<select name="role" defaultValue="member"><option value="member">Member</option><option value="admin">Workspace admin</option></select></label>
      <p>Members can view and edit all shared goals. Admins also manage accounts, categories, sample data and MCP access.</p>
      <small>You’ll get a temporary password to share privately.</small>
      <div className="actions"><button type="button" className="secondary" onClick={() => show()} disabled={busy}>Cancel</button>
        <button className="primary" disabled={busy}>Create account</button></div>
    </form> : account ? <>
      <Identity user={account} note={workspaceRole(account) + ' · ' + accountStatus(account)}/>
      {confirm ? <>
        <h3>{action}?</h3>
        <p>{confirm === 'role' ? admin ? 'They’ll keep access to shared goals and lose administrator privileges.' :
          'They’ll be able to manage other accounts and access the workspace MCP token.' :
          confirm === 'reset' ? 'Their current password will stop working. Two-step verification stays enabled if configured. You’ll receive a temporary password to share with them.' :
          account.disabled ? 'They’ll be able to sign in again.' : 'They’ll lose access to the workspace. Shared goals will stay in place.'}</p>
        {!account.disabled && <small>This signs them out on all devices. If they had the shared MCP token, rotate it separately to revoke that access.</small>}
        <div className="actions">
          <button className="secondary" disabled={busy} onClick={() => ask(undefined)}>Cancel</button>
          <button className="primary" disabled={busy} onClick={() => confirm === 'reset' ? send(path + '/reset','POST',{}) :
            send(path,'PATCH',confirm === 'role' ? {role:admin ? 'member' : 'admin'} : {disabled:!account.disabled})}>{action}</button>
        </div>
      </> : <>
        <button className="secondary" onClick={() => ask('role')}><ShieldCheck size={16}/>{admin ? 'Make member' : 'Make workspace admin'}</button>
        {!account.disabled && <button className="secondary" onClick={() => ask('reset')}><KeyRound size={16}/>Reset password</button>}
        <button className={'secondary' + (account.disabled ? '' : ' danger')} onClick={() => ask('disabled')}>{account.disabled ? 'Enable account' : 'Disable account'}</button>
        <button className="link" onClick={() => show()}><ArrowLeft size={15}/>All accounts</button>
      </>}
    </> : <>
      <p>Everyone in this workspace shares the same goals. Only admins can add or manage accounts.</p>
      <button className="primary" onClick={() => show('add')}><UserPlus size={17}/>Add account</button>
      <input type="search" aria-label="Search users" placeholder="Search users…" value={query} onChange={e=>filter(e.target.value)}/>
      <div>{list.filter(a=>a.username.includes(query.trim().toLowerCase())).map(a => <button key={a.id} className="accountRow" disabled={a.id === self} onClick={() => show(a)}>
        <Identity user={a} note={workspaceRole(a)}/><small>{a.id === self ? 'You' : accountStatus(a)}</small>
        {a.id !== self && <ChevronRight size={16}/>}
      </button>)}</div>
    </>}
  </div>
}
