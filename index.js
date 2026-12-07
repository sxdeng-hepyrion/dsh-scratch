/**
 * dsh-scratch — a disposable workspace for throwaway conversations and scripts.
 *
 * DSH has no ephemeral session mode: every session is a durable record bound to
 * a working directory, and no host API deletes a session log. This plugin takes
 * the only safe route: it owns one dedicated working directory (the scratch
 * area), and at host start it removes every scratch session log plus every file
 * the previous run left in that directory. Nothing inside the scratch area
 * survives a restart, which is what "not persisted" has to mean here.
 *
 * Deletion happens at host start only. Deleting a session log while the host is
 * live can make an open handle read a missing file, which the host treats as an
 * uncaught error; a plugin may never do that. Between starts, scratch sessions
 * and files simply accumulate.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const name = 'dsh-scratch'

/** Marker proving the directory belongs to this plugin before anything is wiped. */
const MARKER_FILE = '.dsh-scratch.json'

/** Project instructions seeded into the scratch area, so the agent knows the rules. */
const INSTRUCTIONS_FILE = 'AGENTS.md'

const DEFAULT_TITLE = '临时'
const BOOT_WINDOW_SECONDS = 120
const SERVICE_TIMEOUT_MS = 20000
const SERVICE_POLL_MS = 200

const INSTRUCTIONS = `# 临时工作区

这个目录由 dsh-scratch 插件管理:宿主每次启动都会清空这里的全部文件,以及这里产生的临时会话记录。

- 脚本、草稿、一次性试验代码直接写在这里,不要写到其他项目目录。
- 不要把需要保留的成果放在这里。用户要保留的文件,请在真实项目目录里生成,或提醒用户先复制出去。
- 这里的对话是一次性的。需要延续的工作,让用户在其他工作区新建会话。
`

/** Resolve the DSH home with the same priority the harness uses: $DSH_HOME, else ~/.dsh. */
export function resolveDshHome(env = process.env) {
  const configured = typeof env.DSH_HOME === 'string' ? env.DSH_HOME.trim() : ''
  if (configured) return path.resolve(expandTilde(configured))
  return path.join(os.homedir(), '.dsh')
}

/** Expand only the current user's leading tilde, matching the harness convention. */
export function expandTilde(value) {
  if (value === '~') return os.homedir()
  if (value.startsWith('~/') || value.startsWith('~\\')) return path.join(os.homedir(), value.slice(2))
  return value
}

/** Compare paths the way the platform does: Windows paths are case-insensitive. */
function normalizedForCompare(value) {
  const resolved = path.resolve(value)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/** Whether two paths name the same location on this platform. */
function samePath(left, right) {
  return normalizedForCompare(left) === normalizedForCompare(right)
}

/** Whether `child` is `parent` itself or lies underneath it. */
export function isInside(child, parent) {
  const target = normalizedForCompare(child)
  const base = normalizedForCompare(parent)
  if (target === base) return true
  const relative = path.relative(base, target)
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

/** The configured scratch directory, defaulting to <DSH_HOME>/scratch. */
export function resolveRoot(config, home) {
  const configured = typeof config?.root === 'string' && config.root.trim() ? config.root.trim() : ''
  return configured ? path.resolve(expandTilde(configured)) : path.join(home, 'scratch')
}

/**
 * Refuse every root whose children must never be deleted recursively: a
 * filesystem root, a path so shallow it is almost certainly a drive-level
 * directory, and anything that contains the DSH home or the user's home.
 */
export function assertSafeRoot(root, home) {
  const resolved = path.resolve(root)
  if (!path.isAbsolute(resolved)) throw new Error(`scratch root must be absolute: ${root}`)
  if (resolved === path.parse(resolved).root) throw new Error(`refusing to use a filesystem root: ${resolved}`)
  if (resolved.split(path.sep).filter(Boolean).length < 2) {
    throw new Error(`refusing a scratch root this shallow: ${resolved}`)
  }
  if (isInside(home, resolved)) throw new Error(`refusing a scratch root that contains the DSH home: ${resolved}`)
  if (isInside(os.homedir(), resolved)) throw new Error(`refusing a scratch root that contains the user home: ${resolved}`)
  return resolved
}

/** Entry point: prepare the scratch area, then clean the previous run on a cold start. */
export function apply(ctx, config) {
  const options = config ?? {}
  // Cordis does not await `apply`, so keep the work detached and never let a
  // failure escape: a broken cleanup must not take the whole plugin tree down.
  void run(ctx, options).catch((error) => {
    log(ctx, 'warn', `dsh-scratch: ${error?.message ?? error}`)
  })
}

async function run(ctx, config) {
  const home = resolveDshHome()
  const root = assertSafeRoot(resolveRoot(config, home), home)
  const markerPath = path.join(root, MARKER_FILE)
  const seedInstructions = config.seedInstructions !== false

  const existed = fs.existsSync(root)
  if (!existed) fs.mkdirSync(root, { recursive: true })

  if (!fs.existsSync(markerPath) && !isDirectoryEmpty(root)) {
    if (config.allowUnmarkedRoot !== true) {
      log(
        ctx,
        'warn',
        `dsh-scratch: ${root} 已存在且不是本插件创建的目录,已跳过清理。确认要接管这个目录,请在插件配置里设置 allowUnmarkedRoot: true。`,
      )
      return
    }
  }
  writeMarker(markerPath)
  if (seedInstructions) seedInstructionsFile(root)

  const registry = await waitForService(ctx, 'workspaceRegistry')
  if (!registry) {
    log(ctx, 'warn', 'dsh-scratch: workspaceRegistry 未就绪,本次跳过')
    return
  }
  // DSH only initializes its default workspace while the registry and session
  // history are both empty. Registering ours first would take that away on a
  // fresh install, so an empty registry defers creation — but only once it has
  // had time to load, otherwise a slow bootstrap would skip the scratch area on
  // every start.
  if (!(await waitForWorkspaces(registry, 15000))) {
    log(ctx, 'info', 'dsh-scratch: 工作区注册表为空,临时工作区留到下次启动创建')
    return
  }
  const workspace = await ensureWorkspace(ctx, registry, root, config)

  // Only a cold start may delete logs: during a hot reload the process already
  // owns live sessions whose logs it may still be writing.
  if (process.uptime() > BOOT_WINDOW_SECONDS) {
    log(ctx, 'info', `dsh-scratch: 临时工作区已就绪 (${workspace.path});清理会在宿主下次启动时执行`)
    return
  }

  const persistence = await waitForService(ctx, 'sessionPersistence')
  if (config.wipeSessionsOnStart !== false) {
    if (persistence) await wipeScratchSessions(ctx, registry, persistence, { root, home })
    else log(ctx, 'warn', 'dsh-scratch: sessionPersistence 未就绪,本次跳过会话清理')
  }
  if (config.wipeFilesOnStart !== false) wipeScratchFiles(ctx, { root, markerPath })
  if (seedInstructions) seedInstructionsFile(root)}

async function ensureWorkspace(ctx, registry, root, config) {
  const title = typeof config.title === 'string' && config.title.trim() ? config.title.trim() : DEFAULT_TITLE
  const known = new Set(registry.list().map((workspace) => workspace.id))
  const workspace = await registry.create(root, title)
  // `create` prepends a new registration. Append instead, so the scratch area
  // sits after real projects in the manual order.
  if (!known.has(workspace.id)) {
    try {
      await registry.insertBefore(workspace.id)
    } catch (error) {
      log(ctx, 'warn', `dsh-scratch: 无法把临时工作区排到末尾: ${error?.message ?? error}`)
    }
  }
  return workspace
}

/**
 * Delete the stored log of every session whose recorded cwd lies in the scratch
 * area, except sessions this process currently owns. The log directory is taken
 * from the persistence snapshot, so no layout is guessed; the session set comes
 * from the header, so a stray path can never widen the match.
 */
export async function wipeScratchSessions(ctx, registry, persistence, { root, home }) {
  const sessionsRoot = path.join(home, 'sessions')
  let snapshots
  try {
    snapshots = await persistence.list()
  } catch (error) {
    log(ctx, 'warn', `dsh-scratch: 读取会话列表失败: ${error?.message ?? error}`)
    return
  }

  const live = safeGet(ctx, 'sessions')
  const deleted = []
  for (const snapshot of snapshots) {
    const header = snapshot?.header
    const cwd = header?.cwd
    const id = header?.id
    if (typeof cwd !== 'string' || typeof id !== 'string' || !isInside(cwd, root)) continue
    if (isLive(live, id)) continue
    const location = snapshot.location
    if (!location || location.kind !== 'jsonl' || typeof location.path !== 'string') continue
    const directory = path.dirname(location.path)
    // Only ever remove one session directory: <sessions root>/<project>/<id>.
    // The header decides which sessions are scratch ones, but the snapshot
    // decides the filesystem target, so this shape check keeps a bad location
    // from turning into a recursive delete of the session root itself.
    if (!isInside(directory, sessionsRoot)) continue
    if (!samePath(path.dirname(path.dirname(directory)), sessionsRoot)) continue
    try {
      fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3 })
      deleted.push(id)
    } catch (error) {
      log(ctx, 'warn', `dsh-scratch: 删除会话 ${id} 失败: ${error?.message ?? error}`)
    }
  }

  for (const id of deleted) {
    // Both calls are idempotent and need no live session. A leftover id in the
    // archive or pin set renders nothing once its log is gone, but clearing it
    // keeps the durable state honest.
    try {
      await registry.unarchiveSession(id)
    } catch {
      /* a stale archive id is harmless */
    }
    try {
      await registry.unpinSession(id)
    } catch {
      /* a stale pin id is harmless */
    }
  }
  if (deleted.length > 0) log(ctx, 'info', `dsh-scratch: 已清掉 ${deleted.length} 条临时会话`)
}

/** Remove every child of the scratch area, keeping only the plugin's own marker. */
export function wipeScratchFiles(ctx, { root, markerPath }) {
  let names
  try {
    names = fs.readdirSync(root)
  } catch (error) {
    log(ctx, 'warn', `dsh-scratch: 读取临时目录失败: ${error?.message ?? error}`)
    return
  }
  const marker = path.resolve(markerPath)
  let removed = 0
  for (const entry of names) {
    const target = path.join(root, entry)
    if (samePath(target, marker)) continue
    try {
      fs.rmSync(target, { recursive: true, force: true, maxRetries: 3 })
      removed += 1
    } catch (error) {
      log(ctx, 'warn', `dsh-scratch: 删除 ${target} 失败: ${error?.message ?? error}`)
    }
  }
  if (removed > 0) log(ctx, 'info', `dsh-scratch: 已清掉临时目录里的 ${removed} 项`)
}

function seedInstructionsFile(root) {
  try {
    fs.writeFileSync(path.join(root, INSTRUCTIONS_FILE), INSTRUCTIONS, 'utf8')
  } catch {
    /* the area is still disposable without the hint file */
  }
}

function writeMarker(markerPath) {
  if (fs.existsSync(markerPath)) return
  try {
    fs.writeFileSync(
      markerPath,
      `${JSON.stringify({ managedBy: 'dsh-scratch', createdAt: new Date().toISOString() }, null, 2)}\n`,
      'utf8',
    )
  } catch {
    /* an unwritable marker turns the next start into a no-op; the warning says so */
  }
}

function isDirectoryEmpty(directory) {
  try {
    return fs.readdirSync(directory).length === 0
  } catch {
    return false
  }
}

function isLive(sessions, id) {
  if (!sessions || typeof sessions.get !== 'function') return false
  try {
    return Boolean(sessions.get(id))
  } catch {
    return true
  }
}

function safeGet(ctx, key) {
  try {
    return typeof ctx.get === 'function' ? ctx.get(key) : undefined
  } catch {
    return undefined
  }
}

/** Wait until the registry has loaded at least one Workspace. */
async function waitForWorkspaces(registry, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      if (registry.list().length > 0) return true
    } catch {
      /* the service may still be settling */
    }
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  return false
}

async function waitForService(ctx, key, timeoutMs = SERVICE_TIMEOUT_MS) {  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const service = safeGet(ctx, key)
    if (service) return service
    await new Promise((resolve) => setTimeout(resolve, SERVICE_POLL_MS))
  }
  return undefined
}

function log(ctx, level, message) {
  try {
    const fn = ctx.logger?.[level]
    if (typeof fn === 'function') fn.call(ctx.logger, message)
  } catch {
    /* logging must never interfere with cleanup */
  }
}
