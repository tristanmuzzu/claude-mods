// Pure functions behind the pane: no `$`, so the tests can call them directly.

import type { Now, PlanItem, Repo, State } from '../types'

export const EMPTY: Now = { state: 'ready', at: 0, requests: [], outcome: '', plan: [], limits: [], repos: [], turn: null }

// Theme colours, so the words read on a light app and a dark one.
export const STATE: Record<State, { word: string; color: string }> = {
  ready: { word: 'Ready', color: 'inactive' },
  working: { word: 'Working', color: 'claude' },
  asking: { word: 'Needs your answer', color: 'warning' },
  background: { word: 'Waiting on background work', color: 'suggestion' },
  done: { word: 'Done', color: 'success' },
  question: { word: 'Your call', color: 'warning' },
  stopped: { word: 'Stopped', color: 'error' },
  error: { word: 'Ended early', color: 'error' },
}

/** "Working since 14:32": a fixed time, so nothing has to redraw to keep it right. */
export function stateLine(n: Now): string {
  const { word } = STATE[n.state]
  if (!n.at || n.state === 'ready') return word
  const isOver = n.state === 'done' || n.state === 'question' || n.state === 'stopped' || n.state === 'error'
  return `${word} ${isOver ? 'at' : 'since'} ${clock(n.at)}`
}

/** The one line that matters now: the step in progress, else what came of the request, else the request. */
export function headline(n: Now): string {
  const step = n.state === 'working' ? n.plan.find(p => p.status === 'in_progress')?.text : ''
  return step || n.outcome || n.requests[0]?.text || 'Waiting for your first request'
}

/** "Step 3 of 5" while one is under way, else how many are done. */
export function planLine(plan: PlanItem[]): string {
  if (!plan.length) return ''
  const at = plan.findIndex(p => p.status === 'in_progress')
  if (at >= 0) return `Step ${at + 1} of ${plan.length}`
  const done = plan.filter(p => p.status === 'completed').length
  return done === plan.length ? `All ${done} steps done` : `${done} of ${plan.length} steps done`
}

export type Ring = { label: string; percent: number; sub: string }

/** 5 hours and week, each only once its figure is known. */
export function rings(n: Now, today = Date.now()): Ring[] {
  const out: Ring[] = []
  for (const [kind, label] of [['five_hour', '5 hours'], ['seven_day', 'Week']] as const) {
    const l = n.limits.find(x => x.kind === kind)
    if (l) out.push({ label, percent: l.percent, sub: resets(l.resetsAt, today) })
  }
  return out
}

/** "resets 17:20" today, "resets Thu 21:00" on another day. */
export function resets(at: string | null, today: number): string {
  const t = at ? new Date(at) : null
  if (!t || Number.isNaN(t.getTime())) return ''
  const day = t.toDateString() === new Date(today).toDateString() ? '' : `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][t.getDay()]} `
  return `resets ${day}${clock(t.getTime())}`
}

export const RING = 62

/** One still ring. Blue, amber from 75%, red from 90%. Nothing in it moves, so it is painted once. */
export function ringSvg(percent: number): string {
  const around = 2 * Math.PI * 27
  const color = percent >= 90 ? '#E24B4A' : percent >= 75 ? '#D6901F' : '#378ADD'
  const circle = `cx="31" cy="31" r="27" fill="none" stroke-width="5"`
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${RING}" height="${RING}" viewBox="0 0 62 62">` +
    `<style>text{fill:#1f1f1f}@media (prefers-color-scheme:dark){text{fill:#ececec}}</style>` +
    `<circle ${circle} stroke="#8d939c" stroke-opacity="0.22"/>` +
    (percent > 0 ? `<circle ${circle} stroke="${color}" stroke-dasharray="${((around * Math.min(100, percent)) / 100).toFixed(1)} ${around.toFixed(1)}" transform="rotate(-90 31 31)"/>` : '') +
    `<text x="31" y="36" text-anchor="middle" font-family="system-ui, 'Segoe UI', sans-serif" font-size="14" font-weight="600">${percent}%</text></svg>`
  )
}

/** What is not in git yet, or '' when everything is pushed. */
export function repoLine(r: Repo): string {
  return [r.files ? `${r.files} ${r.files === 1 ? 'file' : 'files'}` : '', r.ahead ? `${r.ahead} to push` : ''].filter(Boolean).join(', ')
}

/** `git status --porcelain=v1 -b` as the two counts the pane shows. */
export function parseStatus(out: string): { files: number; ahead: number } {
  const lines = out.split('\n').filter(Boolean)
  const head = lines[0]?.startsWith('## ') ? lines[0] : ''
  return { files: lines.length - (head ? 1 : 0), ahead: Number(/\[ahead (\d+)/.exec(head)?.[1] ?? 0) }
}

/** One task-list call: a fresh list, or steps moving on the one there is. */
export function applyPlan(plan: PlanItem[], a: Record<string, unknown>): PlanItem[] {
  let next = plan
  if (Array.isArray(a.items)) {
    next = (a.items as Record<string, unknown>[])
      .map(x => ({ text: clip(str(x.content), 120), status: status(x.status) }))
      .filter(x => x.text)
  }
  if (a.advance === true) {
    const i = next.findIndex(x => x.status === 'in_progress')
    const j = next.findIndex((x, k) => k > i && x.status === 'pending')
    next = next.map((x, k) => (k === i ? { ...x, status: 'completed' } : k === j ? { ...x, status: 'in_progress' } : x))
  }
  if (Array.isArray(a.done)) {
    const done = new Set((a.done as unknown[]).map(Number))
    next = next.map((x, k) => (done.has(k + 1) ? { ...x, status: 'completed' } : x))
  }
  if (typeof a.start === 'number') {
    const at = a.start - 1
    next = next.map((x, k) => (k === at ? { ...x, status: 'in_progress' } : x.status === 'in_progress' ? { ...x, status: 'pending' } : x))
  }
  return next
}

function status(v: unknown): PlanItem['status'] {
  return v === 'completed' || v === 'in_progress' ? v : 'pending'
}

/** The first paragraph of an answer as one plain line. */
export function saidOf(answer: string): string {
  const first = answer
    .replace(/```[\s\S]*?```/g, ' ')
    .split(/\n\s*\n/)
    .map(p => p.replace(/[*_`#>]+/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim())
    .find(Boolean)
  return clip(first ?? '', 160)
}

/** A prompt as you typed it, or '' for one the app or a tool sent. */
export function typed(s: string): string {
  const t = s
    .replace(/<(system-reminder|ide_[a-z_]+|local-command-[a-z]+|command-[a-z]+)\b[^>]*>[\s\S]*?(<\/\1>|$)/g, ' ')
    .replace(/<\/?pasted_content[^>]*>/g, ' ')
  return /^\s*<[a-z][\w-]*[\s>]/.test(t) ? '' : clip(t, 160)
}

/** A Windows path (`c:\x\y`) as git spells it (`C:/x/y`); any other path as it is. */
export function slash(path: string): string {
  if (!/^(?:[A-Za-z]:[\\/]|\\\\)/.test(path)) return path
  return path.replace(/\\/g, '/').replace(/^[a-z]:/, x => x.toUpperCase())
}

export function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

export function clip(s: string, n: number): string {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > n ? `${one.slice(0, n - 1).replace(/[\s.,;:…]+$/, '')}…` : one
}

export function clock(t: number): string {
  const d = new Date(t)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
