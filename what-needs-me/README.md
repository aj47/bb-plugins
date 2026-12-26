# What Needs Me

A **What needs me?** button on bb's New thread screen. One press starts a thread that works through everything waiting on you, three decisions at a time.

Type today's limits in the field beside it, such as "30 minutes, can't film". They go into the prompt and stay saved on every device until you change them. Press Enter in the field to start.

The thread uses the project, model and permissions picked in the composer. A message you had half-typed is put back after the thread starts.

On a phone the button sits just above the composer, because bb puts plugin sections below the whole Recent list there.

## Settings

- `today`: the same limits as the field beside the button.
- `prompt`: what the button sends. `{today}` is replaced with your limits, and its line is left out when there are none.

Restore the original prompt with `bb plugin config what-needs-me unset prompt`.

The default prompt uses the [kanban](../kanban) plugin's board and `bb kanban run`.

## Develop

```sh
npm install --include=dev
npm test
npm run typecheck
bb plugin build
```
