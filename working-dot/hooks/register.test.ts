import { expect, test } from 'claude-code/testing'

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
