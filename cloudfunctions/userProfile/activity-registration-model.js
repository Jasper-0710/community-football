'use strict'

const { createHash } = require('node:crypto')
const COLLECTION = 'activityRegistrations'
const ACTIVITY = /^a_[a-f0-9]{32}$/
const REGISTRATION = /^ar_[a-f0-9]{32}$/
const USER = /^[a-f0-9]{64}$/
const NONCE = /^[a-f0-9]{48}$/
const CODE = /^cfact1:(ar_[a-f0-9]{32}):([a-f0-9]{40})$/
const hash = value => createHash('sha256').update(value).digest('hex')
const registrationId = (activityId, userId) => 'ar_' + hash(activityId + ':' + userId).slice(0, 32)
const codeFor = row => 'cfact1:' + row._id + ':' + hash('cfact1:' + row._id + ':' + row.codeNonce).slice(0, 40)
const visible = activity => activity?.status === 'published' && activity.displayEnabled === true && !activity.deletedAt
const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
const phone = value => typeof value === 'string' && /^\+?\d{7,15}$/.test(value) ? value : ''
const active = row => row?.status === 'registered' || row?.status === 'checkedIn'

function validRow(row) {
  return Boolean(row && typeof row.activityId === 'string' && ACTIVITY.test(row.activityId) && typeof row.userId === 'string' && USER.test(row.userId)
    && row._id === registrationId(row.activityId, row.userId) && Number.isSafeInteger(row.version) && row.version > 0
    && typeof row.nickname === 'string' && row.nickname.trim() && Array.from(row.nickname).length <= 30 && phone(row.phone)
    && timestamp(row.registeredAt) && timestamp(row.updatedAt) && row.updatedAt >= row.registeredAt
    && (row.status === 'cancelled' && row.codeNonce === null && row.cancelledAt === row.updatedAt
      || active(row) && typeof row.codeNonce === 'string' && NONCE.test(row.codeNonce) && row.cancelledAt === null)
    && (row.status === 'checkedIn' ? row.checkedInAt === row.updatedAt && typeof row.checkedInBy === 'string' && USER.test(row.checkedInBy)
      : row.checkedInAt === null && row.checkedInBy === null))
}

function listPage(rows, cursor) {
  const stamp = hash(JSON.stringify(rows.map(row => [row.id, row.version]))).slice(0, 32)
  let offset = 0
  if (cursor !== undefined) {
    if (typeof cursor !== 'string' || !/^[a-f0-9]{32}:\d{1,6}$/.test(cursor)) fail('INVALID_ARGUMENT', '分页位置无效，请刷新。')
    const [key, value] = cursor.split(':')
    offset = Number(value)
    if (key !== stamp) fail('CONFLICT', '报名记录已变更，请刷新列表。')
    if (!offset || offset % 20 || offset >= rows.length) fail('INVALID_ARGUMENT', '分页位置无效，请刷新。')
  }
  return { ok: true, registrations: rows.slice(offset, offset + 20), total: rows.length, nextCursor: offset + 20 < rows.length ? stamp + ':' + (offset + 20) : null }
}

function view(row) {
  return { id: row._id, activityId: row.activityId, version: row.version, status: row.status, registeredAt: row.registeredAt, cancelledAt: row.cancelledAt, checkedInAt: row.checkedInAt }
}
class ActivityRegistrationError extends Error { constructor(code, message) { super(message); this.code = code } }
function fail(code, message) { throw new ActivityRegistrationError(code, message) }
function fields(event, allowed) {
  if (!event || typeof event !== 'object' || Array.isArray(event) || Object.keys(event).some(k => !['action', 'userInfo', 'tcbContext', ...allowed].includes(k))) fail('INVALID_ARGUMENT', '活动报名请求包含无效字段。')
}

module.exports = { COLLECTION, ACTIVITY, CODE, hash, registrationId, codeFor, visible, phone, active, validRow, listPage, view, ActivityRegistrationError, fail, fields }
