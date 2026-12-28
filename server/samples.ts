import { randomUUID } from 'node:crypto'
import { dateAfter, type Goal } from '../shared.ts'

export const initialCategories = [
  { id: 'work', name: 'Work', color: 'violet', icon: 'BriefcaseBusiness' },
  { id: 'health', name: 'Health', color: 'coral', icon: 'Dumbbell' },
  { id: 'learning', name: 'Learning', color: 'blue', icon: 'BookOpen' },
  { id: 'personal', name: 'Personal', color: 'amber', icon: 'Sun' },
  { id: 'finance', name: 'Finance', color: 'green', icon: 'Wallet' }
]

export function examples(today: string) {
  const stamp = (delta: number) => new Date(dateAfter(today, delta) + 'T12:00:00').toISOString()
  function make(title: string, categoryId: string, icon: string, progress: number, target: number,
                unit: string, age: number, due: number, prior: number, milestones: string[] = []): Goal {
    const done = progress === target
    const completedAt = done ? stamp(due - 1) : null
    return {
      title, categoryId, icon, progress, target, unit, completedAt, id: randomUUID(),
      notes: '', version: 1, sample: true, started: dateAfter(today, -age), due: dateAfter(today, due),
      steps: milestones.map((text, i) => ({
        text, id: randomUUID(), completedAt: i < progress ? stamp(i < prior ? -9 : -1) : null
      })),
      history: [
        { at: stamp(-age), value: 0, target, action: 'Created' },
        { at: stamp(Math.min(-9, due - 2)), value: prior, target, action: 'Progress updated' },
        { at: completedAt ?? stamp(-1), value: progress, target, action: done ? 'Completed' : 'Progress updated' }
      ]
    }
  }
  return [
    make('Launch portfolio website', 'work', 'PanelsTopLeft', 4, 5, 'milestones', 24, -2, 3,
      ['Choose featured projects', 'Design the homepage', 'Write case studies', 'Test on mobile', 'Publish the site']),
    make('Run 50 kilometers', 'health', 'Footprints', 36, 50, 'km', 10, 5, 27),
    make('Complete Spanish course', 'learning', 'BookOpen', 18, 40, 'lessons', 16, 8, 14),
    make('Save for Japan trip', 'finance', 'PiggyBank', 2600, 4000, 'USD', 20, 14, 2200),
    make('Read 12 books', 'personal', 'LibraryBig', 4, 12, 'books', 19, 22, 3),
    make('Strength train 20 times', 'health', 'Dumbbell', 9, 20, 'sessions', 13, 25, 7),
    make('Learn landscape photography', 'personal', 'Camera', 5, 8, 'projects', 20, 32, 4),
    make('Build a design system', 'work', 'Palette', 30, 100, '%', 12, 40, 24),
    make('Start an emergency fund', 'finance', 'Wallet', 1000, 1000, 'USD', 28, -10, 750),
    make('Finish a 5K race', 'health', 'Footprints', 5, 5, 'km', 34, -9, 4),
    make('Organize travel photos', 'personal', 'Camera', 8, 8, 'albums', 30, -12, 6),
    make('Complete first aid training', 'learning', 'HeartPulse', 6, 6, 'classes', 25, -14, 4)
  ]
}
