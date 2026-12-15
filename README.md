# dsh-scratch

A disposable Scratch workspace for DeepSeek Harness: casual questions and one-off scripts live in a dedicated directory, and both their session logs and their files are deleted when the host starts, so they never pile up in a real project.

## Why this exists

Every DSH session is a durable record bound to a working directory, and its log lives under `$DSH_HOME/sessions/`. The product has no ephemeral session mode, and the host has no API that deletes a session: archiving is only a list filter, and deleting a workspace removes only its registration. "Ask and forget" therefore needs a dedicated directory that something reliably empties.

This plugin automates that: it owns one working directory and guarantees that the sessions and files created there are gone after the next host start.

## Usage

1. Find the Scratch workspace in the sidebar (titled `临时` by default; configurable).
2. Click New Session under it and ask anything.
3. Let the agent write scripts and drafts directly into that directory.
4. Start DSH again: the previous scratch sessions and files are gone.

The scratch directory defaults to `$DSH_HOME/scratch` (on Windows usually `C:\Users\<you>\.dsh\scratch`). The plugin seeds an `AGENTS.md` there telling the agent that the area is disposable and that deliverables do not belong in it.

## What cleanup does

Cleanup runs on every host **start**:

1. Every stored session whose header cwd lies inside the scratch directory has its log directory removed (sessions currently owned by this process are skipped), and its archive and pin entries are dropped.
2. Every entry in the scratch directory is removed except the plugin's own marker file.
3. `AGENTS.md` is written again.

Deletion happens only at start because removing a session log while the host is live can make an open handle read a missing file; the host treats that as an uncaught error and the whole process exits.

## Configuration

Override the `config` of the `dsh-scratch` row in the profile's `cordis.patch.yml`:

```yaml
- id: dsh-scratch
  config:
    title: Scratch
    root: D:\scratch
    wipeFilesOnStart: true
    wipeSessionsOnStart: true
    seedInstructions: true
    allowUnmarkedRoot: false
```

| Field | Default | Meaning |
|---|---|---|
| `title` | `临时` | Sidebar workspace title; used only on first creation |
| `root` | `$DSH_HOME/scratch` | Scratch directory; must be absolute |
| `wipeFilesOnStart` | `true` | Empty the directory at start |
| `wipeSessionsOnStart` | `true` | Delete session logs whose cwd lies in the directory at start |
| `seedInstructions` | `true` | Write the `AGENTS.md` hint file |
| `allowUnmarkedRoot` | `false` | Take over an existing directory this plugin did not create |

## Safety boundaries

Recursive deletion is the dangerous part, so the plugin refuses a `root` that is:

- a filesystem root such as `C:\` or `/`;
- shallower than two path segments;
- an ancestor of (or equal to) the DSH home or the user home;
- an existing, non-empty directory without the plugin's marker file, unless `allowUnmarkedRoot` is enabled.

Session-log deletion targets the `location.path` reported by the persistence snapshot, requires it to sit under `$DSH_HOME/sessions`, and requires it to be that session's own directory; no layout is guessed from directory names.

## Limitations

- **Cleanup happens only at host start.** While the host keeps running, scratch sessions and files accumulate.
- **A session is still written to disk until the next start.** "Not persisted" here means "gone after the next start", not "never written".
- **Archiving is not deletion.** The plugin does not change archive semantics; it deletes the log itself.
- **Disabling the plugin stops the cleanup.** The directory and its records remain.
- **Default-workspace initialization stays intact**: with an empty workspace registry the plugin does not register its workspace, so DSH keeps its first-use default workspace; the Scratch workspace appears at the next start after you have added a workspace.

## Install

Local directory: DSH **Plugins** → **Add plugin** → pick this directory, or use `plugin_manager` `install_bundle` with this directory as the target.

From npm, once published (it is not on npm yet):

```sh
dsh plugin add dsh-scratch
```

## Layout

- `index.js` — the plugin: waits for `workspaceRegistry` and `sessionPersistence`, creates or reuses the workspace, then cleans up as described.
- `cordis.patch.yml` — inserts the plugin row into the profile's layer stack.
- `test/` — unit tests for the path guards and the cleanup targets (`node --test test/*.test.js`).

No client code, so no frontend build is required. Developed against DSH 0.2.2-rc.5.

A scratch session's writable scope is the scratch directory itself: writes to real projects still need approval, so one-off scripts land where the cleanup covers them.

## Publishing

`dsh-scratch` has not been published to npm yet. `npm publish` from this directory uses the public `publishConfig` already set; afterwards users install it with `dsh plugin add dsh-scratch`.

## License

MIT
