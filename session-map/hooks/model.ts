// Pure functions behind the pane: no `$`, so the tests can call them directly.

import type { Now, PlanItem, Repo, State } from '../types'

export const EMPTY: Now = { state: 'ready', at: 0, request: '', outcome: '', plan: [], context: null, limits: [], repos: [], turn: null }

export const STATE: Record<State, { word: string; color: string }> = {
  ready: { word: 'Ready', color: '#8d939c' },
  working: { word: 'Working', color: '#e07a52' },
  asking: { word: 'Needs your answer', color: '#f2c14e' },
  background: { word: 'Waiting on background work', color: '#38c9b4' },
  done: { word: 'Done', color: '#5fd27e' },
  question: { word: 'Your call', color: '#f2c14e' },
  stopped: { word: 'Stopped', color: '#ef6b5b' },
  error: { word: 'Ended early', color: '#ef6b5b' },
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
  return step || n.outcome || n.request || 'Waiting for your first request'
}

export function planLine(plan: PlanItem[]): string {
  return plan.length ? `${plan.filter(p => p.status === 'completed').length} of ${plan.length} steps done` : ''
}

const LIMIT: Record<string, string> = { five_hour: '5 hours', seven_day: 'Week' }

export function limitsLine(n: Now): string {
  return [
    n.context === null ? '' : `Context ${n.context}%`,
    ...n.limits.filter(l => LIMIT[l.kind]).map(l => `${LIMIT[l.kind]} ${l.percent}%`),
  ]
    .filter(Boolean)
    .join(' · ')
}

export function repoLine(r: Repo): string {
  const parts = [
    r.files ? `${r.files} ${r.files === 1 ? 'file' : 'files'} not committed` : '',
    r.ahead ? `${r.ahead} ${r.ahead === 1 ? 'commit' : 'commits'} not pushed` : '',
  ].filter(Boolean)
  return parts.join(', ') || 'all saved'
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
