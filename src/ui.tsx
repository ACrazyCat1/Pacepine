import { useEffect, useRef, useState, type ReactNode } from 'react'
import { BriefcaseBusiness, Dumbbell, BookOpen, Sun, Wallet, PanelsTopLeft, Footprints, GraduationCap, PiggyBank, LibraryBig, Bike, Laptop, Camera, HeartPulse, Plane, Guitar, Mountain, Palette, Sprout, Target, X, Check, CircleCheck } from 'lucide-react'
import { forecast, type Category, type Goal, type User, type Workspace } from '../shared.ts'

export const glyphs = { BriefcaseBusiness, Dumbbell, BookOpen, Sun, Wallet, PanelsTopLeft, Footprints, GraduationCap, PiggyBank, LibraryBig, Bike, Laptop, Camera, HeartPulse, Plane, Guitar, Mountain, Palette, Sprout, Target }
export const system = location.pathname === '/admin'
export const workspaceId = location.pathname.match(/^\/w\/([a-z0-9-]+)$/)?.[1] || 'main'
const prefix = system ? '/api/system/' : workspaceId === 'main' ? '/api/' : '/api/w/' + workspaceId + '/'
export type State = Workspace & { user: User; workspace:string }
export type Panel = { kind: 'new' | 'profile' | 'accounts' | 'settings' | 'mcp' | 'pace' } | { kind: 'detail' | 'edit' | 'delete'; goal: Goal } | { kind: 'category'; category?: Category }
export type Action = (path: string, method: string, fields: unknown, message?: string) => Promise<boolean>
export const formatDate = (s: string, full = false) => new Date(s + 'T12:00:00').toLocaleDateString('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', weekday: full ? 'long' : undefined
})
export const formatTime = (s: string, zone: string) => new Date(s).toLocaleString('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: zone
})
export function number(n: number) {
  return n.toLocaleString('en-US', { maximumFractionDigits: 6 })
}
export function units(n: number, unit: string, rate = false) {
  const value = rate ? n.toLocaleString('en-US', { maximumSignificantDigits: 3 }) : number(n)
  const label = n === 1 && unit === 'milestones' ? 'milestone' : unit
  return value + (unit === '%' ? '' : ' ') + label
}
export const catOf = (g: Goal, state: Workspace) => state.categories.find(c => c.id === g.categoryId)!
export function Tile({ goal, state }: {goal: Goal; state: Workspace}) {
  const Icon = glyphs[goal.icon as keyof typeof glyphs] || Target
  return <span className={'tile ' + catOf(goal, state).color}><Icon size={21}/></span>
}

export function Badge({ goal, today }: {goal: Goal; today: string}) {
  const { pace, projected } = forecast(goal, today)
  return <span className="badge" data-pace={pace} title={projected ? 'Estimated finish ' + formatDate(projected) : undefined}>
    {pace === 'Completed' ? <CircleCheck size={14}/> : <i className="dot"/>}{pace}
  </span>
}

export function Checkbox({ checked, label, toggle }: {checked: boolean; label: string; toggle: () => void}) {
  return <button type="button" className="checkbox" role="checkbox" aria-checked={checked} aria-label={label}
    title={checked ? 'Reopen' : 'Mark complete'} onClick={toggle}><Check size={14} strokeWidth={3}/></button>
}

export function Popover({ label, trigger, children, className = '', buttonClass = 'iconBtn' }: {
  label: string; trigger: ReactNode; children: (close: () => void) => ReactNode; className?: string; buttonClass?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [open, set] = useState(false)
  const [above, setAbove] = useState(false)
  useEffect(() => {
    if (!open) return
    function click(e: Event) { if (!ref.current?.contains(e.target as Node)) set(false) }
    function key(e: KeyboardEvent) { if (e.key === 'Escape') set(false) }
    document.addEventListener('pointerdown', click)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', click); document.removeEventListener('keydown', key) }
  }, [open])
  return <div className={'popover ' + className} ref={ref}>
    <button type="button" className={buttonClass} title={label} aria-label={label} aria-expanded={open}
      onClick={e => { const rect = e.currentTarget.getBoundingClientRect(); setAbove(rect.bottom + 215 > innerHeight && rect.top > 220); set(!open) }}>{trigger}</button>
    {open && <div className={'menu' + (above ? ' above' : '')}>{children(() => set(false))}</div>}
  </div>
}

export function Modal({ title, close, children, error, drawer = false }: {
  title: string; close: () => void; children: ReactNode; error?: string; drawer?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { dialog.close(); document.body.style.overflow = previous }
  }, [])
  return <dialog className={drawer ? 'drawer' : ''} aria-label={title} ref={ref}
    onCancel={e => { e.preventDefault(); close() }}
    onClick={e => {
      if (e.target !== ref.current) return
      const rect = e.currentTarget.getBoundingClientRect()
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) close()
    }}>
    <div className="dialogTitle"><h2>{title}</h2><button className="iconBtn" aria-label="Close" onClick={close}><X size={20}/></button></div>
    {error && <p role="alert" className="error">{error}</p>}
    {children}
  </dialog>
}

export async function api(path: string, method = 'GET', fields?: unknown) {
  const response = await fetch(prefix + path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fields) })
  const data = await response.json()
  if ((response.status === 401 && path !== 'login') || (response.status === 423 && path !== 'session')) window.dispatchEvent(new Event('signedOut'))
  if (!response.ok) throw new Error(data.error || 'Request failed.')
  return data
}
