import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { parseActivityInspection, parseActivityRegistrationState, parseAdminActivityRegistrations, parseMyActivityRegistrations } from '../src/domain/activity-registration'

const require = createRequire(import.meta.url)
const { createContentMemoryStore } = require('./helpers/content-store.cjs')
const { createActivityRegistrationService } = require('../cloudfunctions/userProfile/activity-registrations.js')
const { createAdminActivityRegistrationService } = require('../cloudfunctions/adminAuth/activity-registrations.js')
const { createAdminUserService } = require('../cloudfunctions/adminAuth/users.js')
const { createActivityService } = require('../cloudfunctions/adminAuth/activities.js')
const { userId, DEFAULT_APP_ID: APPID } = require('../cloudfunctions/userProfile/service.js')
const { COLLECTIONS, validateData, materialize } = require('../cloudfunctions/adminAuth/recovery-model.js')
const { registrationId, codeFor } = require('../cloudfunctions/adminAuth/activity-registration-model.js')
const { createRecoveryGuard } = require('../cloudfunctions/adminAuth/recovery-guard.js')
const { createRecoveryMemory } = require('./helpers/recovery-store.cjs')

const A = 'a_' + 'a'.repeat(32), B = 'a_' + 'b'.repeat(32)
const OPEN = '2026-12-11T01:00:00.000Z', START = '2026-12-11T04:00:00.000Z', END = '2026-12-11T05:30:00.000Z'
const at = (s: string) => Date.parse(s)
const phone = '13800138000', group = 'https://static.example.test/group.png'
const userKey = (name: string) => userId(APPID, name)

function fixture() {
  const { store, collections } = createContentMemoryStore()
  let time = at(OPEN)
  const clock = () => time, advance = (s: string) => { time = at(s) }
  const logger = { error() {} }
  const check = async (token: string) => token === 'admin' ? { ok: true, admin: { username: 'admin' } } : { ok: false, error: { code: 'UNAUTHORIZED' } }
  for (const [id, title] of [[A, '社区嘉年华'], [B, '足球训练营']]) collections.activities.set(id, {
    _id: id, title, status: 'published', displayEnabled: true, version: 1, createdAt: time, updatedAt: time, publishedAt: time,
    category: '', summary: '', organizer: '社区中心', contact: '', remark: '', location: '球场',
    coverUrl: 'https://static.example.test/cover.png', coverImageId: null, groupUrl: group, groupImageId: null, sortOrder: 0,
    registrationStartAt: OPEN, registrationEndAt: START, startAt: START, endAt: END, body: [{ type: 'text', text: '活动说明' }],
  })
  const seedUser = (name: string, nickname = name, personalPhone = phone) => collections.users.set(userKey(name), {
    _id: userKey(name), appId: APPID, openId: name, nickname, personalPhone, phone: '13900139000', role: 'user', createdAt: OPEN, updatedAt: OPEN,
  })
  seedUser('owner', '小明')
  seedUser('other', '小陈')
  seedUser('verifier', '裁判')
  seedUser('legacy', '老用户', '')
  const call = (openId: string, action: string, fields = {}, app = APPID) => createActivityRegistrationService({
    store, now: clock, logger, context: () => ({ APPID: app, OPENID: openId }), groupLink: async () => group,
  })({ action: 'activityRegistrations.' + action, ...fields })
  const owner = (action: string, fields = {}) => call('owner', action, fields)
  const verifier = (action: string, fields = {}) => call('verifier', action, fields)
  const roster = (token: string, fields = {}) => createAdminActivityRegistrationService({ store, authorize: check, logger })({ action: 'activityRegistrations.listAdmin', activityId: A, token, ...fields })
  const publicActivity = () => createActivityService({ store, authorize: check, now: clock, logger })({ action: 'activities.getPublic', id: A })
  const users = createAdminUserService({ store: { ...store, transaction: store.atomic }, authorize: check, now: () => new Date(time).toISOString(), logger })
  const setVerifier = (enabled: boolean) => users({ action: 'users.setActivityVerifierAdmin', token: 'admin', id: userKey('verifier'), expectedUpdatedAt: collections.users.get(userKey('verifier')).updatedAt, requestId: (enabled ? 'a' : 'b').repeat(32), activityVerifier: enabled })
  return { collections, owner, verifier, advance, call, roster, setVerifier, seedUser, publicActivity }
}

test('per-activity sign-up is unique under retries and discloses the code and group image only to its owner', async () => {
  const f = fixture()
  assert.equal((await f.call('', 'join', { activityId: A, expectedVersion: 0 })).error.code, 'AUTH_REQUIRED')
  assert.equal((await f.call('owner', 'join', { activityId: A, expectedVersion: 0 }, 'wx-other')).error.code, 'APP_MISMATCH')
  assert.equal((await f.call('legacy', 'join', { activityId: A, expectedVersion: 0 })).error.code, 'PROFILE_INCOMPLETE')
  assert.equal((await f.owner('getMine', { activityId: A, userId: userKey('other') })).error.code, 'INVALID_ARGUMENT')
  const input = { activityId: A, expectedVersion: 0 }
  const results = await Promise.all([f.owner('join', input), f.owner('join', input)])
  const first = parseActivityRegistrationState(results[0], A)
  assert.deepEqual(results[0], results[1])
  assert.equal(first.groupUrl, group)
  const second = await f.owner('join', { ...input, activityId: B })
  assert.notEqual(results[0].code, second.code)
  assert.equal(f.collections.activityRegistrations.size, 2)
  const stranger = await f.call('other', 'getMine', { activityId: A })
  assert.equal(stranger.registration, null)
  assert.equal(stranger.code, '')
  assert.equal(stranger.groupUrl, '')
  const pub = await f.publicActivity()
  assert.equal(pub.ok, true)
  assert.equal(pub.activity.groupUrl, undefined)
  assert.equal(parseMyActivityRegistrations(await f.owner('listMine')).total, 2)
  const own = JSON.stringify(await f.owner('listMine'))
  for (const secret of [first.code, group, phone, userKey('owner')]) assert.equal(own.includes(secret), false)
})

test('cancelling invalidates the old QR, a stale retry cannot recreate it, and rejoining issues a new one', async () => {
  const f = fixture()
  assert.equal((await f.setVerifier(true)).ok, true)
  const original = await f.owner('join', { activityId: A, expectedVersion: 0 })
  const cancel = { activityId: A, expectedVersion: original.registration.version }
  const cancelled = await f.owner('cancel', cancel)
  assert.equal(cancelled.registration.status, 'cancelled')
  assert.equal(cancelled.code, '')
  assert.equal(cancelled.groupUrl, '')
  assert.deepEqual(await f.owner('cancel', cancel), cancelled)
  assert.equal((await f.owner('join', { activityId: A, expectedVersion: 0 })).error.code, 'CONFLICT')
  const again = await f.owner('join', { activityId: A, expectedVersion: cancelled.registration.version })
  assert.equal(again.registration.id, original.registration.id)
  assert.notEqual(again.code, original.code)
  assert.equal((await f.owner('cancel', cancel)).error.code, 'CONFLICT')
  f.advance(START)
  assert.equal((await f.verifier('inspect', { code: original.code })).error.code, 'INVALID_CODE')
  assert.equal((await f.verifier('inspect', { code: again.code })).ok, true)
  f.collections.activities.get(A).displayEnabled = false
  assert.equal((await f.verifier('inspect', { code: again.code })).error.code, 'INVALID_CODE')
  assert.equal((await f.owner('getMine', { activityId: A })).error.code, 'NOT_FOUND')
  assert.equal(parseMyActivityRegistrations(await f.owner('listMine')).registrations[0].visible, false)
})

test('only an authorized verifier can inspect and commit, even after preview; duplicates preserve the first receipt', async () => {
  const f = fixture()
  const joined = await f.owner('join', { activityId: A, expectedVersion: 0 })
  const input = { code: joined.code }
  assert.equal((await f.verifier('inspect', input)).error.code, 'FORBIDDEN')
  assert.equal((await f.setVerifier(true)).ok, true)
  assert.equal((await f.verifier('inspect', input)).error.code, 'CHECKIN_CLOSED')
  f.advance('2026-12-11T03:30:00.000Z')
  const inspected = parseActivityInspection(await f.verifier('inspect', input), joined.code)
  assert.equal(inspected.participant, '小明')
  assert.equal(inspected.registration.status, 'registered')
  assert.equal(JSON.stringify(inspected).includes(phone), false)
  assert.equal((await f.setVerifier(false)).ok, true)
  const submit = { ...input, expectedVersion: inspected.registration.version }
  assert.equal((await f.verifier('checkIn', submit)).error.code, 'FORBIDDEN')
  assert.equal((await f.owner('getMine', { activityId: A })).registration.status, 'registered')
  f.seedUser('authorized', '现场工作人员')
  f.collections.users.get(userKey('authorized')).activityVerifier = true
  const results = await Promise.all([f.call('authorized', 'checkIn', submit), f.call('authorized', 'checkIn', submit)])
  assert.deepEqual(results[0], results[1])
  assert.equal(parseActivityInspection(results[0], joined.code, true).registration.checkedInAt, '2026-12-11T03:30:00.000Z')
  const row = f.collections.activityRegistrations.get(joined.registration.id)
  assert.equal(row.checkedInBy, userKey('authorized'))
  assert.equal(row.version, 2)
  f.advance('2026-12-11T05:31:00.000Z')
  assert.deepEqual(await f.call('authorized', 'checkIn', submit), results[0])
  assert.equal((await f.owner('getMine', { activityId: A })).code, '')
  assert.equal((await f.owner('cancel', { activityId: A, expectedVersion: 2 })).error.code, 'CANCELLATION_CLOSED')
  const roster = parseAdminActivityRegistrations(await f.roster('admin', { query: '8000', status: 'checkedIn' }), A)
  assert.equal(roster.total, 1)
  assert.equal(roster.registrations[0].phone, phone)
  assert.match(roster.registrations[0].verifier, /^现场工作人员/)
})

test('roster is authorized, scoped, searchable and paged; recovery rejects orphan records and refreshes restored codes', async () => {
  const f = fixture()
  for (let i = 0; i < 21; i++) {
    f.seedUser('test' + i)
    assert.equal((await f.call('test' + i, 'join', { activityId: A, expectedVersion: 0 })).ok, true)
  }
  await f.owner('join', { activityId: B, expectedVersion: 0 })
  assert.equal((await f.roster('')).error.code, 'UNAUTHORIZED')
  const first = await f.roster('admin')
  assert.equal(parseAdminActivityRegistrations(first, A).total, 21)
  assert.equal(first.registrations.length, 20)
  const last = await f.roster('admin', { cursor: first.nextCursor })
  assert.equal(last.registrations.length, 1)
  assert.equal((await f.roster('admin', { query: 'tEst20' })).total, 1)
  await f.call('test20', 'cancel', { activityId: A, expectedVersion: 1 })
  assert.equal((await f.roster('admin', { cursor: first.nextCursor })).error.code, 'CONFLICT')
  const data = Object.fromEntries(COLLECTIONS.map((name: string) => [name, [...(f.collections[name]?.values() || [])]]))
  const validated = validateData(data)
  const record = f.collections.activityRegistrations.get(registrationId(A, userKey('test19')))
  const old = { ...data }; delete old.activityRegistrations
  assert.deepEqual(validateData(old).activityRegistrations, [])
  assert.throws(() => validateData({ ...data, activities: [] }), /报名活动/)
  assert.throws(() => validateData({ ...data, activityRegistrations: [{ ...record, codeNonce: null }] }), /报名或签到记录格式/)
  const restored = materialize(validated, validateData(old)).activityRegistrations.find((r: any) => r._id === record._id)
  assert.equal(restored.version, record.version + 1)
  assert.notEqual(codeFor(restored), codeFor(record))
})

test('activity mutations are rejected while recovery holds a lock', async () => {
  const memory = createRecoveryMemory()
  const now = at(OPEN)
  memory.collections.platformSettings.set('recovery_control', { _id: 'recovery_control', lock: { owner: 'restore', until: now + 60_000 } })
  const guard = createRecoveryGuard({ control: memory.control, now: () => now })
  for (const action of ['join', 'cancel', 'checkIn']) {
    const result = await guard({ action: 'activityRegistrations.' + action }, () => assert.fail('must not run'), false)
    assert.equal(result.error.code, 'SERVICE_MAINTENANCE')
  }
})
