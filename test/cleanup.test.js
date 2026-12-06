import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { wipeScratchFiles, wipeScratchSessions } from '../index.js'

function makeFixture() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-scratch-home-'))
  const root = path.join(home, 'scratch')
  const sessionsRoot = path.join(home, 'sessions')
  fs.mkdirSync(root, { recursive: true })
  fs.mkdirSync(sessionsRoot, { recursive: true })
  return { home, root, sessionsRoot }
}

function seedSession(sessionsRoot, project, id) {
  const directory = path.join(sessionsRoot, project, id)
  fs.mkdirSync(directory, { recursive: true })
  const file = path.join(directory, 'session.v4.jsonl')
  fs.writeFileSync(file, `${JSON.stringify({ id })}\n`, 'utf8')
  return { header: { id, cwd: '' }, location: { kind: 'jsonl', path: file } }
}

function fakeRegistry() {
  const calls = { unarchiveSession: [], unpinSession: [] }
  return {
    calls,
    async unarchiveSession(id) {
      calls.unarchiveSession.push(id)
    },
    async unpinSession(id) {
      calls.unpinSession.push(id)
    },
  }
}

const quiet = { get: () => undefined, logger: { info() {}, warn() {} } }

test('wipeScratchSessions deletes only inactive sessions recorded inside the scratch area', async () => {
  const { home, root, sessionsRoot } = makeFixture()
  const inside = seedSession(sessionsRoot, '--scratch-project--', 'session-inside')
  const outside = seedSession(sessionsRoot, '--real-project--', 'session-outside')
  const live = seedSession(sessionsRoot, '--scratch-project--', 'session-live')

  inside.header.cwd = root
  outside.header.cwd = path.join(home, 'elsewhere')
  live.header.cwd = root

  const persistence = { async list() { return [inside, outside, live] } }
  const registry = fakeRegistry()
  const liveSessions = { get: (id) => (id === 'session-live' ? { id } : undefined) }
  const ctx = { get: (key) => (key === 'sessions' ? liveSessions : undefined), logger: quiet.logger }

  await wipeScratchSessions(ctx, registry, persistence, { root, home })

  assert.equal(fs.existsSync(path.dirname(inside.location.path)), false)
  assert.equal(fs.existsSync(path.dirname(outside.location.path)), true)
  assert.equal(fs.existsSync(path.dirname(live.location.path)), true)
  assert.deepEqual(registry.calls.unarchiveSession, ['session-inside'])
  assert.deepEqual(registry.calls.unpinSession, ['session-inside'])
})

test('wipeScratchSessions refuses targets that are not one session directory under the session root', async () => {
  const { home, root, sessionsRoot } = makeFixture()
  const stray = path.join(sessionsRoot, 'session.v4.jsonl')
  fs.writeFileSync(stray, '{}\n', 'utf8')
  // A header pointing at the session root itself must never authorize deleting it.
  const snapshot = { header: { id: 'session-stray', cwd: root }, location: { kind: 'jsonl', path: stray } }
  const persistence = { async list() { return [snapshot] } }
  const registry = fakeRegistry()

  await wipeScratchSessions(quiet, registry, persistence, { root, home })

  assert.equal(fs.existsSync(sessionsRoot), true)
  assert.equal(fs.existsSync(stray), true)
  assert.deepEqual(registry.calls.unarchiveSession, [])
})

test('wipeScratchSessions leaves sessions without a materialized jsonl location alone', async () => {
  const { home, root } = makeFixture()
  const snapshot = { header: { id: 'session-pending', cwd: root } }
  const registry = fakeRegistry()

  await wipeScratchSessions(quiet, registry, { async list() { return [snapshot] } }, { root, home })

  assert.deepEqual(registry.calls.unarchiveSession, [])
})

test('wipeScratchFiles empties the area but keeps the plugin marker', () => {
  const { root } = makeFixture()
  const markerPath = path.join(root, '.dsh-scratch.json')
  fs.writeFileSync(markerPath, '{}\n', 'utf8')
  fs.writeFileSync(path.join(root, 'AGENTS.md'), 'hint\n', 'utf8')
  fs.writeFileSync(path.join(root, 'draft.ps1'), 'Write-Host hi\n', 'utf8')
  fs.mkdirSync(path.join(root, 'nested', 'deeper'), { recursive: true })
  fs.writeFileSync(path.join(root, 'nested', 'deeper', 'run.py'), 'print(1)\n', 'utf8')

  wipeScratchFiles(quiet, { root, markerPath })

  assert.deepEqual(fs.readdirSync(root), ['.dsh-scratch.json'])
  assert.equal(fs.existsSync(markerPath), true)
})
