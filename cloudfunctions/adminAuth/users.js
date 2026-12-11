'use strict'

const { createHash } = require('node:crypto')
const APP_ID = 'wx3230f06c755cef3a'
const USER_ID = /^[a-f0-9]{64}$/
const REQUEST_ID = /^[a-f0-9]{32}$/
const ROLES = new Set(['user', 'leader', 'admin'])

class UserAdminError extends Error {
  constructor(code, message) { super(message); this.code = code }
}
function fail(code, message) { throw new UserAdminError(code, message) }
function fields(event, allowed) {
  if (!event || typeof event !== 'object' || Array.isArray(event) || Object.keys(event).some(key => !allowed.includes(key))) fail('INVALID_ARGUMENT', '请求包含不支持的字段。')
}
function normalizeQuery(value) {
  if (typeof value !== 'string' || value.length > 80) fail('INVALID_ARGUMENT', '查询内容无效。')
  return value.trim().normalize('NFKC').toLocaleLowerCase()
}
function phone(value) {
  if (typeof value !== 'string' || !value.trim()) return ''
  const normalized = value.trim().replace(/[\s()-]/g, '')
  const digits = normalized.startsWith('+') ? normalized.slice(1) : normalized
  return /^\+?\d+$/.test(normalized) && digits.length >= 7 && digits.length <= 15 ? normalized : ''
}
function view(user) {
  return {
    id: user._id,
    nickname: typeof user.nickname === 'string' ? user.nickname : '',
    phone: phone(user.personalPhone),
    role: ROLES.has(user.role) ? user.role : 'user',
    activityVerifier: user.activityVerifier === true,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  }
}
function digest(value) { return createHash('sha256').update(JSON.stringify(value)).digest('hex') }
function createAdminUserService({ store, authorize, expectedAppId = APP_ID, now = () => new Date().toISOString(), logger = console }) {
  return async event => {
    try {
      const auth = await authorize(event?.token)
      if (!auth.ok) return auth
      if (!['users.listAdmin', 'users.setActivityVerifierAdmin'].includes(event?.action)) fail('INVALID_ARGUMENT', '不支持的用户管理请求。')

      if (event.action === 'users.listAdmin') {
        fields(event, ['action', 'token', 'userInfo', 'tcbContext', 'query', 'cursor'])
        const query = normalizeQuery(event.query ?? '')
        const rows = (await store.scan('users')).filter(user => user && USER_ID.test(user._id)
          && user.appId === expectedAppId && typeof user.openId === 'string' && user.openId
          && ROLES.has(user.role) && typeof user.createdAt === 'string' && Number.isFinite(Date.parse(user.createdAt))
          && typeof user.updatedAt === 'string' && Number.isFinite(Date.parse(user.updatedAt)))
        const phoneQuery = query.replace(/\D/g, '')
        const matches = rows.filter(user => {
          if (!query) return true
          const nickname = (typeof user.nickname === 'string' ? user.nickname : '').normalize('NFKC').toLocaleLowerCase()
          if (nickname.includes(query)) return true
          return phoneQuery.length >= 3 && phone(user.personalPhone).replace(/\D/g, '').includes(phoneQuery)
        }).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b._id.localeCompare(a._id))
        const stamp = digest(matches.map(user => [user._id, user.updatedAt, user.activityVerifier === true])).slice(0, 32)
        let offset = 0
        if (event.cursor != null) {
          if (typeof event.cursor !== 'string' || !/^[a-f0-9]{32}:\d{1,6}$/.test(event.cursor)) fail('INVALID_ARGUMENT', '分页位置无效，请重新查询。')
          const [key, index] = event.cursor.split(':')
          offset = Number(index)
          if (key !== stamp) fail('CONFLICT', '用户资料已更新，请重新查询。')
          if (!offset || offset % 20 || offset >= matches.length) fail('INVALID_ARGUMENT', '分页位置无效，请重新查询。')
        }
        return { ok: true, users: matches.slice(offset, offset + 20).map(view), total: matches.length, nextCursor: offset + 20 < matches.length ? `${stamp}:${offset + 20}` : null }
      }

      fields(event, ['action', 'token', 'userInfo', 'tcbContext', 'id', 'expectedUpdatedAt', 'requestId', 'activityVerifier'])
      if (typeof event.id !== 'string' || !USER_ID.test(event.id)
        || typeof event.expectedUpdatedAt !== 'string' || !Number.isFinite(Date.parse(event.expectedUpdatedAt))
        || typeof event.requestId !== 'string' || !REQUEST_ID.test(event.requestId)
        || typeof event.activityVerifier !== 'boolean') fail('INVALID_ARGUMENT', '核验员授权信息无效，请重新读取用户资料。')
      const payload = { action: event.action, id: event.id, expectedUpdatedAt: event.expectedUpdatedAt, activityVerifier: event.activityVerifier }
      const fingerprint = digest(payload)
      return await store.transaction(async tx => {
        const user = await tx.get('users', event.id)
        if (!user || user._id !== event.id || user.appId !== expectedAppId || typeof user.openId !== 'string' || !user.openId || !ROLES.has(user.role)) fail('NOT_FOUND', '该用户不存在或资料不完整。')
        const previous = (user.activityVerifierRequests || []).find(record => record.id === event.requestId)
        if (previous) {
          if (previous.fingerprint !== fingerprint) fail('CONFLICT', '该请求标识已用于其他授权操作，请重新读取。')
          return { ok: true, requestId: event.requestId, changed: previous.changed, user: view({ ...user, activityVerifier: previous.activityVerifier, updatedAt: previous.updatedAt }) }
        }
        if (user.updatedAt !== event.expectedUpdatedAt) fail('CONFLICT', '用户资料已更新，请重新查询后再授权。')
        const at = now(), current = user.activityVerifier === true, changed = current !== event.activityVerifier
        const receipt = { id: event.requestId, fingerprint, activityVerifier: event.activityVerifier, changed, updatedAt: changed ? at : user.updatedAt }
        const next = {
          ...user,
          ...(changed ? {
            activityVerifier: event.activityVerifier,
            activityVerifierChangedAt: at,
            activityVerifierChangedBy: auth.admin?.username || 'admin',
            activityVerifierHistory: [...(Array.isArray(user.activityVerifierHistory) ? user.activityVerifierHistory : []), { granted: event.activityVerifier, at, actor: auth.admin?.username || 'admin', requestId: event.requestId }].slice(-100),
            updatedAt: at,
          } : {}),
          activityVerifierRequests: [...(Array.isArray(user.activityVerifierRequests) ? user.activityVerifierRequests : []), receipt].slice(-20),
        }
        await tx.set('users', event.id, next)
        return { ok: true, requestId: event.requestId, changed, user: view(next) }
      })
    } catch (error) {
      if (error instanceof UserAdminError) return { ok: false, error: { code: error.code, message: error.message } }
      logger?.error?.('[adminUsers] operation failed')
      return { ok: false, error: { code: 'SERVICE_UNAVAILABLE', message: '用户管理服务暂不可用，请重新读取后重试。' } }
    }
  }
}

module.exports = { createAdminUserService, UserAdminError, view, digest, APP_ID }
