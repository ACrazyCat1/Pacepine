import { createRoot } from 'react-dom/client'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Bell, CalendarDays, CalendarClock, Check, CircleCheck, ClockAlert, LayoutDashboard,
  Menu, Monitor, Moon, Pencil, Plug, Plus, Search, Settings, SlidersHorizontal, Sun, Target, UsersRound, X
} from 'lucide-react'
import { compareDeadline, forecast, inView, matches, type Goal, type Workspace } from '../shared.ts'
import { api, system, formatDate, Popover, type Panel, type State, type Action } from './ui.tsx'
import { Goals, Summary } from './Dashboard.tsx'
import { AuthGate, Avatar, roleName } from './Accounts.tsx'
import { SystemPage } from './System.tsx'
import { Panels } from './Panels.tsx'
import './style.css'

const views = [
  { id: 'overview', name:'Overview', Icon:LayoutDashboard },
  { id: 'all', name:'All goals', Icon:Target },
  { id: 'upcoming', name:'Upcoming', Icon:CalendarClock },
  { id: 'overdue', name:'Overdue', Icon:ClockAlert },
  { id: 'completed', name:'Completed', Icon:CircleCheck }
]
const modes = [{ name:'Light', Icon:Sun }, { name:'Dark', Icon:Moon }, { name:'System', Icon:Monitor }]
const scheme = window.matchMedia('(prefers-color-scheme: dark)')
function applyTheme(theme: string) {
  document.documentElement.dataset.theme = theme === 'System' ? (scheme.matches ? 'Dark' : 'Light') : theme
}
applyTheme(localStorage.theme || 'System')
scheme.addEventListener('change', () => applyTheme(localStorage.theme || 'System'))
const brand = <div className="brand"><img src="/mark.svg" width="36" alt=""/>Pacepine</div>

function Advanced({state, add, clear}: {state: Workspace; add:(q: string) => void; clear:() => void}) {
  return <Popover label="Advanced search" trigger={<SlidersHorizontal size={17}/>} className="advanced">
    {close => <form onSubmit={e => {
      e.preventDefault()
      const entries = new FormData(e.currentTarget)
      add([...entries].filter(([,v]) => v).map(([k,v]) => k + ':' + (String(v).includes(' ') ? '"' + v + '"' : v)).join(' '))
      close()
    }}>
      <h3>Advanced search</h3>
      <div className="fields">
        <label>Status<select name="status"><option value="">Any</option>
          {['active','upcoming','overdue','completed'].map(s => <option key={s} value={s}>{s[0].toUpperCase()+s.slice(1)}</option>)}</select></label>
        <label>Category<select name="category"><option value="">All</option>
          {state.categories.map(c => <option key={c.id}>{c.name}</option>)}</select></label>
        <label>Pace<select name="pace"><option value="">Any</option><option value="on-track">On track</option><option value="risk">At risk</option><option value="unrated">Unrated</option></select></label>
        <label>Deadline<select name="due"><option value="">Any</option><option value="today">Today</option><option value="tomorrow">Tomorrow</option><option value="week">Next 7 days</option><option value="none">No deadline</option></select></label>
        <label>Due after<input name="after" type="date"/></label>
        <label>Due before<input name="before" type="date"/></label>
      </div>
      <small>Combine filters with words, “quoted phrases” or -exclusions. Try <code>status:active pace:risk</code>.</small>
      <div className="actions"><button type="button" className="link" onClick={() => { clear(); close() }}>Clear search</button>
        <button className="primary">Apply filters</button></div>
    </form>}
  </Popover>
}

function App() {
  const [state, setState] = useState<State>()
  const [view, setView] = useState('overview')
  const [panel, setPanel] = useState<Panel>()
  const [sidebar, setSidebar] = useState(false)
  const [query, search] = useState('')
  const [theme, setTheme] = useState(localStorage.theme || 'System')
  const [busy, setBusy] = useState(false)
  const [message, notify] = useState<{text: string; undo?: () => void}>()
  const [error, setError] = useState('')
  const [networkError, offline] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const version = useRef(0)
  const refresh = useCallback(async () => {
    const n = ++version.current
    try {
      const data = await api('state')
      if (n === version.current) { setState(data); offline(false) }
    } catch { if (n === version.current) offline(true) }
  }, [])
  useEffect(() => {
    const hotkey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSidebar(false)
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]')) {
        e.preventDefault(); input.current?.focus(); input.current?.select()
      }
    }
    window.addEventListener('keydown', hotkey)
    return () => { window.removeEventListener('keydown', hotkey) }
  }, [])
  useEffect(() => {
    refresh()
    const timer = setInterval(() => { if (!document.hidden) refresh() }, 15000)
    window.addEventListener('focus', refresh)
    return () => { clearInterval(timer); window.removeEventListener('focus', refresh) }
  }, [refresh])
  useEffect(() => {
    applyTheme(theme)
    localStorage.theme = theme
  }, [theme])
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => notify(undefined), 4800)
    return () => clearTimeout(timer)
  }, [message])
  if (!state) return <div className="center">{brand}{networkError && <button className="secondary" onClick={refresh}>Connection failed · Retry</button>}</div>

  function open(next?: Panel) { setError(''); setSidebar(false); setPanel(next) }
  function navigate(next: string) { setView(next); search(''); setSidebar(false); window.scrollTo(0, 0) }
  const act: Action = async (path, method, fields, success) => {
    if (busy) return false
    setBusy(true); setError('')
    try {
      await api(path, method, fields)
      await refresh()
      if (success) notify({ text: success })
      return true
    } catch (e) {
      setError((e as Error).message)
      await refresh()
      return false
    } finally { setBusy(false) }
  }
  async function toggle(g: Goal) {
    const path = 'goals/' + g.id
    if (await act(path, 'PATCH', {completed: !g.completedAt, version:g.version})) {
      notify({ text: g.completedAt ? 'Goal reopened' : 'Goal completed', undo: () => {
        notify(undefined)
        act(path, 'PATCH', {completed: !!g.completedAt, version:g.version+1}, 'Change undone')
      } })
    }
  }
  const { goals, today, categories, user } = state
  const isAdmin = user.role === 'admin'
  const inSection = (id: string) => goals.filter(g => inView(g, id, today))
  const results = query.trim() ? goals.filter(g => matches(g, query, categories, today)) : inSection(view)
  const title = query.trim() ? 'Search results' : views.find(v => v.id === view)?.name || categories.find(c => c.id === view)?.name
  const overview = !query.trim() && view === 'overview'
  const category = !query.trim() && categories.find(c => c.id === view)
  const alerts = goals.filter(g => !g.completedAt && g.due && forecast(g, today).left! <= 7).sort(compareDeadline)
  return <>
    {sidebar && <button className="scrim" aria-label="Hide sidebar" onClick={() => setSidebar(false)}/>}
    <aside className={sidebar ? 'shown' : ''}>
      <button className="home" onClick={() => navigate('overview')}>{brand}</button>
      <a className="currentSpace" href="/login" title="Open another workspace">{state.workspace}</a>
      <nav>
        {views.map(({id, name, Icon}) => <button key={id} className="navItem" aria-current={view === id && !query.trim()} onClick={() => navigate(id)}>
          <Icon/>{name}{id !== 'overview' && <span className={'navCount ' + id}>{inSection(id).length}</span>}
        </button>)}
        <div className="navDivider"/>
        <div className="sectionLabel">Categories{isAdmin && <button className="iconBtn" aria-label="New category" title="New category" onClick={() => open({kind: 'category'})}><Plus size={17}/></button>}</div>
        {categories.map(c => <button key={c.id} className={'navItem category ' + c.color} aria-current={view === c.id && !query.trim()} onClick={() => navigate(c.id)}>
          <i className="dot"/><span>{c.name}</span>
        </button>)}
      </nav>
      <div className="bottom">
        {isAdmin && <>
        <button className="navItem" onClick={() => open({kind:'accounts'})}><UsersRound/>Manage accounts</button>
        <button className="navItem" onClick={() => open({kind:'mcp'})}><Plug/>MCP server<i className={'statusDot' + (networkError ? ' down' : '')}/></button>
        </>}
        <button className="navItem" onClick={() => open({kind:'settings'})}><Settings/>Settings</button>
        <div className="switcher theme" aria-label="Appearance">
          {modes.map(({name, Icon}) => <button key={name} title={name + ' theme'} aria-label={name + ' theme'} aria-pressed={name === theme}
            onClick={() => setTheme(name)}><Icon size={16}/>{name === theme && name}</button>)}
        </div>
      </div>
    </aside>
    <div className="page">
      <header><div className="inner top">
        <button className="iconBtn burger" aria-label="Open sidebar" onClick={() => setSidebar(true)}><Menu size={22}/></button>
        <div className="search">
          <Search size={18}/>
          <input type="text" value={query} placeholder="Search goals..." aria-label="Search goals" ref={input} maxLength={500}
            onKeyDown={e => { if (e.key === 'Escape') { search(''); input.current?.blur() } }}
            onChange={e => search(e.target.value)}/>
          {query ? <button className="iconBtn" aria-label="Clear search" onClick={() => search('')}><X size={16}/></button> :
            <kbd>{navigator.platform.includes('Mac') ? '⌘ K' : 'Ctrl K'}</kbd>}
          <Advanced state={state} clear={() => search('')} add={s => search((query.trim() + ' ' + s).trim())}/>
        </div>
        <span className="date"><CalendarDays size={17}/>{formatDate(today, true)}</span>
        <Popover label="Deadline reminders" className="alerts" trigger={<><Bell size={20}/>{!!alerts.length && <i/>}</>}>
          {close => <><h3>Overdue & due within 7 days</h3>{!alerts.length && <p>You're all caught up.</p>}
            {alerts.map(g => <button key={g.id} onClick={() => { close(); open({ kind:'detail', goal:g }) }}>
              {g.title}<small className={forecast(g,today).pace === 'Overdue' ? 'late' : ''}>{formatDate(g.due!)} {g.dueTime}</small>
            </button>)}</>}
        </Popover>
        <button className="profileBtn" aria-label="My account" title={user.username + ' · ' + roleName(user)}
          onClick={() => open({kind:'profile'})}><Avatar user={user}/></button>
      </div></header>
      <main className="inner">
        {networkError && <button className="error" onClick={refresh}>Offline · Retry connection</button>}
        <div className="heading">
          <div className="inline"><h1>{title}</h1>{isAdmin && category && <button className="iconBtn" aria-label="Edit category" onClick={() => open({kind:'category', category})}><Pencil size={16}/></button>}</div>
          <button className="primary create" onClick={() => open({kind: 'new'})}><Plus size={18}/>New goal</button>
        </div>
        {overview && <Summary state={state} open={open} search={search}/>}
        <Goals key={query.trim() ? 'search' : view} title={overview ? 'Active goals' : query.trim() ? 'Matching goals' :
          view === 'upcoming' ? 'Next 14 days' : view === 'overdue' ? 'Past deadline' : view === 'completed' ? 'Finished goals' : 'Goals'}
          goals={results} state={state} open={open} toggle={toggle} completed={!query.trim() && view === 'completed'} overview={overview}/>
      </main>
    </div>
    {panel && <Panels key={panel.kind} panel={panel} state={state} initialCategory={category || undefined} act={act} open={open} close={() => open()} error={error} busy={busy}/>}
    {!panel && error && <button className="toast" role="alert" onClick={() => setError('')}>{error}<X size={16}/></button>}
    {!panel && !error && message && <div className="toast" role="status"><Check size={17}/>{message.text}
      {message.undo && <button onClick={message.undo}>Undo</button>}</div>}
  </>
}
createRoot(document.getElementById('root')!).render(<AuthGate brand={brand}>{user=>system ? <SystemPage brand={brand} user={user}/> : <App/>}</AuthGate>)
