import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { parseMyPoints, parsePointsAdjustment } from '../src/domain/points'

const require = createRequire(import.meta.url)
const P = require('../cloudfunctions/adminAuth/points-model')
const M = require('../cloudfunctions/adminAuth/recovery-model')
const { createAdminPointsService } = require('../cloudfunctions/adminAuth/points-admin')
const { createMyPointsService } = require('../cloudfunctions/userProfile/points-read')
const { createRecoveryService } = require('../cloudfunctions/adminAuth/recovery')
const { createRecoveryGuard } = require('../cloudfunctions/adminAuth/recovery-guard')
const { createRecoveryMemory } = require('./helpers/recovery-store.cjs')
const { registrationId } = require('../cloudfunctions/userProfile/activity-registration-model')

const app = 'test-app', token = 'admin-session', now = () => Date.parse('2026-12-11T04:00:00.000Z')
const stamp = new Date(now()).toISOString()
const uid = P.hash(`${app}:attendee`), other = P.hash(`${app}:other`)
const aid = `a_${'a'.repeat(32)}`, rid = registrationId(aid, uid)
const list = { action: 'points.listAdmin', token, userId: uid }
const adjust = (n: number, delta = 30, expectedSequence = 0, extra = {}) => ({
  action: 'points.adjustAdmin', token, userId: uid, confirmed: true as const, delta, reason: '参加社区活动',
  expectedSequence, requestId: n.toString(16).padStart(32, '0'), epoch: 0, ...extra,
})

function fixture() {
  const f = createRecoveryMemory()
  const { collections } = f
  for (const [id, openId] of [[uid, 'attendee'], [other, 'other']]) collections.users.set(id, { _id: id, appId: app, openId })
  collections.activities.set(aid, { _id: aid, title: '社区足球体验日', category: '社区', summary: '', organizer: '社区', contact: '', remark: '', coverUrl: 'https://example.com/cover.png', coverImageId: null, groupUrl: '', groupImageId: null,
    registrationStartAt: null, registrationEndAt: null, startAt: '2026-12-12T00:00:00.000Z', endAt: '2026-12-12T02:00:00.000Z', location: '社区球场', body: [{ type: 'text', text: '体验足球' }],
    status: 'published', displayEnabled: true, sortOrder: 0, version: 1, createdAt: now(), updatedAt: now() })
  collections.activityRegistrations.set(rid, { _id: rid, activityId: aid, userId: uid, nickname: '报名用户', phone: '13800001111', status: 'registered', codeNonce: 'a'.repeat(48), registeredAt: stamp, updatedAt: stamp, cancelledAt: null, checkedInAt: null, checkedInBy: null, version: 1 })
  let failLedger = false
  const store = {
    ...f.store,
    async read(name: string, id: string) { return structuredClone(collections[name].get(id)) },
    async list(userId: string, through: number, limit: number) {
      return [...collections.pointsLedger.values()].filter(row => row.userId === userId && row.sequence <= through).sort((a, b) => b.sequence - a.sequence).slice(0, limit)
    },
    atomic: (fn: any) => f.store.atomic((tx: any) => fn({ ...tx, async set(name: string, id: string, value: object) {
      if (failLedger && name === P.LEDGER) throw new Error('Simulated failure after staging the balance')
      await tx.set(name, id, value)
    } })),
  }
  const authorize = async (value: string) => value === token ? { ok: true, admin: { username: 'admin', role: 'admin' } }
    : { ok: false, error: { code: 'UNAUTHORIZED', message: '请先登录管理后台。' } }
  const options = { store, expectedAppId: app, readControl: f.control.read, now, logger: { error() {} } }
  const admin = createAdminPointsService({ ...options, authorize })
  const mine = (openId = 'attendee', appId = app) => createMyPointsService({ ...options, context: () => ({ APPID: appId, OPENID: openId }) })
  const guarded = (event: any) => createRecoveryGuard({ control: f.control, now })(event, admin, event.action === list.action)
  const recovery = createRecoveryService({ ...f, enabled: true, probe: async () => true, authorize, now, logger: options.logger })
  return { ...f, admin, mine, guarded, failLedger: (value: boolean) => { failLedger = value }, recovery: (action: string, fields: object) => recovery({ action, token, ...fields }) }
}

test('S2-04 zero balance, cloud identity isolation and least-privilege transaction history', async () => {
  const f = fixture(), event = { action: 'points.listMine' }
  assert.deepEqual(await f.mine()(event), { ok: true, balance: 0, sequence: 0, entries: [], nextCursor: null })
  assert.equal(f.collections.pointsAccounts.size, 0)
  assert.equal((await f.mine('not-registered')(event)).error.code, 'AUTH_REQUIRED')
  assert.equal((await f.mine('attendee', 'wrong-app')(event)).error.code, 'AUTH_REQUIRED')
  assert.equal((await f.mine('other')({ ...event, userId: uid })).error.code, 'INVALID_ARGUMENT')
  assert.equal((await f.mine()({ action: 'points.adjustAdmin' })).error.code, 'INVALID_ARGUMENT')
  assert.equal((await f.admin({ ...list, token: '' })).error.code, 'UNAUTHORIZED')
  assert.equal((await f.admin(adjust(1))).ok, true)
  const own = await f.mine()(event)
  assert.equal(parseMyPoints(own).balance, 30)
  for (const field of ['userId', 'operator', 'requestId', 'registrationId']) assert.equal(own.entries[0][field], undefined)
  assert.equal((await f.mine('other')(event)).balance, 0)
})

test('S2-04 requires a confirmed reason and resolves the roster account on the server', async () => {
  const f = fixture(), { userId, ...event } = adjust(2, 12)
  const roster = { ...event, registrationId: rid, activityId: aid }
  assert.equal((await f.admin({ ...roster, userId: other })).error.code, 'INVALID_ARGUMENT')
  assert.equal((await f.admin({ ...roster, activityId: `a_${'b'.repeat(32)}` })).error.code, 'NOT_FOUND')
  assert.equal((await f.admin({ ...roster, reason: ' ' })).error.code, 'INVALID_ARGUMENT')
  assert.equal((await f.admin({ ...roster, confirmed: false })).error.code, 'CONFIRMATION_REQUIRED')
  const response = await f.admin(roster)
  assert.equal(response.userId, uid)
  assert.equal(parsePointsAdjustment(response, roster).entry.activityTitle, '社区足球体验日')
  assert.equal(response.entry.operator, 'admin')
  assert.equal(response.entry.createdAt, stamp)
  assert.equal((await f.admin(list)).balance, 12)
  assert.equal((await f.admin({ ...list, userId: other })).balance, 0)
})

test('S2-04 same adjustment can be replayed after subsequent writes, without a second ledger entry', async () => {
  const f = fixture(), original = adjust(3)
  const [a, b] = await Promise.all([f.admin(original), f.admin(original)])
  assert.equal(a.replayed, false); assert.equal(b.replayed, true)
  assert.deepEqual(a.entry, b.entry)
  assert.equal((await f.admin(adjust(4, -10, 1))).ok, true)
  assert.deepEqual((await f.admin(original)).entry, a.entry)
  assert.equal((await f.admin({ ...original, delta: 35 })).error.code, 'CONFLICT')
  assert.equal((await f.admin({ ...original, userId: other })).error.code, 'CONFLICT')
  assert.equal((await f.admin(list)).balance, 20)
  assert.equal(f.collections.pointsLedger.size, 2)
})

test('S2-04 concurrent debits cannot overdraw, and a failed ledger write rolls back the balance', async () => {
  const f = fixture()
  await f.admin(adjust(5, 10))
  const [a, b] = await Promise.all([f.admin(adjust(6, -7, 1)), f.admin(adjust(7, -7, 1))])
  assert.equal(a.ok, true); assert.equal(b.error.code, 'INSUFFICIENT_POINTS')
  const before = await f.store.snapshot()
  f.failLedger(true)
  assert.equal((await f.admin(adjust(8, 2, 2))).error.code, 'SERVICE_UNAVAILABLE')
  assert.deepEqual(await f.store.snapshot(), before)
  f.failLedger(false)
  assert.equal((await f.admin(adjust(8, 2, 2))).entry.balance, 5)
  assert.equal((await f.admin(adjust(9, 2, 2))).error.code, 'CONFLICT')
})

test('S2-04 keyset pagination does not duplicate or omit existing entries when a new one is appended', async () => {
  const f = fixture(), mine = f.mine()
  for (let i = 1; i <= 22; i++) assert.equal((await f.admin(adjust(i, 1, i - 1))).ok, true)
  const first = parseMyPoints(await mine({ action: 'points.listMine' }))
  assert.equal(first.entries.length, 20)
  assert(first.nextCursor)
  await f.admin(adjust(23, 1, 22))
  const more = parseMyPoints(await mine({ action: 'points.listMine', cursor: first.nextCursor }), first.nextCursor)
  assert.deepEqual([...first.entries, ...more.entries].map(row => row.sequence), Array.from({ length: 22 }, (_, i) => 22 - i))
  assert.equal(more.nextCursor, null)
})

test('S2-04 backup validates both collections, the account balance and the registration owner', async () => {
  const f = fixture(), { userId, ...event } = adjust(10, 8)
  await f.admin({ ...event, activityId: aid, registrationId: rid })
  const snapshot = await f.store.snapshot()
  const valid = M.validateData(snapshot)
  assert.equal(valid.pointsLedger.length, 1)
  assert.throws(() => M.validateData({ ...snapshot, pointsAccounts: [{ ...snapshot.pointsAccounts[0], balance: 99 }] }), { code: 'INVALID_BACKUP' })
  assert.throws(() => M.validateData({ ...snapshot, pointsLedger: [{ ...snapshot.pointsLedger[0], registrationId: registrationId(aid, other) }] }), { code: 'INVALID_BACKUP' })
  const { pointsLedger, ...part } = snapshot
  assert.throws(() => M.validateData(part), { code: 'INVALID_BACKUP' })
  const { pointsAccounts, ...legacy } = part
  assert.deepEqual(M.validateData(legacy).pointsAccounts, [])
})

test('S2-04 D13 restore and rollback move balance and ledger together and reject stale retries', async () => {
  const f = fixture()
  const saved = await f.recovery('backup.create', { requestId: 'b'.repeat(32) })
  assert.equal(saved.ok, true, JSON.stringify(saved))
  const original = adjust(11)
  assert.equal((await f.guarded(original)).ok, true)
  const apply = async (id: string, digest: string) => {
    const result = await f.recovery('backup.preview', { id, digest })
    assert.equal(result.ok, true, JSON.stringify(result))
    const applied = await f.recovery('backup.apply', { planId: result.plan.id, confirmation: result.plan.confirmation })
    assert.equal(applied.ok, true, JSON.stringify(applied))
    return applied
  }
  const restored = await apply(saved.backup.id, saved.backup.digest)
  assert.equal((await f.admin(list)).balance, 0)
  assert.equal(f.collections.pointsLedger.size, 0)
  assert.equal((await f.guarded(original)).error.code, 'CONFLICT')
  const rollback = await f.store.read(M.backupKey(restored.rollbackId))
  await apply(rollback.backupId, rollback.digest)
  assert.equal((await f.mine()({ action: 'points.listMine' })).balance, 30)
  assert.equal(f.collections.pointsLedger.size, 1)
})
