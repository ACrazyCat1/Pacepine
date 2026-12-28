import { ArrowUpRight, ArrowDownRight, CalendarDays, Check, ChevronDown, CircleCheck, Ellipsis, Info, LayoutGrid, List, ListFilter, Pencil, Trash2, ArrowUpDown, Target } from 'lucide-react'
import { useState } from 'react'
import { compareDeadline, dateAfter, forecast, percent, type Goal, type Pace } from '../shared.ts'
import { Badge, catOf, Checkbox, formatDate, formatTime, number, Popover, Tile, type Panel, type State } from './ui.tsx'
import { Landscape } from './Landscape.tsx'

const paces: Pace[] = ['On track', 'At risk', 'Overdue', 'Unrated']
export const paceToken = (pace: string) => 'pace:' + pace.toLowerCase().replace(' ', '-')
export function Summary({ state, open, search }: { state: State; open: (p: Panel) => void; search: (q: string) => void }) {
  const { today, goals, zone } = state
  const total = goals.length
  const active = goals.filter(g => !g.completedAt)
  const average = (sum: number) => total ? Math.round(sum * 100 / total) : 0
  const current = average(goals.reduce((s, g) => s + g.progress / g.target, 0))
  const cutoff = dateAfter(today, -7)
  const dates = new Intl.DateTimeFormat('sv-SE', { timeZone: zone })
  const previous = average(goals.reduce((s, g) => {
    const entry = g.history.findLast(e => dates.format(new Date(e.at)) <= cutoff)
    return s + (entry ? entry.value / entry.target : 0)
  }, 0))
  const trend = current - previous
  let start = 0
  const groups = paces.map(name => {
    const count = active.filter(g => forecast(g, today).pace === name).length
    const part = active.length ? count * 100 / active.length : 0
    const data = { name, count, part, start }
    start += part
    return data
  }).filter(g => g.count || g.name !== 'Unrated')
  return <div className="summary">
    <section className="card overall">
      <Landscape/>
      <div className="summaryContent">
        <h2>Overall progress</h2>
        <div className="overallValue" title="Average progress across all goals">{current}%
          {!!trend && <span className={'trend' + (trend < 0 ? ' negative' : '')}
            title={`${Math.abs(trend)} percentage points ${trend > 0 ? 'up' : 'down'} in the last 7 days`}>
            {trend > 0 ? <ArrowUpRight/> : <ArrowDownRight/>}{trend > 0 ? '+' : ''}{trend} {Math.abs(trend) === 1 ? 'pt' : 'pts'}</span>}
        </div>
        <div className="completedCount"><strong>{total - active.length} of {total}</strong> goals completed</div>
      </div>
    </section>
    <section className="card pace">
      <div className="inline"><h2>Goal pace</h2>
        <button className="info" onClick={() => open({kind:'pace'})} aria-label="How pace works" title="How pace works"><Info size={16}/></button>
      </div>
      <div className="paceContent">
        <div className="donut">
          <svg viewBox="0 0 100 100" aria-hidden="true">
            {!active.length && <circle cx="50" cy="50" r="43" stroke="var(--border)" />}
            {groups.map(({name, part, start}) => part > 0 && <circle key={name} cx="50" cy="50" r="43" data-pace={name} stroke="var(--tone)"
              pathLength="100" strokeDasharray={`${part === 100 ? 100 : Math.max(.15, part - .85)} 100`} strokeDashoffset={-start}/>)}
          </svg>
          <div><b>{active.length}</b>Active</div>
        </div>
        <div className="legend">
          {groups.map(({name, count}) => <button key={name} data-pace={name} onClick={() => search(paceToken(name))}>
            <i className="dot"/>{name}<strong>{count}</strong></button>)}
        </div>
      </div>
    </section>
  </div>
}

type ListProps = {
  state: State; title: string; goals: Goal[]; open: (p: Panel) => void
  toggle: (g: Goal) => void; completed: boolean; overview: boolean
}
export function Goals({ state, goals, title, open, toggle, completed, overview }: ListProps) {
  const [grid, setGrid] = useState(() => localStorage.view === 'grid')
  const [sort, sortBy] = useState(completed ? 'Completion' : 'Deadline')
  const [filter, setFilter] = useState('')
  const sorted = goals.filter(g => !filter || forecast(g, state.today).pace === filter)
  sorted.sort((a, b) => {
    if (sort === 'Progress') return percent(b) - percent(a)
    if (sort === 'Name') return a.title.localeCompare(b.title)
    if (sort === 'Completion') return (b.completedAt || '').localeCompare(a.completedAt || '')
    if (sort === 'Newest') return b.history[0].at.localeCompare(a.history[0].at)
    return compareDeadline(a,b)
  })
  return <section className={'goals' + (overview ? '' : ' standalone')}>
    <div className="listToolbar">
      <div className="inline"><h2>{title}</h2><span className="count">{sorted.length}</span></div>
      <div className="controls">
        {!completed && <Popover label="Filter goals" buttonClass={'secondary compact' + (filter ? ' tinted' : '')}
          trigger={<><ListFilter size={16}/><span>{filter || 'Filter'}</span></>}>
          {close => ['', ...paces, ...(!overview ? ['Completed'] : [])].map(name =>
            <button key={name} onClick={() => { setFilter(name); close() }}>{name || 'All paces'}{filter === name && <Check/>}</button>)}
        </Popover>}
        <Popover label="Sort goals" buttonClass="secondary compact" trigger={<><ArrowUpDown size={15}/><span>{sort}</span><ChevronDown className="sortArrow" size={14}/></>}>
          {close => ['Deadline', 'Progress', 'Name', 'Newest', 'Completion'].map(name =>
            <button key={name} onClick={() => { sortBy(name); close() }}>{name}{sort === name && <Check/>}</button>)}
        </Popover>
        <div className="views">
          {[List, LayoutGrid].map((Icon, i) => <button key={i} aria-label={i ? 'Grid view' : 'List view'} aria-pressed={!!i === grid}
            onClick={() => { localStorage.view = i ? 'grid' : 'list'; setGrid(!!i) }}><Icon size={17}/></button>)}
        </div>
      </div>
    </div>
    {sorted.length ? <div className={grid ? 'grid' : 'card table'}>
      {!grid && <div className="columns tableHead"><span>Goal</span><span>Progress</span><span>{completed ? 'Completed on' : goals.some(g => g.completedAt) ? 'Deadline / finished' : 'Deadline'}</span><span>Pace</span><span/></div>}
      {sorted.map(g => {
        const pct = percent(g), cat = catOf(g, state)
        const late = forecast(g, state.today).pace === 'Overdue'
        const show = () => open({ kind: 'detail', goal: g })
        return <article key={g.id} className={'columns row ' + cat.color + (grid ? ' card' : '')}>
          <div className="primaryCell">
            <Checkbox checked={!!g.completedAt} label={g.title} toggle={() => toggle(g)}/>
            <button className="goalTitle" onClick={show}><Tile goal={g} state={state}/>
              <span><b title={g.title}>{g.title}</b><small>{cat.name}</small></span>
            </button>
          </div>
          <button className="progressCell" onClick={show} title={`Update progress · ${number(g.progress)} / ${number(g.target)} ${g.unit}`}>
            <span className="bar"><i style={{ width: pct + '%' }}/></span><span>{pct}%</span>
          </button>
          <button className={'dueCell' + (late ? ' late' : '')} onClick={show}>
            {g.completedAt ? <><CircleCheck size={15}/>{formatTime(g.completedAt, state.zone)}</> :
              <><CalendarDays size={15}/>{g.due ? <span>{formatDate(g.due)}{g.dueTime && <><br/>{g.dueTime}</>}</span> : 'No deadline'}</>}
          </button>
          <button className="badgeCell" onClick={show}><Badge goal={g} today={state.today}/></button>
          <Popover label={'Actions for ' + g.title} trigger={<Ellipsis size={19}/>}>
            {close => <>
              <button onClick={() => { close(); show() }}><Target/>View details</button>
              <button onClick={() => { close(); open({kind: 'edit', goal: g}) }}><Pencil/>Edit goal</button>
              <button className="danger" onClick={() => { close(); open({kind:'delete', goal: g}) }}><Trash2/>Delete goal</button>
            </>}
          </Popover>
        </article>
      })}
    </div> : <div className="empty card">
      <Target size={30}/><h3>{filter || !overview ? 'No matching goals' : 'No active goals'}</h3>
      {filter ? <button className="link" onClick={() => setFilter('')}>Clear filter</button> :
        <button className="link" onClick={() => open({kind:'new'})}>Create a goal</button>}
    </div>}
  </section>
}
