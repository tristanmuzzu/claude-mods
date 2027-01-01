import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Now, PlanItem, Repo } from '../types'
import { applyPlan, clip, clock, EMPTY, headline, parseStatus, planLine, repoLine, RING, rings, ringSvg, saidOf, slash, STATE, stateLine, str, typed } from './model'

// The basics beside the chat, at next to no cost. The rules that keep it so:
//   - No timers and no polling. An idle chat runs none of this code.
//   - Nothing moves. The rings are still images: painted once, then left alone. One looping SVG
//     makes the app repaint at the screen's rate for as long as the pane is open.
//   - State changes only when a turn starts or ends, the task list moves, Claude asks you
//     something, or a minute of work has passed (then the next tool call refreshes the rings).
//   - Git runs once per project when a turn ends, never per tool call.
// The fuller map (0.8.1) broke all four, in every open chat at once.

const PANE = 'session-map'
const PLAN_TOOL = 'mcp__ccd_turn__update_plan'
const WRAP_TOOL = 'mcp__ccd_turn__wrap_up'
const EDITS = new Set(['Edit', 'Write', 'NotebookEdit'])
const MAX_REPOS = 4
const REQUESTS = 3
/** The rings are read again at most this often while Claude works. */
const USAGE_MS = 60_000

const now = atom({ plugin: 'session-map', key: 'now' } as const, EMPTY, { shape: 'now-2' })

/** Folders Claude edited in since the last look at git. */
const folders = new Set<string>()
/** The wrap-up's recap and question, until the turn ends. */
let wrap = { recap: '', ask: '' }
/** Background work still running when the main loop stopped. */
let running: string[] = []
/** When the rings were last read. */
let usageAt = 0

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    await $.command.register({ name: 'map', description: 'Open or close the session map pane' }).catch(() => undefined)
    void openPane($, false)
    // A restart in the middle of a turn leaves no turn running.
    await change($, n => (n.turn ? { ...n, state: 'stopped', turn: null, at: Date.now() } : n))
    await usage($)
    return result
  })

  on('command.run', { command: 'map' }, async $ => {
    if ((await $.ui.panes()).some(p => p.id === PANE && p.isShown && p.isPlaced)) {
      await $.ui.close({ id: PANE })
      return { text: 'Session map closed. /map opens it again.' }
    }
    const opened = await openPane($, true)
    return { text: opened.isPlaced ? 'Session map opened.' : `Session map is waiting for room: ${opened.reason}` }
  })

  on('prompt.submit', async ($, e, next) => {
    const text = e.isMeta || e.command ? '' : typed(e.text)
    if (text) await change($, n => ({ ...n, requests: [{ text, at: Date.now() }, ...n.requests].slice(0, REQUESTS), outcome: '', plan: [] }))
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      wrap = { recap: '', ask: '' }
      running = []
      await change($, n => ({ ...n, state: 'working', at: Date.now(), outcome: '', turn: e.turnId }))
    }
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const args = e as unknown as Record<string, unknown>
    if (e.agentId === undefined && Date.now() - usageAt > USAGE_MS) void usage($)
    if (e.tool === PLAN_TOOL) {
      const ran = await next(e)
      if (!ran.deny && !ran.isError) await change($, n => ({ ...n, plan: applyPlan(n.plan, args) }))
      return ran
    }
    if (e.tool === WRAP_TOOL) {
      wrap = { recap: clip(str(args.recap), 160), ask: clip(str(args.ask), 160) }
      return next(e)
    }
    if (e.tool === 'AskUserQuestion') {
      const q = Array.isArray(args.questions) ? (args.questions as Record<string, unknown>[])[0] : undefined
      await change($, n => ({ ...n, state: 'asking', at: Date.now(), outcome: clip(str(q?.question), 160) }))
      try {
        return await next(e)
      } finally {
        await change($, n => (n.state === 'asking' ? { ...n, state: 'working', at: Date.now(), outcome: '' } : n))
      }
    }
    if (EDITS.has(e.tool)) {
      const path = slash(str(args.file_path) || str(args.notebook_path))
      const end = path.lastIndexOf('/')
      if (end > 0) folders.add(path.slice(0, end))
    }
    return next(e)
  })

  // The main loop's Stop carries the work still in flight.
  on('classic.Stop', async (_, e, next) => {
    const stop = e as unknown as { agent_id?: string; background_tasks?: { description?: unknown }[] }
    if (!stop.agent_id) {
      // An artifact's live-updates watch stays open for the chat's life; it is not work.
      running = (stop.background_tasks ?? []).map(t => str(t.description) || 'Background work').filter(d => !d.startsWith('live updates for artifact '))
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      await change($, n => {
        // A turn nested in the main one ends without ending the work.
        if (n.turn && n.turn !== e.turnId) return n
        const end = { ...n, turn: null, at: Date.now() }
        if (e.reason === 'aborted') return { ...end, state: 'stopped', outcome: '' }
        if (e.reason !== 'answer') return { ...end, state: 'error', outcome: '' }
        if (wrap.ask) return { ...end, state: 'question', outcome: wrap.ask }
        if (running.length) return { ...end, state: 'background', outcome: running.length === 1 ? clip(running[0] ?? '', 160) : `${running.length} jobs running` }
        return { ...end, state: 'done', outcome: wrap.recap || saidOf(e.answer ?? '') }
      })
      // Behind the turn's end, never in its way.
      if ((await read($, now)).turn === null) void usage($).then(() => look($))
    }
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const els = $.ui.resolve(e)
    const { Box, Text } = els
    const Svg = e.surface !== 'terminal' && 'Svg' in els ? els.Svg : null
    const n = await read($, now)
    const plan = planLine(n.plan)
    const usage = rings(n)
    const unsaved = n.repos.filter(r => r.files || r.ahead)
    const isBusy = n.state === 'working' || n.state === 'asking'
    const row = (key: string, left: string, right: string, color?: string) => (
      <Box key={key} flexDirection="row" gap={1} justifyContent="space-between" alignItems="center">
        <Box flexShrink={1} minWidth={0}>
          <Text wrap="truncate-end">{left}</Text>
        </Box>
        <Box flexShrink={0}>
          {color ? <Text size="footnote" color={color}>{right}</Text> : <Text size="footnote" dimColor>{right}</Text>}
        </Box>
      </Box>
    )
    return (
      <Box flexDirection="column" gap={2} paddingY={1}>
        <Box flexDirection="column">
          <Text size="footnote" weight="semibold" color={STATE[n.state].color}>
            {stateLine(n)}
          </Text>
          <Text weight="semibold" wrap="wrap">
            {headline(n)}
          </Text>
          {plan ? (
            <Box flexDirection="column" paddingTop={1}>
              {Svg ? <Box flexDirection="row" gap={0.5}>{n.plan.map((p, i) => <Box key={`step:${i}`} width={`${Math.floor(100 / n.plan.length)}%`} flexGrow={1} flexShrink={1} height={0.3} backgroundColor={STEP[p.status]} />)}</Box> : null}
              <Text size="footnote" dimColor>
                {plan}
              </Text>
            </Box>
          ) : null}
        </Box>
        {usage.length ? (
          Svg ? (
            <Box flexDirection="row">
              {usage.map(u => (
                <Box key={u.label} flexDirection="column" alignItems="center" width={`${Math.floor(100 / usage.length)}%`}>
                  <Svg source={ringSvg(u.percent)} width={RING} height={RING} alt={`${u.label} ${u.percent}%`} />
                  <Text size="footnote" weight="medium">{u.label}</Text>
                  <Text size="caption" dimColor>{u.sub}</Text>
                </Box>
              ))}
            </Box>
          ) : (
            <Text dimColor>{usage.map(u => `${u.label} ${u.percent}%`).join(' · ')}</Text>
          )
        ) : null}
        {n.requests.length ? (
          <Box flexDirection="column">
            <Text size="footnote" weight="semibold">Your requests</Text>
            {n.requests.map((q, i) => (i === 0 && isBusy ? row(`q:${q.at}`, q.text, 'now', 'claude') : row(`q:${q.at}`, q.text, clock(q.at))))}
          </Box>
        ) : null}
        {n.repos.length ? (
          <Box flexDirection="column">
            <Text size="footnote" weight="semibold">{unsaved.length ? 'Not saved to git yet' : 'Saved to git'}</Text>
            {unsaved.length ? unsaved.map(r => row(r.root, r.name, repoLine(r))) : n.repos.map(r => row(r.root, r.name, 'all pushed', 'success'))}
          </Box>
        ) : null}
      </Box>
    )
  })
}

const STEP: Record<PlanItem['status'], string> = { completed: 'success', in_progress: 'claude', pending: 'promptBorder' }

/** Opens the pane and asks for a fresh drawing: a pane reopened with the same props gets none by itself. */
async function openPane($: EngineInterface, focus: boolean) {
  const opened = await $.ui.open({ id: PANE, title: 'Session map', ...(focus ? { focus: true } : {}) })
  $.ui.invalidate('ui.render')
  // Once more for a surface that seats the pane a moment after the open resolves.
  $.clock.after(400, () => $.ui.invalidate('ui.render'))
  return opened
}

async function change($: EngineInterface, fn: (n: Now) => Now) {
  try {
    await update($, now, fn)
  } catch {
    // The map is a view; it never gets in the way of the work.
  }
}

/** The plan limits; a reading that changes nothing redraws nothing. */
async function usage($: EngineInterface) {
  usageAt = Date.now()
  try {
    const u = await $.session.usage()
    const limits = (u.rateLimits ?? []).map(l => ({ kind: String(l.kind), percent: Math.round(l.percentUsed), resetsAt: l.resetsAt ?? null }))
    const was = await read($, now)
    if (limits.length && JSON.stringify(rings({ ...was, limits })) !== JSON.stringify(rings(was))) await change($, n => ({ ...n, limits }))
  } catch {
    // Shown again after the next turn.
  }
}

/** One `git status` for each project Claude edited in, once the turn is over. */
async function look($: EngineInterface) {
  const was = (await read($, now)).repos
  const roots = new Set(was.map(r => r.root))
  for (const dir of folders) {
    if ([...roots].some(r => dir === r || dir.startsWith(`${r}/`))) continue
    const top = (await git($, dir, ['rev-parse', '--show-toplevel']))?.trim()
    if (top) roots.add(top)
  }
  folders.clear()
  const repos: Repo[] = []
  for (const root of [...roots].slice(-MAX_REPOS)) {
    const out = await git($, root, ['status', '--porcelain=v1', '-b'])
    if (out !== null) repos.push({ root, name: root.slice(root.lastIndexOf('/') + 1), ...parseStatus(out) })
  }
  if (JSON.stringify(repos) !== JSON.stringify(was)) await change($, n => ({ ...n, repos }))
}

async function git($: EngineInterface, cwd: string, args: string[]): Promise<string | null> {
  try {
    const r = await $.process.run(['git', '--no-optional-locks', '-C', cwd, ...args], { timeoutMs: 8000 })
    return r.exitCode === 0 ? r.stdout : null
  } catch {
    return null
  }
}
