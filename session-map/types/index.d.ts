/** One step of the task list the app shows under Claude's message. */
export type PlanItem = { text: string; status: 'pending' | 'in_progress' | 'completed' }

export type State = 'ready' | 'working' | 'asking' | 'background' | 'done' | 'question' | 'stopped' | 'error'

/** One project Claude worked in, as git reported it when the last turn ended. */
export type Repo = { root: string; name: string; files: number; ahead: number }

/** A request you typed, and when. */
export type Request = { text: string; at: number }

/** A plan window: `five_hour` or `seven_day`, in percent, and when it starts over. */
export type Limit = { kind: string; percent: number; resetsAt: string | null }

/** Everything the pane shows. */
export type Now = {
  state: State
  /** When that state began. */
  at: number
  /** What you asked last, newest first; the pane shows three. */
  requests: Request[]
  /** What came of it, or what Claude waits on. */
  outcome: string
  plan: PlanItem[]
  limits: Limit[]
  repos: Repo[]
  /** The main loop's turn in progress, so a nested turn's end does not end it. */
  turn: string | null
}

declare module 'claude-code' {
  interface PluginState {
    'session-map': { now: Shaped<Now> }
  }
}
