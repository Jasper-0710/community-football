import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { effectScope, ref } from 'vue'
import { useMyCompetitions } from '../src/composables/useMyCompetitions'
import { parseMyCompetitionTeam, type MyCompetitionTeam } from '../src/domain/my-competitions'
import { parseTeamProfile, type TeamProfileData } from '../src/domain/directory'
import { assertRecoveryWritable, setRecoveryWriteCheck } from '../src/services/recovery-write'

const require = createRequire(import.meta.url)
const { createTeamService, userId, APP_ID } = require('../cloudfunctions/teamManagement/service')
const { createTeamMemory } = require('./helpers/team-store.cjs')
const { createDirectoryFixture } = require('./helpers/directory-fixture.cjs')
const tid = (n = 1) => 't_' + String(n).repeat(64)
const cid = (n = 1) => 'c_' + String(n).repeat(32)
const bound: MyCompetitionTeam = { id: tid(), name: '测试联队', district: '徐汇区' }
const cursor = 'a'.repeat(32) + ':20'
const failure = (code: string) => Object.assign(new Error(code), { code })
const tick = () => new Promise(resolve => setImmediate(resolve))
function data(ids = [1], nextCursor: string | null = null, selected?: string): TeamProfileData {
  const match = (id: number) => ({ competitionName: '社区杯', match: { id: 'm_' + id.toString(16).padStart(32, '0'), competitionId: cid(), homeTeamId: tid(), awayTeamId: tid(2), status: 'scheduled' } })
  return { team: { id: tid() }, record: { competitionId: selected || null, competitions: [{ id: cid(), name: '社区杯' }], matches: ids.map(match), total: 30, nextCursor, summary: { played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, difference: 0 } } } as TeamProfileData
}
function state(readers: { team?: () => Promise<MyCompetitionTeam | null>; record?: (id: string, selected?: string, cursor?: string) => Promise<TeamProfileData> } = {}) {
  const scope = effectScope(), owner = ref<string | null>('account-a')
  const view = scope.run(() => useMyCompetitions(owner, { team: readers.team || (async () => bound), record: readers.record || (async () => data()) }))!
  return { scope, owner, view }
}

test('my competitions resolves only the trusted current binding and returns no private roster/contact fields', async () => {
  const m = createTeamMemory(), uid = userId(APP_ID, 'alice')
  m.seed('users', uid, { appId: APP_ID, openId: 'alice', nickname: '领队' })
  m.seed('leaderTeamBindings', uid, { teamId: tid() })
  m.seed('teams', tid(), { schemaVersion: 1, status: 'active', leaderUserId: uid, name: bound.name, district: bound.district, roster: [{ id: 'private-player' }], contactPhone: 'private-phone', leaderName: 'private-name', badgeFileId: 'private-badge' })
  const handle = (OPENID = 'alice', APPID = APP_ID) => createTeamService({ store: m.store, context: () => ({ OPENID, APPID }), storage: { link: () => { throw Error('Photo links must not be requested') } }, logger: { error() {} } })
  const before = structuredClone([...m.records])
  assert.deepEqual(await handle()({ action: 'competitions.mineTeam', userInfo: { openId: 'forged' } }), { ok: true, competitionTeam: bound })
  for (const extra of [{ teamId: tid(2) }, { ownerUserId: 'forged' }, { cursor }, { role: 'admin' }]) assert.equal((await handle()({ action: 'competitions.mineTeam', ...extra })).error.code, 'INVALID_ARGUMENT')
  for (const handler of [handle(''), handle('unknown'), handle('alice', 'wrong-app')]) assert.equal((await handler({ action: 'competitions.mineTeam' })).error.code, 'AUTH_REQUIRED')
  assert.deepEqual([...m.records], before)
  m.seed('teams', tid(), { ...m.read('teams', tid()), leaderUserId: 'different-owner' })
  assert.equal((await handle()({ action: 'competitions.mineTeam' })).error.code, 'SERVICE_UNAVAILABLE')
  m.seed('leaderTeamBindings', uid, { teamId: null })
  assert.deepEqual(await handle()({ action: 'competitions.mineTeam' }), { ok: true, competitionTeam: null })
})

test('team summary parsing fails closed and whitelists fields; read action remains available in public recovery mode', () => {
  assert.deepEqual(parseMyCompetitionTeam({ ok: true, competitionTeam: { ...bound, contactPhone: 'private' } }), bound)
  assert.equal(parseMyCompetitionTeam({ ok: true, competitionTeam: null }), null)
  for (const v of [{}, { ok: true }, { ok: true, competitionTeam: {} }, { ok: true, competitionTeam: { ...bound, id: 'forged' } }, { ok: true, competitionTeam: { ...bound, district: '未知' } }]) assert.throws(() => parseMyCompetitionTeam(v), { code: 'INVALID_RESPONSE' })
  setRecoveryWriteCheck(() => { throw Error('只读') })
  try { assert.doesNotThrow(() => assertRecoveryWritable('teamManagement', { action: 'competitions.mineTeam' })); assert.throws(() => assertRecoveryWritable('teamManagement', { action: 'update' }), /只读/) }
  finally { setRecoveryWriteCheck(() => {}) }
})

test('my events uses real public projection: approved competitions and resolved advancement only; archived/hidden/deleted excluded', async () => {
  const f = await createDirectoryFixture()
  const profile = () => f.content({ action: 'directory.teamProfilePublic', id: f.tid(1) })
  let result = parseTeamProfile(await profile(), f.tid(1))
  assert.deepEqual(result.record.competitions.map(c => c.id), [f.cid(1), f.cid(2)])
  assert.ok(result.record.matches.some(row => row.match.id === f.mid(7)), 'a resolved previous-round winner is included')
  assert.equal(result.record.total, 6)
  f.collections.matches.set(f.mid(3), { ...f.collections.matches.get(f.mid(3)), archivedAt: '2026-12-17T00:00:00.000Z' })
  f.collections.competitions.set(f.cid(2), { ...f.collections.competitions.get(f.cid(2)), archivedAt: '2026-12-17T00:00:00.000Z' })
  result = parseTeamProfile(await profile(), f.tid(1))
  assert.deepEqual(result.record.competitions.map(c => c.id), [f.cid(1)])
  assert.ok(result.record.matches.every(row => row.match.id !== f.mid(3) && row.match.competitionId !== f.cid(2)))
  f.collections.competitions.set(f.cid(1), { ...f.collections.competitions.get(f.cid(1)), deletedAt: '2026-12-17T00:00:00.000Z' })
  assert.equal((await profile()).error.code, 'NOT_FOUND')
})

test('no binding and no approved public participation are distinct empty states; service failure is not an empty success', async () => {
  for (const kind of ['unbound', 'unpublished', 'offline']) {
    const s = state({ team: async () => kind === 'unbound' ? null : bound, record: async () => { throw failure(kind === 'unpublished' ? 'NOT_FOUND' : 'SERVICE_UNAVAILABLE') } })
    try {
      await s.view.load()
      assert.equal(s.view.team.value?.id || null, kind === 'unbound' ? null : bound.id)
      assert.equal(s.view.record.value, null)
      assert.equal(s.view.ready.value, kind !== 'offline')
      assert.equal(Boolean(s.view.error.value), kind === 'offline')
    } finally { s.scope.stop() }
  }
})

test('pagination rechecks binding, suppresses duplicate clicks and retries a transient failure without losing the cursor', async () => {
  let bindings = 0, reads = 0, fail = true
  const s = state({ team: async () => { bindings++; return bound }, record: async (_id, _selected, after) => { reads++; if (after && fail) { fail = false; throw failure('SERVICE_UNAVAILABLE') }; return after ? data([21]) : data([1, 2], cursor) } })
  try {
    await s.view.load(); await Promise.all([s.view.load(true), s.view.load(true)])
    assert.equal(reads, 2); assert.equal(s.view.record.value?.nextCursor, cursor); assert.equal(s.view.record.value?.matches.length, 2)
    await s.view.load(true)
    assert.equal(bindings, 3); assert.equal(s.view.record.value?.matches.length, 3); assert.equal(s.view.error.value, '')
  } finally { s.scope.stop() }
})

test('pagination refuses duplicate or stale pages and clears records until a fresh read', async () => {
  for (const mode of ['duplicate', 'cursor', 'conflict', 'revoked']) {
    const s = state({ record: async (_id, _selected, after) => {
      if (!after) return data([1], cursor)
      if (mode === 'conflict' || mode === 'revoked') throw failure(mode === 'conflict' ? 'CONFLICT' : 'NOT_FOUND')
      return data(mode === 'duplicate' ? [1] : [21], mode === 'cursor' ? cursor : null)
    } })
    try { await s.view.load(); await s.view.load(true); assert.equal(s.view.stale.value, true); assert.equal(s.view.record.value, null); await s.view.load(); assert.equal(s.view.stale.value, false) }
    finally { s.scope.stop() }
  }
})

test('a changed or removed binding during pagination discards the old team records', async () => {
  let current: MyCompetitionTeam | null = bound
  const s = state({ team: async () => current, record: async () => data([1], cursor) })
  try {
    await s.view.load(); current = { ...bound, id: tid(2) }; await s.view.load(true)
    assert.equal(s.view.record.value, null); assert.equal(s.view.team.value?.id, tid(2)); assert.equal(s.view.selected.value, ''); assert.match(s.view.error.value, /归属已变化/)
  } finally { s.scope.stop() }
})

test('account change, logout, hiding and disposal invalidate delayed team and competition responses', async () => {
  for (const stage of ['team', 'record']) for (const change of ['account', 'logout', 'hide', 'dispose']) {
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const s = state({ team: async () => { if (stage === 'team') await gate; return bound }, record: async () => { await gate; return data() } })
    try {
      const request = s.view.load(); await tick()
      if (change === 'account') s.owner.value = 'account-b'
      else if (change === 'logout') s.owner.value = null
      else if (change === 'hide') s.view.suspend()
      else s.scope.stop()
      release(); await request
      assert.equal(s.view.record.value, null); assert.equal(s.view.team.value, null); assert.equal(s.view.loading.value, false)
    } finally { s.scope.stop() }
  }
})

test('selecting a competition scopes its reader and unavailable selections reset to a fresh all-events view', async () => {
  const calls: (string | undefined)[] = []
  const s = state({ record: async (_id, selected) => { calls.push(selected); if (selected) throw failure('NOT_FOUND'); return data() } })
  try {
    await s.view.load(); await s.view.select(cid(2)); assert.equal(calls.length, 1, 'out-of-list IDs cannot be injected')
    await s.view.select(cid())
    assert.deepEqual(calls, [undefined, cid(), undefined]); assert.equal(s.view.selected.value, ''); assert.match(s.view.notice.value, /切换到全部/); assert.ok(s.view.record.value)
  } finally { s.scope.stop() }
})
