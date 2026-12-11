'use strict'

const M = require('./points-model')

const stale = () => M.fail('CONFLICT', '积分记录已变化，请刷新后重试。')
const maintenance = () => M.fail('SERVICE_MAINTENANCE', '平台正在备份或恢复，请稍后重试。')
const epochOf = state => state?.epoch || 0
function account(row, id) {
  if (!row) return { balance: 0, sequence: 0 }
  if (!M.validAccount(row) || row._id !== id) throw new Error('Invalid points account')
  return row
}
function profileMatches(user, id, appId) {
  return user?._id === id && user.appId === appId && typeof user.openId === 'string' && Boolean(user.openId)
    && M.hash(`${appId}:${user.openId}`) === id
}

async function page({ store, readControl, userId, cursor, admin, now }) {
  const before = await readControl(), epoch = epochOf(before)
  if (before?.lock?.until > now()) maintenance()
  const { balance, sequence } = account(await store.read(M.ACCOUNTS, userId), userId)
  let through = sequence
  if (cursor !== undefined) {
    if (typeof cursor !== 'string' || !/^\d{1,16}:[1-9]\d{0,15}$/.test(cursor)) M.fail('INVALID_ARGUMENT', '积分分页位置无效。')
    const [pageEpoch, upper] = cursor.split(':').map(Number)
    if (pageEpoch !== epoch || !M.count(upper, 1) || upper >= sequence) stale()
    through = upper
  }
  const rows = through ? await store.list(userId, through, M.PAGE_SIZE) : []
  const after = await readControl()
  if (after?.lock?.until > now()) maintenance()
  if (epochOf(after) !== epoch) stale()
  if (rows.length !== Math.min(through, M.PAGE_SIZE) || rows.some((row, index) => !M.validEntry(row) || row.userId !== userId
    || row.sequence !== through - index || (index === 0 && through === sequence && row.balance !== balance))) throw new Error('Invalid points ledger page')
  return { ok: true, balance, sequence, entries: rows.map(row => M.view(row, admin)),
    nextCursor: through > M.PAGE_SIZE ? `${epoch}:${through - M.PAGE_SIZE}` : null, ...(admin ? { userId, epoch } : {}) }
}

function pointsHandler(handler, logger) {
  return async event => {
    try { return await handler(event) }
    catch (error) {
      if (error instanceof M.PointsError) return { ok: false, error: { code: error.code, message: error.message } }
      logger?.error?.('[points] operation unavailable')
      return { ok: false, error: { code: 'SERVICE_UNAVAILABLE', message: '积分服务暂不可用，请重试。' } }
    }
  }
}

function createMyPointsService({ store, readControl, context, expectedAppId, now = Date.now, logger = console }) {
  return pointsHandler(async event => {
    M.fields(event, ['cursor'])
    if (event.action !== 'points.listMine') M.fail('INVALID_ARGUMENT', '不支持的积分操作。')
    const wx = context()
    if (typeof wx?.OPENID !== 'string' || !wx.OPENID || wx.APPID !== expectedAppId) M.fail('AUTH_REQUIRED', '请先登录微信小程序。')
    const userId = M.hash(`${wx.APPID}:${wx.OPENID}`)
    if (!profileMatches(await store.read('users', userId), userId, expectedAppId)) M.fail('AUTH_REQUIRED', '请先登录微信小程序。')
    return page({ store, readControl, userId, cursor: event.cursor, admin: false, now })
  }, logger)
}

module.exports = { createMyPointsService, pointsHandler, page, account, profileMatches, epochOf, maintenance, stale }
