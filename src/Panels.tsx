import { useState, type FormEvent } from 'react'
import { Check, Copy, Download, Eye, EyeOff, UserRound, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react'
import { colors, forecast, icons, type Category, type Goal } from '../shared.ts'
import { ManageAccounts, Profile } from './Accounts.tsx'
import { api, workspaceId, Badge, catOf, Checkbox, formatDate, formatTime, glyphs, Modal, number, Tile, units, type Action, type Panel, type State } from './ui.tsx'

type Props = {
  panel: Panel; state: State; initialCategory?: Category; error: string; close: () => void; open: (panel: Panel) => void
  act: Action; busy: boolean
}
function IconPicker({ icon, setIcon, color }: { icon: string; setIcon: (i: string) => void; color: string }) {
  return <div className={'iconPicker ' + color}>{icons.map(i => {
    const Icon = glyphs[i as keyof typeof glyphs]
    return <button type="button" key={i} aria-pressed={i === icon} onClick={() => setIcon(i)} title={i.replace(/(\w)([A-Z])/g, '$1 $2')}><Icon size={19}/></button>
  })}</div>
}

function Editor({ state, initialCategory, goal, act, busy, close }: Props & { goal?: Goal }) {
  const [category, choose] = useState(goal ? catOf(goal, state) : initialCategory ?? state.categories[0])
  const [icon, setIcon] = useState(goal?.icon ?? category.icon)
  const [time, setTime] = useState(goal?.dueTime ?? '')
  const [due, setDue] = useState(goal?.due ?? '')
  const [showIcons, setShow] = useState(false)
  const [checklist, setChecklist] = useState(!!goal?.steps.length)
  const [steps, setSteps] = useState<{id?:string; text: string; done: boolean}[]>(
    goal?.steps.length ? goal.steps.map(s => ({ id: s.id, text: s.text, done: !!s.completedAt })) : [{ text: '', done: false }])
  const [unit, setUnit] = useState(goal?.unit ?? '%')
  const Icon = glyphs[icon as keyof typeof glyphs]
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const fields = {
      title: data.get('title'), notes: data.get('notes'), due: due || null, dueTime: data.get('dueTime') || null,
      started: data.get('started'), categoryId: category.id, icon, version: goal?.version,
      steps: checklist ? steps : [],
      ...(!checklist && { unit, progress: Number(data.get('progress')), target: Number(data.get('target')) })
    }
    if (await act(goal ? 'goals/' + goal.id : 'goals', goal ? 'PATCH' : 'POST', fields, goal ? 'Goal saved' : 'Goal created')) close()
  }
  return <form onSubmit={save} className="form">
    <label>Goal name<input name="title" autoFocus maxLength={150} required defaultValue={goal?.title} placeholder="What would you like to achieve?"/></label>
    <div className="fields categoryFields">
      <label>Category<select value={category.id} onChange={e => {
        const next = state.categories.find(c => c.id === e.target.value)!
        choose(next); setIcon(next.icon)
      }}>{state.categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label>Icon<button type="button" aria-label="Choose icon" className={'tile ' + category.color} onClick={() => setShow(!showIcons)}><Icon size={22}/></button></label>
    </div>
    {showIcons && <IconPicker color={category.color} icon={icon} setIcon={i => {setIcon(i); setShow(false)}}/>}
    <div className="fields">
      <label>Start date<input name="started" type="date" max={state.today} required defaultValue={goal?.started ?? state.today}/></label>
      <label>Deadline<input name="due" type="date" value={due} onChange={e => {setDue(e.target.value); if(!e.target.value) setTime('')}}/></label>
    </div>
    <label>Goal time · {state.zone} (optional)
      <input type="time" name="dueTime" value={time}
        onChange={e=>{setTime(e.target.value); if(e.target.value && !due) setDue(state.today)}}/>
    </label>
    <div className="switcher">
      {['Measured goal', 'Milestones'].map((name, i) => <button type="button" key={name} aria-pressed={!!i === checklist} onClick={() => setChecklist(!!i)}>{name}</button>)}
    </div>
    <div className="fields triple" hidden={checklist}>
      <label>Current<input type="number" name="progress" min="0" max="1000000000000" step="any" defaultValue={goal?.progress ?? 0} disabled={checklist} required/></label>
      <label>Target<input type="number" name="target" min="0.000001" max="1000000000000" step="any" defaultValue={goal?.target ?? 100} disabled={checklist} required/></label>
      <label>Unit<input name="unit" required disabled={checklist} maxLength={24} placeholder="e.g. km" value={unit} onChange={e => setUnit(e.target.value)}/></label>
    </div>
    {checklist && <div className="stepForm">
      {steps.map((s, i) => <div className="inline" key={i}>
        <Checkbox checked={s.done} label={'Complete milestone ' + (i+1)}
          toggle={() => setSteps(steps.map((v, j) => j === i ? {...s, done: !s.done} : v))}/>
        <input required maxLength={150} placeholder={'Milestone ' + (i+1)} value={s.text}
          onChange={e => setSteps(steps.map((v, j) => j === i ? {...s, text:e.target.value} : v))}/>
        {steps.length > 1 && <button type="button" className="iconBtn" aria-label="Remove milestone" onClick={() => setSteps(steps.filter((_, j) => i !== j))}><X size={17}/></button>}
      </div>)}
      {steps.length < 100 && <button type="button" className="link" onClick={() => setSteps([...steps, {text:'', done:false}])}><Plus size={16}/> Add milestone</button>}
    </div>}
    <label>Notes<textarea name="notes" rows={3} defaultValue={goal?.notes} placeholder="Add details or a plan…" maxLength={6000}/></label>
    {goal?.sample && <small>This is a sample goal. Clearing samples will also remove its edits.</small>}
    <div className="actions"><button type="button" className="secondary" onClick={close}>Cancel</button>
      <button className="primary" disabled={busy}>{goal ? 'Save changes' : 'Create goal'}</button></div>
  </form>
}

function CategoryEditor({ panel, act, close, busy }: Props) {
  const current = panel.kind === 'category' ? panel.category : undefined
  const [color, setColor] = useState(current?.color ?? 'cyan')
  const [icon, setIcon] = useState(current?.icon ?? 'Target')
  return <form className="form" onSubmit={async e => {
    e.preventDefault()
    const name = new FormData(e.currentTarget).get('name')
    if (await act(current ? 'categories/' + current.id : 'categories', current ? 'PATCH' : 'POST', { name, color, icon }, 'Category saved')) close()
  }}>
    <label>Category name<input autoFocus required name="name" maxLength={32} defaultValue={current?.name}/></label>
    <div className="colorPicker">{colors.map(c => <button key={c} type="button" className={c} title={c} aria-pressed={color === c}
      onClick={() => setColor(c)}>{color === c && <Check size={16}/>}</button>)}</div>
    <IconPicker color={color} icon={icon} setIcon={setIcon}/>
    <div className="actions"><button className="primary" disabled={busy}>Save category</button></div>
  </form>
}

function Detail({ goal: g, open, state, act, busy }: Props & { goal: Goal }) {
  const f = forecast(g, state.today)
  const update = (patch: object) => act('goals/' + g.id, 'PATCH', { ...patch, version:g.version })
  return <div className="detail">
    <div className="detailGoal"><Tile goal={g} state={state}/><div><small>{catOf(g, state).name}</small><h2>{g.title}</h2></div></div>
    <div className="inline"><Badge goal={g} today={state.today}/>
      <span className={f.pace === 'Overdue' ? 'late' : ''}>
        {g.due ? 'Due ' + formatDate(g.due) + (g.dueTime ? ' at ' + g.dueTime + ' ' + state.zone : '') : 'No deadline'}{!g.completedAt && f.left !== null && f.left < 0 && ' · ' + -f.left + 'd overdue'}</span>
    </div>
    {g.notes && <p className="notes">{g.notes}</p>}
    <div className={'detailProgress ' + catOf(g, state).color}>
      <h3>Progress <span>{f.percent}%</span></h3>
      <span className="bar"><i style={{width: f.percent + '%'}}/></span>
      <small>{number(g.progress)} of {units(g.target, g.unit)}</small>
    </div>
    {g.steps.length ? <div className="steps">{g.steps.map(s => <div key={s.id} className="inline">
      <Checkbox checked={!!s.completedAt} label={s.text} toggle={() => update({stepId:s.id, stepDone:!s.completedAt})}/>
      <div><span>{s.text}</span>{s.completedAt && <small>{formatTime(s.completedAt, state.zone)}</small>}</div>
    </div>)}</div> : !g.completedAt && <form className="update" onSubmit={e => {
      e.preventDefault()
      update({ progress: Number(new FormData(e.currentTarget).get('value')) })
    }}>
      <label>Current total ({g.unit})<input key={g.version} name="value" type="number" required step="any" min="0" max={g.target} defaultValue={g.progress}/></label>
      <button className="secondary" disabled={busy}>Update progress</button>
    </form>}
    {g.completedAt ? <div className="success"><Check size={18}/>Completed {formatTime(g.completedAt, state.zone)}</div> :
      <section className="forecast">
        <h3>Pace & prediction</h3>
        <dl>
          <dt>Started</dt><dd>{formatDate(g.started)}</dd>
          <dt>Average per day</dt><dd>{units(f.rate, g.unit, true)}</dd>
          {f.required !== null && <><dt>Needed per day</dt><dd>{units(f.required, g.unit, true)}</dd></>}
          <dt>Estimated finish</dt><dd>{f.projected ? formatDate(f.projected) : g.progress ? 'Beyond range' : 'Log progress first'}</dd>
        </dl>
        <small>Estimated from average daily progress since the start date.</small>
      </section>}
    <div className="actions">
      <button className="iconBtn danger" aria-label="Delete goal" onClick={() => open({kind:'delete', goal:g})}><Trash2 size={18}/></button>
      <button className="secondary" onClick={() => open({kind:'edit', goal:g})}><Pencil size={15}/>Edit</button>
      <button className="primary" disabled={busy} onClick={() => update({completed: !g.completedAt})}>{g.completedAt ? 'Reopen goal' : 'Mark complete'}</button>
    </div>
    <h3>Activity</h3>
    {[...g.history].reverse().map((h, i) => <div key={i} className="event">
      <span>{h.action}<small>{formatTime(h.at, state.zone)}</small></span>{number(h.value)} / {number(h.target)}
    </div>)}
  </div>
}

function Connection() {
  const [token, setToken] = useState('')
  const [confirm, ask] = useState(false)
  const [msg, setMsg] = useState('')
  const endpoint = location.origin + '/mcp' + (workspaceId==='main'?'':'/'+workspaceId)
  async function load(rotate = false) {
    const data = await api('token', rotate ? 'POST' : 'GET', rotate ? {} : undefined)
    setToken(data.token)
    return data.token
  }
  async function run(action: () => Promise<void>) {
    setMsg('')
    try { await action() } catch (e) { setMsg(e instanceof Error ? e.message : 'Please try again.') }
  }
  return <div className="form">
    <p>Connect an agent using Streamable HTTP. A token grants read and write access to all goals. Only share it with trusted clients.</p>
    <label>Server URL<input readOnly value={endpoint} onFocus={e => e.target.select()}/></label>
    <div className="tokenLine"><label>Bearer token<input type={token ? 'text' : 'password'} value={token || '************'} readOnly onFocus={e => e.target.select()}/></label>
      <button className="secondary" aria-label={token ? 'Hide token' : 'Show token'} onClick={() => run(async () => {if (token) setToken(''); else await load()})}>{token ? <EyeOff size={17}/> : <Eye size={17}/>}</button>
      <button className="secondary" aria-label="Copy token" onClick={() => run(async () => {
        const value = token || (await api('token')).token
        await navigator.clipboard.writeText(value); setMsg('Token copied')
      })}><Copy size={17}/></button>
    </div>
    <small>Set the Authorization header to <code>Bearer &lt;token&gt;</code>. Available tools include list_goals, get_goal, create_goal and update_goal.</small>
    {msg && <p role="status">{msg}</p>}
    {confirm ? <><p>Rotating the token disconnects existing clients.</p>
      <div className="actions"><button className="secondary" onClick={() => ask(false)}>Cancel</button>
        <button className="primary destructive" onClick={() => run(async () => { await load(true); ask(false); setMsg('New token generated') })}>Rotate token</button></div></>
      : <button className="link" onClick={() => ask(true)}><RefreshCw size={15}/>Rotate token</button>}
  </div>
}

function Settings({ state, act, close, busy, open }: Props) {
  const [confirm, setConfirm] = useState(false)
  const count = state.goals.filter(g => g.sample).length
  function download() {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ today:state.today, zone:state.zone, goals:state.goals, categories:state.categories }, null, 2)], { type:'application/json' }))
    a.download = 'pacepine-' + state.today + '.json'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  return <div className="form">
    <h3>{state.workspace}</h3>
    <label>Workspace link<input readOnly value={location.origin+'/w/'+workspaceId} onFocus={e=>e.target.select()}/></label>
    <a className="link" href="/login">Open another workspace</a>
    <p>Deadlines and timestamps use {state.zone}. Change the TZ setting in Docker Compose to use another time zone.</p>
    <button className="secondary" onClick={download}><Download size={16}/>Export goals as JSON</button>
    {state.user.role === 'admin' && !!count && <><h3>Sample data</h3>
      <p>Remove the {count} sample goals and any changes to them. Goals you created will stay.</p>
      {confirm ? <div className="actions"><button className="secondary" onClick={() => setConfirm(false)}>Cancel</button>
        <button className="primary destructive" disabled={busy} onClick={async () => {
          if (await act('samples', 'DELETE', {}, 'Sample goals removed')) close()
        }}>Permanently remove samples</button></div> :
        <button className="secondary danger" onClick={() => setConfirm(true)}>Remove sample goals</button>}</>}
    <button className="secondary" onClick={() => open({kind:'profile'})}><UserRound size={16}/>My account</button>
  </div>
}

export function Panels(props: Props) {
  const { panel, close, state, error, act, busy } = props
  const g = 'goal' in panel ? panel.goal : undefined
  const title = {
    new:'New goal', edit:'Edit goal', delete:'Delete goal?', detail:'Goal details',
    category: panel.kind === 'category' && panel.category ? 'Edit category' : 'New category',
    profile:'My account', accounts:'Manage accounts', settings:'Settings', mcp:'MCP server', pace:'How progress and pace work'
  }[panel.kind]
  return <Modal title={title} close={close} error={error} drawer={panel.kind === 'detail'}>
    {(panel.kind === 'new' || panel.kind === 'edit') && <Editor {...props} goal={g}/>}
    {panel.kind === 'detail' && g && <Detail {...props} goal={state.goals.find(item => item.id === g.id) ?? g}/>}
    {panel.kind === 'category' && <CategoryEditor {...props}/>}
    {panel.kind === 'settings' && <Settings {...props}/>}
    {panel.kind === 'profile' && <Profile user={state.user} open={props.open}/>}
    {panel.kind === 'accounts' && state.user.role === 'admin' && <ManageAccounts user={state.user}/>}
    {panel.kind === 'mcp' && state.user.role === 'admin' && <Connection/>}
    {panel.kind === 'pace' && <div className="form">
      <p>Overall progress averages the percentages of all goals, including completed ones. The change compares that average with seven days ago.</p>
      <p>Pacepine divides progress by days since the start date, counting at least one day. The estimate assumes that pace continues. Each milestone has equal weight.</p>
      <p><strong>On track</strong> means the estimated finish is on or before the deadline. <strong>At risk</strong> means a later finish, or no progress after two days or by the due date.</p>
      <p><strong>Overdue</strong> means the deadline has passed. <strong>Unrated</strong> goals have no deadline or need more progress data.</p>
    </div>}
    {panel.kind === 'delete' && g && <div className="form">
      <p>“{g.title}” and its progress history will be permanently deleted.</p>
      <div className="actions"><button className="secondary" onClick={close}>Cancel</button>
        <button className="primary destructive" disabled={busy} onClick={async () => {
          if (await act('goals/' + g.id, 'DELETE', {version:g.version}, 'Goal deleted')) close()
        }}>Delete goal</button></div>
    </div>}
  </Modal>
}
