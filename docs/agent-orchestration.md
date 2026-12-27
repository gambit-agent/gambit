# Agent orchestration review

## What happens during a swarm

The interactive, headless and ACP paths share the same [swarm preparation](../src/agents/swarm.ts). The coordinator checks that `runAgents` is enabled and submits three explorer assignments through the tool executor. The conversation stores the batch as a tool call with its results, so a resumed session can replay the evidence. The coordinator then takes its normal model turn. The three assignments cover behavior, possible changes and verification. They use the selected model and receive the issue text and expanded file mentions.

Explorers can read and search, also on the web. The previous explorer policy included slash commands, which can expand embedded shell directives. That route is now closed. Tools of MCP servers go to the default agent, workers and custom agents that allow them, never to explorers. Each level of delegation intersects the role's tools with the caller's visible tools. With `--allowed-tools runAgents,read,grep,write`, the explorers receive only `read` and `grep`.

[Custom agents](../README.md#custom-agents) go through the same steps. Their files are parsed in [agent-files.ts](../src/agents/agent-files.ts), where a limit that cannot be enforced removes the tool rather than being ignored. Command rules such as `Bash(git diff:*)` also apply to anything the agent delegates. Model precedence is the workflow call's `model`, then the agent file, then the caller's model.

With `--agent`, the [session agent](../src/agents/session-agent.ts) narrows the main conversation in the same way. The conversation controls (`askUserQuestion`, `enterPlanMode`, `exitPlanMode`, `updateTodos`) always stay; tools outside the delegated set follow the definition's `otherTools` rule, so a custom agent with a `tools` list gets only the `mcp__…` entries it names (or `*` for all), and a read-only definition gets none. Delegated agents get the plain base prompt, not the session agent's instructions, and at most its tools.

## Running work concurrently

| Mechanism | When to use it | How results arrive |
| --- | --- | --- |
| `/swarm <issue>` | A user requests parallel investigation | The coordinator receives the three reports before its first model step |
| `spawnAgent` | One independent assignment | Foreground output or a background task ID |
| `runAgents` | Several independent assignments | Ordered reports or an ordered list of background IDs |
| `startTeam` | Parts that depend on each other or need discussion | One report when the team is done, and messages of members in between |
| `workflow` | Data-dependent calls, branching or aggregation | A script returns the selected evidence and a run summary |

A batch admits four agents by default. A queued task can be cancelled before it obtains a slot. A foreground batch follows the caller's signal. Background work has its own controller so a later turn can collect the results. A failed launch cancels siblings already submitted. A failed agent appears in the completed batch alongside successful results.

Use `Ctrl+B` to inspect activity. Task tools in a conversation filter on its session ID. A wait in `any` mode returns the terminal subset, including failures and cancellations. Remove those IDs before waiting on the remainder.

## Teams

[Team](../src/teams/team.ts) holds the members, the tasks and the rules for who gets what; it knows nothing about agents. [TeamRunner](../src/teams/team-runner.ts) starts the members as ordinary background agents and connects the two.

- **Tasks are handed out.** A member gets its next task with the answer to completing one, or when it ends its turn: first those meant for it, then the first free one. A task is free when everything it depends on is completed. New tasks can only depend on earlier ones, so there are no circles.
- **Waiting costs nothing.** A member without work stays in `waitForWork` between two rounds of its [runner](../src/agents/agent-runner.ts), with its mailbox open. A task or a message wakes it. It counts as working from the moment the message is accepted, or the team could end while an answer is on its way.
- **Tasks are not lost.** What a member gives back, or held when it failed or was stopped, goes to the others with the reason. The same member does not get it again by itself. A member that ends its turn with a task in hand is reminded once.
- **The end.** A team is over when all members wait, no background job of theirs is running, and whoever still holds a task has had a last call. Open tasks are named in the report. The members' own results are not reported one by one.
- **Limits.** One team per conversation, two to eight members, 60 tasks, and 30 messages per member so that two agents cannot talk forever. Agents cannot start teams. Teams end with the process and are not resumed.

Unlike other agents, members can write to agents they did not start. The conversation put them together, and a message says who it is from and that it allows nothing. Still, a read-only member can ask a more capable one to do something, so do not mix members you would not let talk.

## Messages and reports

Each working agent has a [mailbox](../src/agents/agent-mailbox.ts) that it reads between steps. A message that arrives after its last step starts another round. The mailbox closes in the same moment it is found empty, so a message is either read or refused, and a refused one resumes the agent instead.

When a run ends, however it ends, its context is saved as `messages.json` next to its transcript. Resuming reopens the same task with the current definition, permissions and tool policy and the new message as prompt, but on the original model. Reopening is atomic in the task store, so two windows cannot resume the same agent.

Outside a team, an agent can only message agents it started. Otherwise a read-only agent could have a more capable one act for it. The main conversation can message any agent in it.

A background result goes to the agent that started the work if that agent is still working, and to the conversation otherwise. Nothing is reported while someone waits for the task with `waitForTasks`. In the conversation a report is written to the transcript at once, and [AgentReports](../src/conversation/agent-reports.ts) tracks what the model has not seen: a running turn takes it at its next step, and the TUI starts a turn when idle.

## Loops

A loop decides when a conversation goes on, and nothing else. [LoopRunner](../src/loops/loop-runner.ts) has the clock; the rest is what background work already uses:

- **It is a task.** Kind `loop`, in the background, with its state in the task's metadata. So the sidebar, Ctrl+B, `listTasks`, `cancelTask`, the list of running work in each message and the summary after compaction know it without special code. There is no second list of schedules.
- **Its runs are idle turns.** [useIdleTurn](../src/repl/hooks/useIdleTurn.ts) starts a turn when the conversation is idle: for reports first, then for a loop that is due. The user's queue comes before both. After an interruption both wait for the user; after a failed turn, such as a lost connection, only the reports do.
- **A run is a message.** It goes the way of a typed one (`prepareLoopRun` in [turn-input.ts](../src/app/turn-input.ts)), so commands and hooks work. A hidden note says that a schedule sent it, and `sentBy` labels it in the conversation.
- **The check** runs with the light process runner of hooks. It is allowed like a `bash` call when the loop is made, and `deny` rules and Plan mode are looked at again each time. The model is woken when the output changed, or once when the check fails three times in a row.
- **Who wrote the prompt matters.** The user's works as if typed. One from the model cannot mention files with `@`, which would count as the user's permission to read them, and can only be a command that starts work, never one such as `/permissions`.
- **Going on.** The state has `isOpen` until the loop has ended for good. Leaving the conversation or Gambit cancels the task but leaves it open, and opening the conversation takes it up again. The task store lets only one of two windows do that.

For something that ends by itself, such as a build, a background command is better than a loop: it reports when it ends.

## Staying available

A turn reads new messages between steps, so a tool that waits for something would hold them up. Tools that can wait long (`bash`, `workflow`, `spawnAgent`, `runAgents`, `sendMessage`, `waitForTasks`, `webFetch`, `webSearch`) take `onInterrupt` from the tool context, which comes from an [InterruptSource](../src/lib/interrupts.ts). When a message arrives, the wait ends and the work is detached: it no longer follows the turn's abort signal, and it is reported when it ends. A new tool that can wait long should do the same.

A message also ends a step in which the model has only been thinking: the [stream runner](../src/lib/streaming/model-stream-runner.ts) drops it and starts again from the same context plus the message. Once text or a tool call has begun, the step is finished. A message the turn cannot take, such as a command, does not drop a thought.

The user can write to an agent from its view. The message goes to its mailbox like any other, or resumes it with the prompt and limits a turn would give it. Its report quotes the user's messages, so that the conversation that started it understands the result.

- In the main conversation the source is the [steering bridge](../src/conversation/steering.ts), told by the user's queued messages.
- In an agent it is the agent's mailbox. `sendMessage` and a message from the user or the lead interrupt; reports and teammate messages wait until it looks.

A job decides whether to report just before it saves its result (`beginFinishing` in the [task runtime](../src/tasks/task-runtime.ts)). From then on it cannot be detached, and the caller waits the last moment for it. So a result is either returned or reported, never both or neither. A message the turn could not take, such as one with an image, interrupts the current step only; otherwise the turn could never wait again.

All kinds of jobs report through one function in `bootstrap.ts`: to the agent that started the job if it is still working, otherwise to the conversation. Cancelled jobs are not reported; a command that timed out is, when nobody is waiting for it.

## Performance measurements

Run `bun run bench:tasks`. The fixture uses an isolated data root, 500 historical records, eight active tasks and ten rounds of eight concurrent updates per sample. Each sample checks that all 508 tasks and all eight final progress values survived. Times below are five local samples in milliseconds on Windows with Bun 1.4.2.

| Implementation | Samples | Median | Decision |
| --- | --- | ---: | --- |
| Re-read, rewrite, reload and sort for each update | 582.2, 488.1, 450.5, 465.9, 454.9 | 465.9 | Baseline |
| Batch updates and merge changed rows in memory | 57.7, 59.5, 59.7, 59.3, 54.4 | 59.3 | Replaced to simplify snapshot consistency |
| Batch updates and publish the committed records | 74.2, 59.5, 66.8, 66.9, 61.9 | 66.8 | Kept |

The final median is about 7 times faster for this workload. The test suite checks the number of notifications per batch of updates to avoid machine-dependent timing failures. These figures measure task persistence and notification overhead. Model latency and network time are outside the benchmark.

## Verification and limits

- `bun run release:check` runs the type check, lint, tests, compilation and smoke checks. The compiled CLI talks to a loopback provider fixture. The fixture checks tool visibility, three explorer responses, a programmatic read and final synthesis. It does not assess live model quality.
- Workers share the checkout unless they are started with `isolation: 'worktree'`. Without it, assign disjoint paths. An isolated agent works in `~/.gambit/worktrees/<repo>-<id>` on its own branch, created from the last commit; uncommitted changes and ignored files are not there. An unchanged worktree is removed. Otherwise it stays, and the agent's result lists the changed files and the commands to review, apply and remove it. The coordinator still has to integrate and test the changes.
- Concurrency is bounded per batch or workflow. Nested batches do not share a global cost budget. Workflow token accounting estimates returned text, excluding provider input and reasoning costs.
- The JavaScript VM runs in the CLI process. Treat scripts as trusted code. Per-call permissions and the direct call limit do not provide OS isolation.
- Task persistence uses JSONL with an in-process mutation queue and a lock file shared between Gambit processes. Each task records the process running it, so starting another Gambit only cancels tasks whose process is gone. Background jobs do not resume after process exit.

## Design references

[OpenCode](https://github.com/anomalyco/opencode#agents) informed the split between investigation and implementation. [FreeHand](https://github.com/microsoft/FreeHand) illustrates keeping intermediate computation under model control. [Pi](https://github.com/earendil-works/pi) informed the focus on extensibility and consistent interactive and headless behavior. Gambit keeps a single permission and hook pipeline for workflow calls and ordinary tools.
