import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { assertSafeRoot, expandTilde, isInside, resolveDshHome, resolveRoot } from '../index.js'

test('resolveDshHome prefers a non-blank DSH_HOME and falls back to ~/.dsh', () => {
  const home = path.join(os.homedir(), '.dsh')
  assert.equal(resolveDshHome({}), home)
  assert.equal(resolveDshHome({ DSH_HOME: '   ' }), home)
  assert.equal(resolveDshHome({ DSH_HOME: path.join(os.tmpdir(), 'dsh-home') }), path.join(os.tmpdir(), 'dsh-home'))
})

test('expandTilde only expands the current user form', () => {
  assert.equal(expandTilde('~'), os.homedir())
  assert.equal(expandTilde(path.join('~', 'scratch')), path.join(os.homedir(), 'scratch'))
  assert.equal(expandTilde('~alice/scratch'), '~alice/scratch')
  assert.equal(expandTilde('/absolute/scratch'), '/absolute/scratch')
})

test('isInside treats the directory itself as inside', () => {
  const root = path.join(os.tmpdir(), 'scratch')
  assert.equal(isInside(root, root), true)
  assert.equal(isInside(path.join(root, 'nested', 'file.txt'), root), true)
  assert.equal(isInside(os.tmpdir(), root), false)
  // A sibling whose name starts with the root's name is not inside it.
  assert.equal(isInside(`${root}-other`, root), false)
})

test('resolveRoot defaults to <home>/scratch and honours a configured root', () => {
  const home = path.join(os.homedir(), '.dsh')
  assert.equal(resolveRoot({}, home), path.join(home, 'scratch'))
  assert.equal(resolveRoot({ root: '   ' }, home), path.join(home, 'scratch'))
  assert.equal(resolveRoot({ root: path.join(os.tmpdir(), 'x') }, home), path.join(os.tmpdir(), 'x'))
})

test('assertSafeRoot rejects paths whose children must never be deleted', () => {
  const home = path.join(os.homedir(), '.dsh')
  assert.throws(() => assertSafeRoot(path.parse(home).root, home), /filesystem root/)
  assert.throws(() => assertSafeRoot(home, home), /DSH home/)
  // The user home contains the DSH home, so either guard may reject it first.
  assert.throws(() => assertSafeRoot(os.homedir(), home), /home/)
  assert.throws(() => assertSafeRoot(path.dirname(os.homedir()), home), /home/)
})

test('assertSafeRoot accepts and resolves an ordinary scratch directory', () => {
  const home = path.join(os.homedir(), '.dsh')
  const accepted = assertSafeRoot(path.join(home, 'scratch'), home)
  assert.equal(accepted, path.join(home, 'scratch'))
  const elsewhere = assertSafeRoot(path.join(os.tmpdir(), 'dsh-scratch'), home)
  assert.equal(elsewhere, path.join(os.tmpdir(), 'dsh-scratch'))
})
