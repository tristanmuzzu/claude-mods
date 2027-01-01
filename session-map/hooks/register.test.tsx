import { expect, test } from 'claude-code/testing'

import { applyPlan, EMPTY, headline, limitsLine, parseStatus, repoLine, saidOf, slash, stateLine, typed } from './model'

const PANE = {
  plugin: 'session-map',
  component: 'Pane',
  requestId: 'session-map',
  props: { title: 'Session map', isFocused: false, bodyColumns: 40, placement: 'dock', scroll: { offset: 0, bodyRows: 80 }, view: {} },
  surface: 'desktop',
} as const

// Nothing sits beneath the plugin: these hooks stand for the engine.
function engine(on: any, ran: string[][] = [], timers: string[] = []) {
  on('command.register', () => ({ value: { command: 'map' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('prompt.submit', (_: unknown, e: any) => ({ text: e.text }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('classic.Stop', () => ({}))
  on('clock.every', () => (timers.push('every'), { value: {} }))
  on('clock.after', () => ({ value: {} }))
  on('session.usage', () => ({
    value: {
      context: { tokens: 100_000, window: 1_000_000, breakdown: { isAutoCompactEnabled: true, autoCompactThreshold: 400_000 } },
      rateLimits: [{ kind: 'five_hour', percentUsed: 12.4 }, { kind: 'seven_day', percentUsed: 8 }],
    },
  }))
  on('process.run', (_: unknown, e: any) => {
    ran.push(e.argv)
    const stdout = e.argv.includes('rev-parse') ? 'C:/p/app\n' : '## main...origin/main [ahead 2]\n M a.ts\n?? b.ts\n'
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('tool.call', () => ({ result: {}, text: 'ok' }))
}

const start = ($: any) => $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
const end = ($: any, o: object = {}) => $.turn.complete({ answer: 'All good.\n\nMore.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer', ...o })
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

async function shown($: any): Promise<string> {
  const ui = await $.ui.mount(PANE)
  const all = (await ui.findAll({ type: 'Text' })).map((t: any) => t.text).join('\n')
  expect((await ui.findAll({ type: 'Svg' })).length).toBe(0)
  await ui.unmount()
  return all
}

test('a request from start to end, as plain text', async ($: any, on: any) => {
  const ran: string[][] = []
  engine(on, ran)
  await start($)
  expect(await shown($)).toContain('Ready')
  await $.prompt.submit({ text: 'Fix the map' })
  await $.turn.start({ text: 'Fix the map', turnId: 't1' })
  expect(await shown($)).toMatch(/Working since \d\d:\d\d\nFix the map/)
  await $.tool.call({ tool: 'mcp__ccd_turn__update_plan', items: [{ content: 'Read', status: 'completed' }, { content: 'Write it', status: 'in_progress' }] })
  const mid = await shown($)
  expect(mid).toContain('Write it')
  expect(mid).toContain('1 of 2 steps done')
  await $.tool.call({ tool: 'Edit', file_path: 'c:\\p\\app\\a.ts', old_string: 'a', new_string: 'b' })
  await $.tool.call({ tool: 'Edit', file_path: 'c:\\p\\app\\b.ts', old_string: 'a', new_string: 'b' })
  // Git waits for the end of the turn, then runs once for the folder and once for the project.
  expect(ran.length).toBe(0)
  await end($)
  await wait(100)
  const done = await shown($)
  expect(done).toMatch(/Done at \d\d:\d\d\nAll good\./)
  expect(done).toContain('app: 2 files not committed, 2 commits not pushed')
  expect(done).toContain('Context 25% · 5 hours 12% · Week 8%')
  expect(ran.length).toBe(2)
})

test('a nested turn ending does not end the work, and a stop says so', async ($: any, on: any) => {
  engine(on)
  await start($)
  await $.turn.start({ text: 'x', turnId: 't1' })
  await end($, { turnId: 'other' })
  expect(await shown($)).toContain('Working')
  await end($, { reason: 'aborted' })
  expect(await shown($)).toContain('Stopped')
})

test('a question left for you leads', async ($: any, on: any) => {
  engine(on)
  await start($)
  await $.turn.start({ text: 'x', turnId: 't1' })
  await $.tool.call({ tool: 'mcp__ccd_turn__wrap_up', recap: 'Built it.', ask: 'Ship it?' })
  await end($)
  expect(await shown($)).toMatch(/Your call at .*\nShip it\?/)
})

test('it sets no repeating timer', async ($: any, on: any) => {
  const timers: string[] = []
  engine(on, [], timers)
  await start($)
  await $.turn.start({ text: 'x', turnId: 't1' })
  await end($)
  await wait(50)
  expect(timers).toEqual([])
})

test('the pure parts', () => {
  expect(stateLine(EMPTY)).toBe('Ready')
  expect(headline(EMPTY)).toBe('Waiting for your first request')
  expect(limitsLine(EMPTY)).toBe('')
  expect(parseStatus('## main\n')).toEqual({ files: 0, ahead: 0 })
  expect(repoLine({ root: '', name: '', files: 0, ahead: 0 })).toBe('all saved')
  expect(repoLine({ root: '', name: '', files: 1, ahead: 1 })).toBe('1 file not committed, 1 commit not pushed')
  expect(slash('c:\\a\\b')).toBe('C:/a/b')
  expect(slash('/a\\b')).toBe('/a\\b')
  expect(saidOf('**Done.** See [it](http://x)\n\nmore')).toBe('Done. See it')
  expect(typed('<task-notification>x</task-notification>')).toBe('')
  expect(typed('<system-reminder>x</system-reminder>Hello')).toBe('Hello')
  const two = applyPlan([], { items: [{ content: 'a', status: 'in_progress' }, { content: 'b', status: 'pending' }] })
  expect(applyPlan(two, { advance: true }).map(p => p.status)).toEqual(['completed', 'in_progress'])
  expect(applyPlan(two, { done: [1], start: 2 }).map(p => p.status)).toEqual(['completed', 'in_progress'])
})
