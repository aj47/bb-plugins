# bb-plugins

Plugins for [bb](https://getbb.app), the agentic IDE.

| Plugin | What it does |
| --- | --- |
| [handoff](handoff) | Hand off from any message to a new thread on any agent, model or workspace, with a link back to that message. |
| [media](media) | Show local images, videos and audio inline in chat with a `::media{file="..."}` directive, and long-press any chat image on a phone to save it. |
| [open-in-chrome](open-in-chrome) | Open HTTP(S) links clicked in bb in Google Chrome instead of the in-app browser. |
| [open-in-finder](open-in-finder) | An Assets button and panel listing every file a thread shared, with Open, Quick Look, Reveal in Finder and one Finder folder for them all; `bb assets` for agents; clicked PDFs open in the default app; Finder as the workspace Open button default. |
| [grok-usage](grok-usage) | Show Grok Build / SuperGrok weekly quota in Settings → Usage limits. |
| [model-favorites](model-favorites) | Keep favorite agent models with nicknames, so the voice can start threads on "my fast model" or "my favorite". |
| [streamer-mode](streamer-mode) | Mask email addresses across the bb UI, including the usage menu, so they are safe to show on stream. |
| [suggested-next-steps](suggested-next-steps) | Agents end replies with two to four suggested follow-ups, shown as one-click buttons under the message. |
| [handsfree](handsfree) | Realtime voice button next to the composer mic: hands-free voice with a thread's agent on desktop, or screen-off in the bb voice Android app. |
| [kanban](kanban) | One board for all your work: cards with one-click actions that start threads, a `bb kanban` command for agents, and an optional agent that keeps cards in sync with threads. |
| [read-aloud](read-aloud) | Read agent replies aloud, per thread or one message at a time, on desktop and in the bb voice Android app. |
| [message-rail](message-rail) | Codex-style ticks beside the chat, one per user message: hover to preview, click or Mod+Alt+Up/Down to jump. |
| [recent-threads](recent-threads) | A sidebar thread list grouped by recent activity, with the latest message and one-click next steps, so Cmd+1…9 jump to your most recent threads. |
| [recall](recall) | Agents search all your past threads and saved notes, in every project, before work that has history. Adds `bb recall`. |
| [what-needs-me](what-needs-me) | A button on the New thread screen that starts a thread working through everything waiting on you, three decisions at a time. |

## Install

Each plugin is its own directory, indexed in `.bb/plugins.json`. Install one straight from this repository:

```sh
bb plugin install git:https://github.com/aj47/bb-plugins.git@main --plugin handoff
bb plugin install git:https://github.com/aj47/bb-plugins.git@main --plugin media
bb plugin install git:https://github.com/aj47/bb-plugins.git@main --plugin open-in-chrome
bb plugin install git:https://github.com/aj47/bb-plugins.git@main --plugin open-in-finder
bb plugin install git:https://github.com/aj47/bb-plugins.git@main --plugin grok-usage
bb plugin install git:https://github.com/aj47/bb-plugins.git@main --plugin handsfree
bb plugin install git:https://github.com/aj47/bb-plugins.git@main --plugin model-favorites
bb plugin install git:https://github.com/aj47/bb-plugins.git@main --plugin streamer-mode
bb plugin install git:https://github.com/aj47/bb-plugins.git@main --plugin suggested-next-steps
bb plugin install git:https://github.com/aj47/bb-plugins.git@main --plugin read-aloud
bb plugin install git:https://github.com/aj47/bb-plugins.git@main --plugin kanban
bb plugin install git:https://github.com/aj47/bb-plugins.git@main --plugin recent-threads
bb plugin install git:https://github.com/aj47/bb-plugins.git@main --plugin recall
bb plugin install git:https://github.com/aj47/bb-plugins.git@main --plugin message-rail
bb plugin install git:https://github.com/aj47/bb-plugins.git@main --plugin what-needs-me
```

`fork-and-agents` is deprecated in favor of `handoff` and no longer maintained. Its directory stays for existing installs.

Or clone the repository and install a local copy, which picks up edits as you make them:

```sh
git clone https://github.com/aj47/bb-plugins.git
cd bb-plugins/open-in-chrome
npm install --include=dev
bb plugin build
bb plugin install .
```

Run `bb plugin dev` inside a plugin directory to rebuild and reload it on every save.
