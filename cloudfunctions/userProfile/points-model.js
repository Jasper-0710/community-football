'use strict'

const { createHash } = require('node:crypto')
const ACCOUNTS = 'pointsAccounts', LEDGER = 'pointsLedger'
const USER_ID = /^[a-f0-9]{64}$/, REQUEST_ID = /^[a-f0-9]{32}$/
const ACTIVITY_ID = /^a_[a-f0-9]{32}$/, REGISTRATION_ID = /^ar_[a-f0-9]{32}$/
const ORDER_ID = /^po_[a-f0-9]{32}$/
const LIMIT = 1000000, PAGE_SIZE = 20
const hash = value => createHash('sha256').update(value).digest('hex')
const entryId = (operator, requestId) => 'pt_' + hash(JSON.stringify([operator, requestId])).slice(0, 48)
const matches = (regex, value) => typeof value === 'string' && regex.test(value)
const count = (value, min = 0) => Number.isSafeInteger(value) && value >= min
const label = (value, max) => typeof value === 'string' && value.length <= max && value === value.trim() && Boolean(value)
const deltaValid = value => Number.isSafeInteger(value) && value !== 0 && Math.abs(value) <= LIMIT
const iso = value => typeof value === 'string' && count(Date.parse(value)) && new Date(value).toISOString() === value
const validAccount = row => Boolean(row && matches(USER_ID, row._id) && count(row.balance) && count(row.sequence, 1))
const manualKind = row => row.kind === (row.delta > 0 ? 'adminGrant' : 'adminDeduct')
const validEntry = row => Boolean(row && matches(USER_ID, row.userId) && matches(REQUEST_ID, row.requestId)
  && label(row.operator, 64) && row._id === entryId(row.operator, row.requestId)
  && count(row.sequence, 1) && count(row.balance) && count(row.epoch)
  && deltaValid(row.delta) && label(row.reason, 200) && iso(row.createdAt)
  && (manualKind(row) ? row.orderId === undefined && (row.activityId === null && row.registrationId === null && row.activityTitle === null
    || matches(ACTIVITY_ID, row.activityId) && matches(REGISTRATION_ID, row.registrationId) && label(row.activityTitle, 200))
    : matches(ORDER_ID, row.orderId) && row.activityId === null && row.registrationId === null && row.activityTitle === null
      && (row.delta > 0 ? row.kind === 'rewardRefund' : ['rewardExchange', 'rewardDraw'].includes(row.kind))))

class PointsError extends Error { constructor(code, message) { super(message); this.code = code } }
function fail(code, message) { throw new PointsError(code, message) }
function fields(event, allowed) {
  if (!event || typeof event !== 'object' || Array.isArray(event) || Object.keys(event).some(key => !['action', 'userInfo', 'tcbContext', ...allowed].includes(key))) fail('INVALID_ARGUMENT', '积分请求包含不支持的字段。')
}
function view(row, admin) {
  const { _id: id, kind, delta, balance, sequence, reason, createdAt, activityTitle } = row
  return { id, kind, delta, balance, sequence, reason, createdAt, activityTitle,
    ...(row.orderId ? { orderId: row.orderId } : {}),
    ...(admin ? { operator: row.operator, requestId: row.requestId, activityId: row.activityId, registrationId: row.registrationId } : {}) }
}
module.exports = { ACCOUNTS, LEDGER, USER_ID, REQUEST_ID, ACTIVITY_ID, REGISTRATION_ID, ORDER_ID, PAGE_SIZE, LIMIT,
  hash, entryId, matches, count, label, deltaValid, iso, validAccount, validEntry, PointsError, fail, fields, view }
