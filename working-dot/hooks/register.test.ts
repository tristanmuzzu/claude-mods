import { expect, mock, test } from 'claude-code/testing'

import { hasPendingWork } from './register'

test('a subagent or workflow still running keeps the dot', () => {
  expect(hasPendingWork({ background_tasks: [{ id: 'a1', type: 'subagent', status: 'running', description: 'Review the diff' }] })).toBe(true)
  expect(hasPendingWork({ background_tasks: [{ id: 'w1', type: 'workflow', status: 'running', description: 'review-changes' }] })).toBe(true)
  expect(hasPendingWork({ background_tasks: [{ id: 'r1', type: 'remote_agent', status: 'running', description: 'Port the API' }] })).toBe(true)
})

test('a server, a wait loop, a CI watch or a monitor does not', () => {
  const tasks = [
    { id: 'b1', type: 'shell', status: 'running', description: 'Preview server', command: 'scripts/preview --port 8899' },
    { id: 'b2', type: 'shell', status: 'running', description: 'Wait for tests', command: 'until ! pgrep -f "pytest -q -x"; do sleep 2; done' },
    { id: 'b3', type: 'shell', status: 'running', description: 'Watch CI', command: 'gh run watch 47717743457 --exit-status' },
    { id: 'm1', type: 'monitor', status: 'running', description: 'live updates for artifact 1234' },
    { id: 'm2', type: 'MCP task', status: 'running', description: 'Render' },
  ]
  expect(hasPendingWork({ background_tasks: tasks })).toBe(false)
  expect(hasPendingWork({ background_tasks: [] })).toBe(false)
  expect(hasPendingWork({})).toBe(false)
})

test('a scheduled wakeup alone does not', () => {
  expect(hasPendingWork({ background_tasks: [], session_crons: [{ id: 'c1', recurring: false, schedule: '5 1 7 12 *', prompt: 'go on' }] } as any)).toBe(false)
})

test('a turn that ends with only a server running loses the dot; one waiting on a subagent keeps it', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  let title = 'Preview server'
  on('mcp.call', (_: unknown, e: any) => {
    if (e.tool === 'set_session_title') title = e.args?.title ?? e.arguments?.title ?? e.input?.title
    const text = e.tool === 'get_session' ? JSON.stringify({ title }) : 'ok'
    return { value: { isError: false, content: [{ type: 'text', text }] } }
  })
  on('turn.start', (_: unknown, e: any) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.turns', () => ({ value: 2 }))
  on('classic.Stop', () => ({}))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(2_000)

  const server = { id: 'b1', type: 'shell', status: 'running', description: 'Preview server', command: 'scripts/preview' }
  const helper = { id: 'a1', type: 'subagent', status: 'running', description: 'Review the diff' }

  // A turn that leaves a dev server running: the dot goes when it ends.
  await ($ as any).turn.start({ text: 'Start the preview', turnId: 't1' })
  await clock.advance(6_000)
  expect(title).toBe('🟢 Preview server')
  await ($ as any).classic.Stop({ stop_hook_active: false, background_tasks: [server], session_crons: [] })
  await ($ as any).turn.complete({ answer: '', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.advance(2_000)
  expect(title).toBe('Preview server')

  // A turn that hands work to a background subagent keeps it.
  await ($ as any).turn.start({ text: 'Review it', turnId: 't2' })
  await clock.advance(1_000)
  expect(title).toBe('🟢 Preview server')
  await ($ as any).classic.Stop({ stop_hook_active: false, background_tasks: [server, helper], session_crons: [] })
  await ($ as any).turn.complete({ answer: '', durationMs: 5, isAborted: false, turnId: 't2', reason: 'answer' })
  await clock.advance(2_000)
  expect(title).toBe('🟢 Preview server')
})
