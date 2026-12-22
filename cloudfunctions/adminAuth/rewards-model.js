'use strict'

const M = require('./points-model')
const REWARDS = 'pointsRewards', ORDERS = 'pointsOrders', COUNTS = 'pointsDrawCounts'
const REWARD_ID = /^pw_[a-f0-9]{32}$/
const ORDER_ID = /^po_[a-f0-9]{32}$/
const CLAIM_CODE = /^(?:DH|CJ)_\d{8}_[A-Za-z0-9]{2,20}_\d{8}$/
const ACTIVITY_CODE = /^[A-Za-z0-9]{2,20}$/
const KINDS = ['exchange', 'draw']
const STATUSES = ['pending', 'redeemed', 'cancelled', 'lost']
const MAX_STOCK = 1_000_000, ODDS = 10_000
const orderId = (userId, requestId) => 'po_' + M.hash(`${userId}:${requestId}`).slice(0, 32)
const countId = (userId, rewardId) => 'pc_' + M.hash(`${userId}:${rewardId}`).slice(0, 48)
const integer = (value, min, max) => M.count(value, min) && value <= max
const isClaimCode = value => typeof value === 'string' && (ORDER_ID.test(value) || CLAIM_CODE.test(value))
const fallbackActivityCode = id => typeof id === 'string' ? id.replace(/^pw_/, '').slice(0, 8).toUpperCase() : 'REWARD'
const activityCode = row => ACTIVITY_CODE.test(row?.activityCode || '') ? row.activityCode.toUpperCase() : fallbackActivityCode(row?._id)
const image = value => {
  if (value === '') return true
  if (typeof value !== 'string' || value.length > 500 || /\s/.test(value)) return false
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password }
  catch { return false }
}
function validTerms(row) {
  return KINDS.includes(row.kind) && M.label(row.title, 100) && typeof row.description === 'string' && row.description.length <= 600
    && image(row.imageUrl) && (row.activityCode === undefined || row.activityCode === '' || ACTIVITY_CODE.test(row.activityCode))
    && integer(row.cost, 1, M.LIMIT) && typeof row.active === 'boolean'
    && M.iso(row.startAt) && M.iso(row.endAt) && row.startAt < row.endAt
}
function normalizePrize(p, id) {
  return { id:id ?? p?.id, name:p?.name, odds:p?.odds, stock:p?.stock, imageUrl:typeof p?.imageUrl === 'string' ? p.imageUrl : '', showInFront:p?.showInFront === true }
}
function validReward(row) {
  if (!row || !M.matches(REWARD_ID, row._id) || !M.count(row.version, 1) || !validTerms(row)
    || !M.iso(row.updatedAt) || !M.iso(row.createdAt)) return false
  if (row.kind === 'exchange') return integer(row.stock, 0, MAX_STOCK) && row.limit === 0 && row.prizes === null
  return row.stock === null && integer(row.limit, 1, 1000) && Array.isArray(row.prizes) && row.prizes.length > 0 && row.prizes.length <= 8
    && row.prizes.every((p,i) => {
      const prize = normalizePrize(p,i + 1)
      return p && prize.id === i + 1 && M.label(prize.name, 80) && integer(prize.odds, 0, ODDS) && integer(prize.stock, 0, MAX_STOCK)
        && image(prize.imageUrl) && (p.showInFront === undefined || typeof p.showInFront === 'boolean')
    })
    && row.prizes.reduce((sum,p) => sum+p.odds, 0) <= ODDS && (!row.active || row.prizes.some(p => p.odds > 0))
}
function validOrder(row) {
  if (!row || !M.matches(M.USER_ID, row.userId) || !M.matches(M.REQUEST_ID, row.requestId)
    || row._id !== orderId(row.userId, row.requestId) || !M.matches(REWARD_ID, row.rewardId) || !M.count(row.rewardVersion, 1)
    || !M.count(row.epoch) || !KINDS.includes(row.kind) || !STATUSES.includes(row.status) || !M.label(row.title, 100)
    || !integer(row.cost, 1, M.LIMIT) || !M.iso(row.createdAt) || row.sortKey !== `${row.createdAt}:${row._id}`
    || !M.matches(/^pt_[a-f0-9]{48}$/, row.debitId)) return false
  if (row.claimCode !== undefined && row.claimCode !== null && !isClaimCode(row.claimCode)) return false
  if (row.status === 'lost' && row.claimCode !== undefined && row.claimCode !== null) return false
  if (row.kind === 'exchange' ? row.prizeId !== null || row.prizeName !== null || row.status === 'lost'
    : row.status === 'lost' ? row.prizeId !== null || row.prizeName !== null : !integer(row.prizeId, 1, 8) || !M.label(row.prizeName, 80)) return false
  if (row.kind === 'exchange' ? row.drawRule !== null : !validDrawRule(row.drawRule,row.prizeId,row.prizeName)) return false
  if (row.status === 'lost' || row.status === 'pending') return row.settlement === null && row.refundId === null
  const s = row.settlement
  return s && M.label(s.operator, 32) && M.matches(M.REQUEST_ID, s.requestId) && M.iso(s.at) && s.at >= row.createdAt
    && M.count(s.epoch) && (row.status === 'cancelled' ? M.label(s.reason, 200) && M.matches(/^pt_[a-f0-9]{48}$/, row.refundId) : s.reason === null && row.refundId === null)
}
function validDrawRule(rule, prizeId, prizeName) {
  if (!rule || !integer(rule.limit,1,1000) || !integer(rule.sample,0,ODDS-1) || !Array.isArray(rule.prizes) || !rule.prizes.length || rule.prizes.length > 8
    || !rule.prizes.every((p,i) => p?.id === i+1 && M.label(p.name,80) && integer(p.odds,0,ODDS))) return false
  let total = 0
  const prize = rule.prizes.find(p => rule.sample < (total += p.odds))
  const odds = rule.prizes.reduce((n,p) => n+p.odds,0)
  return odds > 0 && odds <= ODDS && (prize?.id ?? null) === prizeId && (prize?.name ?? null) === prizeName
}
function validCount(row) {
  return row && M.matches(M.USER_ID,row.userId) && M.matches(REWARD_ID,row.rewardId) && row._id === countId(row.userId,row.rewardId) && integer(row.used,1,1000)
}
function availability(row, now) {
  if (!row.active) return 'inactive'
  if (now < Date.parse(row.startAt)) return 'scheduled'
  if (now >= Date.parse(row.endAt)) return 'ended'
  if (row.kind === 'exchange' ? row.stock === 0 : row.prizes.some(p => p.odds && p.stock === 0)) return 'soldOut'
  return 'available'
}
function rewardView(row, now) {
  const { _id: id, version, kind, title, description, imageUrl, startAt, endAt, active, cost, stock, limit, prizes } = row
  return { id, version, kind, title, description, imageUrl, activityCode:activityCode(row), startAt, endAt, active, cost, stock, limit,
    prizes:prizes === null ? null : prizes.map((p,i) => normalizePrize(p,i + 1)), availability: availability(row, now) }
}
function orderView(row, admin = false) {
  const { _id: id, rewardId, kind, title, prizeName, cost, status, createdAt, settlement } = row
  return { id, rewardId, kind, title, prizeName, cost, status, createdAt, settledAt: settlement?.at ?? null,
    cancelReason: status === 'cancelled' ? settlement.reason : null,
    claimCode: status === 'pending' ? row.claimCode || id : null, ...(admin ? { userId: row.userId, operator: settlement?.operator ?? null } : {}) }
}

module.exports = { REWARDS, ORDERS, COUNTS, REWARD_ID, ORDER_ID, CLAIM_CODE, ACTIVITY_CODE, KINDS, STATUSES, MAX_STOCK, ODDS,
  orderId, countId, integer, isClaimCode, activityCode, validTerms, validReward, validOrder, validCount, availability, rewardView, orderView, normalizePrize }
