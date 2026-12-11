import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { parseActivityVerifierAck, parseManagedUserPage, type ManagedUser } from '../src/domain/activity-verifier'

const require = createRequire(import.meta.url)
const { createAdminUserService, APP_ID } = require('../cloudfunctions/adminAuth/users.js')
const { createContentMemoryStore } = require('./helpers/content-store.cjs')
const USER_ID = (number: number) => number.toString(16).padStart(64, '0')
const BASE_TIME = Date.parse('2026-12-01T00:00:00.000Z')

function fixture(count = 2) {
  const memory = createContentMemoryStore()
  for (let index = 0; index < count; index++) {
    const id = USER_ID(index + 1)
    memory.collections.users.set(id, {
      _id: id, appId: APP_ID, openId: `private-openid-${index + 1}`,
      nickname: index === 0 ? '上海球迷' : `活动用户 ${index + 1}`,
      personalPhone: index === 0 ? '+8613800000000' : index === 1 ? '' : `1390000${String(index + 1).padStart(4, '0')}`,
      phone: 'legacy-team-contact',
      role: index === 0 ? 'leader' : 'user', activityVerifier: false,
      createdAt: new Date(BASE_TIME + index * 1000).toISOString(),
      updatedAt: new Date(BASE_TIME + index * 1000).toISOString(),
      activityVerifierHistory: [{ actor: 'private-audit-data' }],
    })
  }
  const state = { allowed: true, time: BASE_TIME + 60_000 }
  const store = {
    ...memory.store,
    transaction: (callback: (tx: any) => Promise<unknown>) => memory.store.atomic(callback),
  }
  const service = createAdminUserService({
    store,
    authorize: async token => state.allowed && token === 'admin-session'
      ? { ok: true, admin: { username: 'operator' } }
      : { ok: false, error: { code: 'UNAUTHORIZED', message: '请登录管理后台。' } },
    expectedAppId: APP_ID,
    now: () => new Date(state.time++).toISOString(),
    logger: { error() {} },
  })
  const call = (event: Record<string, unknown>) => service({ token: 'admin-session', ...event })
  return { ...memory, state, service, call }
}

function validUser(id = USER_ID(1)): ManagedUser {
  return {
    id, nickname: '上海球迷', phone: '+8613800000000', role: 'leader', activityVerifier: false,
    createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
  }
}

test('admin user search is authenticated, filters by nickname or phone, pages deterministically, and returns a private-field projection', async () => {
  const f = fixture(45)
  const denied = await f.service({ action: 'users.listAdmin', query: '' })
  assert.equal(denied.error.code, 'UNAUTHORIZED')

  const first = await f.call({ action: 'users.listAdmin', query: '' })
  const page = parseManagedUserPage(first)
  assert.equal(page.total, 45)
  assert.equal(page.users.length, 20)
  assert.ok(page.nextCursor)
  assert.equal(page.users[0].id, USER_ID(45), 'newer users sort first')
  for (const user of page.users as unknown as Record<string, unknown>[]) {
    for (const field of ['openId', 'appId', 'avatarFileId', 'personalPhone', 'favorites', 'activityVerifierHistory', 'activityVerifierRequests']) {
      assert.equal(field in user, false)
    }
  }

  const second = parseManagedUserPage(await f.call({ action: 'users.listAdmin', query: '', cursor: page.nextCursor! }))
  assert.equal(second.users.length, 20)
  assert.equal(new Set([...page.users, ...second.users].map(user => user.id)).size, 40)
  const phoneMatches = parseManagedUserPage(await f.call({ action: 'users.listAdmin', query: '+86 13800000000' }))
  assert.deepEqual(phoneMatches.users.map(user => user.id), [USER_ID(1)])
  assert.equal(phoneMatches.users[0].phone, '+8613800000000', 'legacy team contact is not returned as a personal phone')
  assert.deepEqual(parseManagedUserPage(await f.call({ action: 'users.listAdmin', query: 'legacy-team-contact' })).users, [])
  const nicknameMatches = parseManagedUserPage(await f.call({ action: 'users.listAdmin', query: '  上海球迷 ' }))
  assert.deepEqual(nicknameMatches.users.map(user => user.id), [USER_ID(1)])
  assert.equal((await f.call({ action: 'users.listAdmin', query: 'x'.repeat(81) })).error.code, 'INVALID_ARGUMENT')
  assert.equal((await f.call({ action: 'users.listAdmin', query: '', userId: USER_ID(1) })).error.code, 'INVALID_ARGUMENT')
})

test('search cursors reject stale snapshots instead of silently skipping or duplicating users', async () => {
  const f = fixture(25)
  const first = parseManagedUserPage(await f.call({ action: 'users.listAdmin', query: '' }))
  const user = f.collections.users.get(USER_ID(25))
  f.collections.users.set(USER_ID(25), { ...user, nickname: '更新昵称', updatedAt: '2026-12-02T00:00:00.000Z' })
  const stale = await f.call({ action: 'users.listAdmin', query: '', cursor: first.nextCursor })
  assert.equal(stale.error.code, 'CONFLICT')
})

test('only an administrator can grant or revoke verifier access; updates are versioned, audited, and idempotent', async () => {
  const f = fixture()
  const id = USER_ID(1), before = f.collections.users.get(id)
  const input = { action: 'users.setActivityVerifierAdmin', id, expectedUpdatedAt: before.updatedAt, requestId: 'a'.repeat(32), activityVerifier: true }

  f.state.allowed = false
  assert.equal((await f.call(input)).error.code, 'UNAUTHORIZED')
  assert.deepEqual(f.collections.users.get(id), before)
  f.state.allowed = true

  const granted = await f.call(input)
  const ack = parseActivityVerifierAck(granted, input.requestId, id)
  assert.equal(ack.changed, true)
  assert.equal(ack.user.activityVerifier, true)
  assert.equal(f.collections.users.get(id).activityVerifierChangedBy, 'operator')
  assert.deepEqual(f.collections.users.get(id).activityVerifierHistory.at(-1), {
    granted: true, at: f.collections.users.get(id).activityVerifierChangedAt, actor: 'operator', requestId: input.requestId,
  })
  assert.equal(f.collections.users.get(id).activityVerifierRequests.length, 1)

  const repeated = await f.call(input)
  assert.deepEqual(repeated, granted)
  assert.equal(f.collections.users.get(id).activityVerifierHistory.length, 2, 'retry does not duplicate audit')
  assert.equal((await f.call({ ...input, activityVerifier: false })).error.code, 'CONFLICT', 'a request ID cannot be reused with another operation')

  const current = f.collections.users.get(id)
  const revokedInput = { ...input, expectedUpdatedAt: current.updatedAt, requestId: 'b'.repeat(32), activityVerifier: false }
  const revoked = parseActivityVerifierAck(await f.call(revokedInput), revokedInput.requestId, id)
  assert.equal(revoked.changed, true)
  assert.equal(revoked.user.activityVerifier, false)
  assert.equal(f.collections.users.get(id).activityVerifierHistory.at(-1).granted, false)
  assert.equal((await f.call({ ...input, requestId: 'c'.repeat(32) })).error.code, 'CONFLICT', 'stale editor cannot restore the grant')
})

test('no-op verifier updates are acknowledged without changing profile version, while malformed receipts are rejected', async () => {
  const f = fixture()
  const id = USER_ID(1), user = f.collections.users.get(id)
  const input = { action: 'users.setActivityVerifierAdmin', id, expectedUpdatedAt: user.updatedAt, requestId: 'd'.repeat(32), activityVerifier: false }
  const ack = parseActivityVerifierAck(await f.call(input), input.requestId, id)
  assert.equal(ack.changed, false)
  assert.equal(ack.user.updatedAt, user.updatedAt)
  assert.deepEqual(f.collections.users.get(id).activityVerifierHistory, user.activityVerifierHistory)
  assert.throws(() => parseActivityVerifierAck({ ok: true, requestId: input.requestId, changed: false, user: validUser(USER_ID(2)) }, input.requestId, id))
  assert.throws(() => parseManagedUserPage({ ok: true, users: [{ ...validUser(), phone: 'private-invalid' }], total: 1, nextCursor: null }))
})
