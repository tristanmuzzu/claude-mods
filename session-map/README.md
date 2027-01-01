# session-map

A side pane with the bare basics of one chat, as plain text:

- **Where it stands**: Working, Needs your answer, Waiting on background work,
  Your call, Done, Stopped or Ended early, and since when.
- **One line**: the step in progress, or what came of your last request.
- **Steps**: how many of the task list are done.
- **Projects**: for each project Claude edited in, how many files are not
  committed and how many commits are not pushed.
- **Limits**: context used before auto-compaction, the 5-hour limit and the
  weekly limit.

`/map` opens or closes it.

## Built to cost nothing

The pane has no repeating timers, polling, drawings or animation, and an idle chat runs none
of its code. It redraws when a turn starts or ends, the task list moves, or
Claude asks you something. Git runs when a turn ends, not per tool call.

Versions before 1.0.0 showed much more (an animated icon, a heartbeat of
steps, rings, a timeline, diffs, the other chats). On a laptop with two
screens, closing that pane took the desktop app from about 4 processor threads
to 0.7. The old map is in this repository's history at version 0.8.1.

## Privacy

Session map keeps what it reads on your computer. It collects nothing, has no
server and no analytics, makes no model calls and no network requests, and
writes no files.

- **Reads** your prompt, the task list, Claude's question or wrap-up, the
  start of its answer and the paths of files it edits, as they happen, and the
  chat's own usage figures. It changes none of them.
- **Runs** `git rev-parse` and `git status`, read-only, in up to four projects
  Claude edited in, when a turn ends.

## Install

In Claude Code:

```text
/plugin marketplace add tristanmuzzu/claude-mods
/plugin install session-map@tristan-mods
```

Then restart the app or start a new session. Source, tests and the other mods:
[github.com/tristanmuzzu/claude-mods](https://github.com/tristanmuzzu/claude-mods).

## License

MIT
