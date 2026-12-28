export type Category = { id: string; name: string; color: string; icon: string }
export type MiniGoal = { id:string; title:string }
export type Step = { miniGoalId?:string|null; id: string; text: string; completedAt: string | null }
export type Entry = { at: string; value: number; target: number; action: string }
export type Goal = {
  id: string; title: string; notes: string; categoryId: string; icon: string
  due: string | null; dueTime?: string | null; dueAt?: number | null; started: string; completedAt: string | null
  progress: number; target: number; unit: string; steps: Step[]; miniGoals?: MiniGoal[]; history: Entry[]
  version: number; sample: boolean
}
export type Workspace = { today: string; zone: string; goals: Goal[]; categories: Category[] }
export type Pace = 'Overdue' | 'At risk' | 'On track' | 'Unrated' | 'Completed'

export const colors = ['violet', 'coral', 'blue', 'amber', 'green', 'cyan', 'pink', 'slate']
export const icons = ['BriefcaseBusiness', 'Dumbbell', 'BookOpen', 'Sun', 'Wallet', 'PanelsTopLeft', 'Footprints', 'GraduationCap', 'PiggyBank', 'LibraryBig', 'Bike', 'Laptop', 'Camera', 'HeartPulse', 'Plane', 'Guitar', 'Mountain', 'Palette', 'Sprout', 'Target']
export const day = 86400000
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / day)
export function dateAfter(date: string, days: number) {
  return new Date(Date.parse(date) + days * day).toISOString().slice(0, 10)
}
export const percent = (g: Pick<Goal, 'progress' | 'target'>) => g.progress === g.target ? 100 : Math.min(99, Math.round(g.progress / g.target * 100))

export function compareDeadline(a:Goal,b:Goal) {
  return (a.due ?? 'Z').localeCompare(b.due ?? 'Z') || (a.dueTime ?? '24:00').localeCompare(b.dueTime ?? '24:00')
}

function expired(g:Goal,left:number) {
  return left < 0 || (left === 0 && g.dueAt != null && Date.now() >= g.dueAt)
}

export function forecast(g: Goal, today: string) {
  const elapsed = Math.max(1, daysBetween(g.started, today))
  const left = g.due ? daysBetween(today, g.due) : null
  const rate = g.progress / elapsed
  const remaining = g.target - g.progress
  const daysNeeded = rate ? Math.ceil(remaining / rate - 1e-9) : null
  const projected = daysNeeded !== null && daysNeeded <= daysBetween(today, '9999-12-31')
    ? dateAfter(today, daysNeeded) : null
  const required = left !== null && left >= 0 ? remaining / Math.max(1, left) : null
  let pace: Pace = 'Unrated'
  if (g.completedAt) pace = 'Completed'
  else if (left !== null) {
    if (expired(g,left)) pace = 'Overdue'
    else if (daysNeeded !== null) pace = daysNeeded <= left ? 'On track' : 'At risk'
    else if (left === 0 || daysBetween(g.started, today) >= 2) pace = 'At risk'
  }
  return { pace, rate, required:pace === 'Overdue' ? null : required, left, projected: g.completedAt ? null : projected, percent: percent(g) }
}

export function inView(g: Goal, view: string, today: string) {
  const left = g.due ? daysBetween(today, g.due) : null
  switch (view) {
    case 'overview': case 'active': return !g.completedAt
    case 'overdue': return !g.completedAt && left != null && expired(g,left)
    case 'upcoming': return !g.completedAt && left != null && !expired(g,left) && left <= 14
    case 'completed': return !!g.completedAt
    case 'all': return true
    default: return g.categoryId === view
  }
}

export const searchGuide = 'Combine text, "exact phrases", -exclusions, category:Work, status:active|completed|overdue|upcoming, pace:risk|on-track|unrated|overdue, due:today|tomorrow|week|none|YYYY-MM-DD, before:YYYY-MM-DD, after:YYYY-MM-DD. Upcoming is the next 14 days including today. Before and after are exclusive.'
export function matches(g: Goal, query: string, categories: Category[], today: string) {
  const category = categories.find(c => c.id === g.categoryId)?.name.toLowerCase() ?? ''
  const haystack = [g.title, g.notes, category, ...(g.miniGoals ?? []).map(m=>m.title), ...g.steps.map(s => s.text)].join(' ').toLowerCase()
  const tokens = query.toLowerCase().match(/(?:[^"\s]+|"[^"]*"?)+/g) ?? []
  return tokens.every(raw => {
    const negated = raw.startsWith('-')
    const token = raw.slice(negated ? 1 : 0).replaceAll('"', '')
    const split = token.indexOf(':')
    const key = split < 1 ? '' : token.slice(0, split)
    const value = token.slice(split + 1)
    function test() {
      switch (key) {
        case 'category': return category === value
        case 'status': return inView(g, value, today)
        case 'pace': {
          const pace = forecast(g, today).pace.toLowerCase().replace(' ', '-')
          return pace === (value === 'risk' ? 'at-risk' : value)
        }
        case 'due':
          if (value === 'none') return !g.due
          if (value === 'week') return !!g.due && g.due >= today && g.due < dateAfter(today, 7)
          return g.due === (value === 'today' ? today : value === 'tomorrow' ? dateAfter(today, 1) : value)
        case 'before': return !!g.due && g.due < value
        case 'after': return !!g.due && g.due > value
        default: return haystack.includes(token)
      }
    }
    return negated ? !test() : test()
  })
}

export type Role = 'member' | 'admin'
export type User = { id: string; username: string; role: Role }
export type Account = User & { disabled: boolean; temporaryUntil: number | null }
export type Session = { user: User | null; setup: boolean; needsKey: boolean; pending: boolean; providers: Provider[]; workspace:string; registration:boolean }

export const passwordHint = 'Use 8 or more characters with uppercase, lowercase, a number and a symbol.'
export const providers = { google:'Google', microsoft:'Microsoft', openai:'ChatGPT', claude:'Claude' }
export type Provider = keyof typeof providers
export type ProviderInfo = { provider: Provider; clientId: string; tenant: string; method: 'basic'|'post'|'none'; enabled: boolean; hasSecret: boolean }
export type Group = { slug: string; name: string; created: string; disabled: boolean }
export type GroupSummary = Group & { members: number; goals: number }
export type Security = { mfa: boolean; remaining: number; linked: Provider[]; providers: Provider[] }
