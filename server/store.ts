import { GoalCache } from './cache.ts'
import { type Database, openDatabase, schema, upsert } from './database.ts'
import { randomUUID, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { colors, icons, type Category, type Goal, type Step, type Workspace } from '../shared.ts'
import { examples, initialCategories } from './samples.ts'

export class AppError extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}

const title = z.string().trim().min(1).max(150)
const groupId = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/)
const step = z.strictObject({ miniGoalId:groupId.nullable().optional(), id: z.uuid().optional(), text: title, done: z.boolean().optional() })
const measure = z.number().min(0).max(1e12)
export const categoryInput = z.strictObject({
  name: z.string().trim().min(1).max(32).regex(/^[^"\n]+$/),
  icon: z.enum(icons), color: z.enum(colors)
})
export const goalInput = z.strictObject({
  title, categoryId: z.string().max(64).optional(), icon: z.enum(icons).optional(),
  notes: z.string().trim().max(6000).optional(), due: z.iso.date().nullable().optional(),
  dueTime: z.iso.time({precision:-1}).nullable().optional(),
  started: z.iso.date().optional(), target: measure.min(0.000001).optional(),
  progress: measure.optional(), unit: z.string().trim().min(1).max(24).optional(),
  miniGoals: z.array(z.strictObject({id:groupId,title})).max(100).optional(),
  steps: z.array(step).max(100).optional()
})
export const changes = goalInput.partial().extend({
  completed: z.boolean().optional(),
  stepId: z.uuid().optional(), stepDone: z.boolean().optional(),
  version: z.int().positive().optional()
})

function newToken() { return randomBytes(32).toString('hex') }

export class Store {
  db: Database
  constructor(path: string, seed: boolean, slug='main') {
    this.db = openDatabase(path,slug)
    schema(this.db, 'store', `
      PRAGMA journal_mode=WAL;
      PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS goals(id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `)
    if (!this.setting('categories')) {
      this.db.exec('BEGIN')
      try {
        this.set('categories', JSON.stringify(initialCategories))
        this.set('token', newToken())
        if (seed) examples(this.today()).forEach(g => this.save(g))
        this.db.exec('COMMIT')
      } catch (error) {
        this.db.exec('ROLLBACK')
        throw error
      }
    }
  }
  today() {
    const d = new Date()
    return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
  }
  private setting(key: string) {
    return this.db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value as string | undefined
  }
  private set(key: string, value: string) {
    upsert(this.db,'settings',key,value)
  }
  token() { return this.setting('token')! }
  rotate() { this.set('token', newToken()) }
  categories(): Category[] { return JSON.parse(this.setting('categories')!) }
  category(data: unknown, id?: string) {
    const list = this.categories()
    const input = categoryInput.parse(data)
    if (list.some(c => c.id !== id && c.name.toLowerCase() === input.name.toLowerCase()))
      throw new AppError('This category already exists.')
    if (id && !list.some(c => c.id === id)) throw new AppError('Category not found.', 404)
    const next = { ...input, id: id ?? randomUUID() }
    this.set('categories', JSON.stringify(id ? list.map(c => c.id === id ? next : c) : [...list, next]))
    return next
  }
  private cache=new GoalCache()
  async cachedState():Promise<Workspace> {
    return this.state(await this.cache.read(()=>this.goals()))
  }
  private goals():Goal[] {
    return this.db.prepare('SELECT data FROM goals').all().map(row => JSON.parse(String(row.data)))
  }
  state(goals=this.goals()): Workspace {
    return { today: this.today(), zone: Intl.DateTimeFormat().resolvedOptions().timeZone, goals, categories: this.categories() }
  }
  get(id: string): Goal {
    const row = this.db.prepare('SELECT data FROM goals WHERE id=?').get(id)
    if (!row) throw new AppError('Goal no longer exists.', 404)
    return JSON.parse(String(row.data))
  }
  private save(g: Goal) {
    upsert(this.db,'goals',g.id,JSON.stringify(g))
    this.cache.invalidate()
    return g
  }
  remove(id: string, version: number) {
    const goal = this.get(id)
    if (version !== goal.version) throw new AppError('Goal changed. Refresh and try again.', 409)
    this.db.prepare('DELETE FROM goals WHERE id=?').run(id)
    this.cache.invalidate()
  }
  clearExamples() {
    for(const goal of this.state().goals) if(goal.sample) this.remove(goal.id,goal.version)
  }
  write(data: unknown, id?: string) {
    const patch: z.infer<typeof changes> = id ? changes.parse(data) : goalInput.parse(data)
    const old = id ? this.get(id) : undefined
    if (patch.version !== undefined && patch.version !== old?.version)
      throw new AppError('Goal changed in another session. Reopen it to try again.', 409)
    const category = this.categories().find(c => c.id === (patch.categoryId ?? old?.categoryId ?? 'personal'))
    if (!category) throw new AppError('Unknown category.')
    const now = new Date().toISOString()
    const started = patch.started ?? old?.started ?? this.today()
    if (started > this.today()) throw new AppError('Start date cannot be in the future.')
    const due = patch.due !== undefined ? patch.due : old?.due ?? null
    const dueTime = patch.dueTime !== undefined ? patch.dueTime : due ? old?.dueTime ?? null : null
    if (dueTime && !due) throw new AppError('Choose a deadline date for the goal time.')
    const deadline = dueTime ? new Date(due + 'T' + dueTime) : null
    if (deadline && deadline.toTimeString().slice(0,5) !== dueTime)
      throw new AppError('This time is skipped by a clock change. Choose another time.')
    const history = old?.history ?? []
    const miniGoals = patch.miniGoals ?? (patch.steps?.length === 0 ? [] : old?.miniGoals ?? [])
    const groups = new Set(miniGoals.map(m=>m.id))
    if (groups.size !== miniGoals.length) throw new AppError('Duplicate mini-goal ID.')
    let steps: Step[] = old?.steps ?? []
    if (patch.steps) {
      const seen = new Set()
      steps = patch.steps.map(s => {
        const existing = old?.steps.find(item => item.id === s.id)
        if (s.id && (!existing || seen.has(s.id))) throw new AppError('Unknown or duplicate milestone.')
        seen.add(s.id)
        const done = s.done ?? !!existing?.completedAt
        const miniGoalId = s.miniGoalId === undefined ? existing?.miniGoalId ?? null : s.miniGoalId
        return { miniGoalId, id: s.id ?? randomUUID(), text: s.text, completedAt: done ? existing?.completedAt ?? now : null }
      })
    }
    if (miniGoals.length && !steps.length) throw new AppError('Add at least one milestone.')
    if (steps.some(s=>s.miniGoalId && !groups.has(s.miniGoalId))) throw new AppError('Unknown mini-goal. Move its milestones before removing it.')
    if (patch.stepId || patch.stepDone !== undefined) {
      const item = steps.find(s => s.id === patch.stepId)
      if (!item || patch.stepDone === undefined) throw new AppError('Give a valid milestone ID and completion state.')
      item.completedAt = patch.stepDone ? item.completedAt ?? now : null
    }
    let target = patch.target ?? old?.target ?? 100
    let progress = patch.progress ?? old?.progress ?? 0
    let unit = patch.unit ?? old?.unit ?? '%'
    if (steps.length) {
      if (patch.progress !== undefined || patch.target !== undefined || patch.unit !== undefined)
        throw new AppError('Milestones determine progress, target and unit for this goal.')
      target = steps.length
      if (patch.completed) steps.forEach(s => s.completedAt ??= now)
      if (patch.completed === false && steps.every(s => s.completedAt)) {
        // Reopen the steps completed in the final action, retaining earlier check-ins.
        steps.filter(s => s.completedAt === old?.completedAt).forEach(s => s.completedAt = null)
        if (steps.every(s => s.completedAt)) steps.at(-1)!.completedAt = null
      }
      progress = steps.filter(s => s.completedAt).length
      unit = 'milestones'
    } else {
      if (patch.completed) progress = target
      if (patch.completed === false && progress === target) {
        const previous = history.findLast(e => e.value < e.target)
        progress = previous && previous.value < target ? previous.value : 0
      }
      if (progress > target) throw new AppError('Progress cannot exceed the target.')
    }
    const completedAt = progress === target ? old?.completedAt ?? now : null
    if (!old || progress !== old.progress || target !== old.target || patch.stepId) {
      const action = completedAt ? 'Completed' : old?.completedAt ? 'Reopened' : !old ? 'Created' : 'Progress updated'
      history.push({ at: now, value: progress, target, action })
    }
    return this.save({
      id: id ?? randomUUID(), title: patch.title ?? old!.title, notes: patch.notes ?? old?.notes ?? '',
      categoryId: category.id, icon: patch.icon ?? old?.icon ?? category.icon,
      due, dueTime, dueAt: deadline?.getTime() ?? null,
      started, completedAt, steps, miniGoals, progress, target, unit, history,
      version: (old?.version ?? 0) + 1, sample: old?.sample ?? false
    })
  }
}
