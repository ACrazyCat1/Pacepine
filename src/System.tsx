import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Building2, ChevronRight, Globe, KeyRound, LogOut, Search, ShieldCheck, UsersRound } from 'lucide-react'
import { providers, type ProviderInfo, type User, type GroupSummary } from '../shared.ts'
import { api, Modal } from './ui.tsx'
import { Avatar, Profile, ManageAccounts } from './Accounts.tsx'

type Overview = {engine:string; redis:string; groups:GroupSummary[]; registration:boolean; providers:ProviderInfo[]}
type Edit = ProviderInfo | GroupSummary | 'profile'

export function SystemPage({brand,user}:{brand:ReactNode;user:User}) {
  const [data,set]=useState<Overview>()
  const [tab,switchTo]=useState<'groups'|'providers'>('groups')
  const [users,manage]=useState<GroupSummary>()
  const [selected,select]=useState<Edit>()
  const [error,fail]=useState('')
  const [busy,wait]=useState(false)
  const [query,filter]=useState('')
  const load=useCallback(async()=>{
    try {set(await api('overview'))} catch(err) {fail((err as Error).message)}
  },[])
  useEffect(()=>{load();window.addEventListener('focus',load);return ()=>window.removeEventListener('focus',load)},[load])
  function open(edit?:Edit){fail('');select(edit)}
  async function save(path:string,fields:object) {
    wait(true);fail('')
    try {await api(path,'PATCH',fields);open();await load()}
    catch(err){fail((err as Error).message)}
    finally{wait(false)}
  }
  if (!data) return <div className="center">{brand}{error && <button onClick={load}>Retry</button>}</div>
  const groups=data.groups.filter(g=>(g.name+' '+g.slug).toLowerCase().includes(query.toLowerCase()))
  const enabled=data.providers.filter(p=>p.enabled).length
  return <div className="systemPage">
    <header><div className="adminWidth top">
      {brand}<span className="sysTag"><ShieldCheck size={15}/>System admin</span>
      <a className="link" href="/login">Workspace login</a>
      <button className="profileBtn" aria-label="My account" onClick={()=>open('profile')}><Avatar user={user}/></button>
      <button title="Sign out" className="iconBtn" onClick={async()=>{await api('logout','POST',{});location.reload()}}><LogOut size={18}/></button>
    </div></header>
    <main className="adminWidth">
      <h1>System administration</h1>
      <p>{data.engine} · Redis cache {data.redis}</p>
      <div className="sysStats">
        <section className="card"><Building2/>Workspaces<strong>{data.groups.length}</strong></section>
        <section className="card"><UsersRound/>Accounts<strong>{data.groups.reduce((s,g)=>s+g.members,0)}</strong></section>
        <section className="card"><KeyRound/>Sign-in providers<strong>{enabled} / 4</strong></section>
      </div>
      <div className="sysTabs">
        <button aria-pressed={tab==='groups'} onClick={()=>switchTo('groups')}>Workspaces</button>
        <button aria-pressed={tab==='providers'} onClick={()=>switchTo('providers')}>Sign-in providers</button>
      </div>
      {error && !selected && <p role="alert" className="error">{error}</p>}
      {tab==='groups'?<>
        <div className="card sysControl">
          <Globe size={20}/><div><h3>Workspace registration</h3><small>{data.registration?'Anyone with the signup link can create a separate workspace.':'New workspace registration is closed.'}</small></div>
          <button role="switch" aria-label="Workspace registration" aria-checked={data.registration} disabled={busy} onClick={()=>save('registration',{registration:!data.registration})}><i/></button>
        </div>
        <div className="heading">
          <div className="search"><Search size={16}/><input placeholder="Search workspaces..." value={query} onChange={e=>filter(e.target.value)}/></div>
          {data.registration && <a className="secondary" href="/signup">Create workspace</a>}
        </div>
        <div className="card sysList">
          {!groups.length && <p className="empty">No matching workspaces</p>}
          {groups.map(g=><button className="sysRow" key={g.slug} onClick={()=>open(g)}>
            <span className="identity"><span className="avatar">{g.name.slice(0,2).toUpperCase()}</span><span><b>{g.name}</b><small>/w/{g.slug}</small></span></span>
            <span>{g.members} {g.members===1?'account':'accounts'}</span><span>{g.goals} {g.goals===1?'goal':'goals'}</span>
            <span className="badge" data-pace={g.disabled?'Overdue':'On track'}>{g.disabled?'Disabled':'Active'}</span><ChevronRight size={17}/>
          </button>)}
        </div>
      </>:<>
        <p>Configure an identity provider, then link it from My account → Sign-in & security. Links are specific to each workspace.</p>
        <div className="card sysList">{data.providers.map(p=><button className="sysRow providerRow" key={p.provider} onClick={()=>open(p)}>
          <span className="identity"><KeyRound size={18}/><b>{providers[p.provider]}</b></span>
          <span className="badge" data-pace={p.enabled?'On track':'Unrated'}>{p.enabled?'Enabled':p.clientId?'Disabled':'Not configured'}</span><ChevronRight size={17}/>
        </button>)}</div>
      </>}
    </main>
    {users && <Modal title={'Users · '+users.name} close={()=>{manage(undefined);void load()}}>
      <ManageAccounts user={user} workspace={users.slug}/>
    </Modal>}
    {selected && <Modal title={selected==='profile'?'My account':'slug' in selected?'Manage workspace':providers[selected.provider]+' sign-in'} close={()=>open()} error={error}>
      {selected==='profile'?<Profile open={()=>open()} user={user}/>:'slug' in selected?
        <form className="form" onSubmit={e=>{
          e.preventDefault()
          const fields=new FormData(e.currentTarget)
          save('workspaces/'+selected.slug,{name:fields.get('name'),disabled:fields.get('access')==='disabled'})
        }}>
          <button type="button" className="secondary" disabled={busy} onClick={()=>{open();manage(selected)}}><UsersRound size={16}/>Manage users</button>
          <label>Workspace name<input name="name" defaultValue={selected.name} required minLength={2} maxLength={60}/></label>
          <label>Workspace link<input readOnly value={location.origin+'/w/'+selected.slug} onFocus={e=>e.target.select()}/></label>
          <label>Access<select name="access" defaultValue={selected.disabled?'disabled':'active'}><option value="active">Active</option><option value="disabled">Disabled</option></select></label>
          <small>Disabling a workspace signs out its members and blocks MCP access. All data is retained.</small>
          <button className="primary" disabled={busy}>Save changes</button>
        </form>:
        <form className="form" onSubmit={e=>{
          e.preventDefault()
          const values=Object.fromEntries(new FormData(e.currentTarget))
          save('providers/'+selected.provider,{...values,enabled:values.enabled==='yes'})
        }}>
          <label>Redirect URI<input readOnly onFocus={e=>e.target.select()} value={location.origin+'/api/oidc/'+selected.provider+'/callback'}/></label>
          <small>Register this exact callback address with {providers[selected.provider]}. Use the same origin when you sign in.</small>
          <label>Client ID<input name="clientId" autoComplete="off" defaultValue={selected.clientId} required/></label>
          {selected.provider==='microsoft' && <label>Tenant ID<input name="tenant" defaultValue={selected.tenant} required/></label>}
          {selected.provider==='openai' && <label>Token endpoint authentication<select name="method" defaultValue={selected.method}>
            <option value="basic">Client secret basic</option><option value="post">Client secret post</option><option value="none">Public client with PKCE</option>
          </select></label>}
          <label>Client secret<input type="password" name="secret" autoComplete="new-password" placeholder={selected.hasSecret?'Leave empty to keep existing secret':'Enter client secret'}/></label>
          <label>Provider status<select name="enabled" defaultValue={!selected.clientId||selected.enabled?'yes':'no'}>
            <option value="yes">Enabled</option><option value="no">Disabled</option>
          </select></label>
          <button className="primary" disabled={busy}>Save provider</button>
        </form>}
    </Modal>}
  </div>
}
