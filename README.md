<p align="center">
  <img src="./assets/agent-deck-icon.png" width="80" height="80" alt="Agent Deck icon" />
</p>

<h1 align="center">Agent Deck</h1>

<p align="center">An unofficial fork based on the <a href="https://github.com/pingdotgg/t3code">T3 Code</a> source code with a multi-thread dashboard, a needs-reply queue, and inline file editing.</p>

https://github.com/user-attachments/assets/e77623f4-7783-49cb-97a6-be4915db1b4b

> [!NOTE]
> Agent Deck is an unofficial community fork based on the MIT-licensed [T3 Code](https://github.com/pingdotgg/t3code) source code (currently synced to `v0.1.14`).
> It is not affiliated with, endorsed by, or maintained by T3 Tools, Inc.
> For official T3 Code releases, mobile apps, and downloads, visit [github.com/pingdotgg/t3code](https://github.com/pingdotgg/t3code).

## What Agent Deck adds

Agent Deck includes the full T3 Code workspace, provider adapters (Claude Code, Codex, Antigravity, OpenCode, Grok Build, Kiro, Pi, Muse Code, fx, and ACP agents), remote access, and Git worktree controls.
Agent Deck adds the features below:

- **Multi-thread dashboard:** View active, queued, and settled threads across all projects in one live card grid.
  Filter by project, resize cards, preview replies inline, and run batch actions.
- **Needs-reply queue:** Mark threads that need your input so they stay visible until you reply.
  Marked threads stay open during automatic settling.
- **Inline file editor:** Edit project files directly inside the file side view with syntax highlighting and quick save controls.
- **Shared side panels and terminal:** Keep your open panel tab, panel width, and terminal session consistent as you switch threads.
- **Safer thread controls:** Confirm before you settle a pinned thread, trigger the settle shortcut only outside text inputs, and keep unread indicators across restarts.
- **Fast startup and smooth browsing:** Open the app quickly, scroll large thread lists smoothly, and keep desktop power use low while idle.

## Build and run from source

Agent Deck requires [Vite+](https://viteplus.dev) (`vp`) and Node.js 24 or newer.

1. Clone this repository.
2. Install the dependencies:

```bash
vp i
```

3. Start the local server and web app in development mode:

```bash
vp run dev
```

4. Build the production server and web bundle:

```bash
vp run --filter t3 build
```

5. Start the built server:

```bash
node apps/server/dist/bin.mjs serve
```

## Optional Windows and WSL mount helpers

To test a local build on an existing Windows desktop installation or WSL user service, see [UPSTREAM_SYNC.md](./UPSTREAM_SYNC.md) and the helper scripts in `scripts/fork/`:

- `scripts/fork/mount-windows.mjs`: Backs up the local database before it mounts `apps/server/dist`.
  Supports `--restart`, `--restore`, `--restore-db`, portable bundles (`--pack-bundle`), and remote Windows SSH deploys (`--ssh`).
- `scripts/fork/mount-wsl.sh`: Points a local WSL `t3code.service` user unit at your built server and supports `--restore`.

## Documentation

Upstream user guides remain available in [docs/README.md](./docs/README.md):

- [Install and provider setup](./docs/user/install.md)
- [Remote access](./docs/user/remote-access.md)
- [Permission modes](./docs/user/permission-modes.md)
- [Source control](./docs/user/source-control.md)
- [Upstream sync guide](./UPSTREAM_SYNC.md)

## License and trademarks

The source code in this repository uses the [MIT License](./LICENSE).

Agent Deck derives from the [T3 Code](https://github.com/pingdotgg/t3code) source code under the MIT License.
T3 Code, T3 Connect, T3 Tools, and their logos and icons are trademarks of T3 Tools, Inc.
Agent Deck replaces those brand assets with its own name and icons in accordance with [TRADEMARK.md](./TRADEMARK.md).
