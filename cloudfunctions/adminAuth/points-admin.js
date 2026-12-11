'use strict'

const M = require('./points-model')
const { pointsHandler, page, account, profileMatches, epochOf, maintenance, stale } = require('./points-read')
const { validRow: validRegistration } = require('./activity-registration-model')

function createAdminPointsService({ store, readControl, authorize, expectedAppId, now = Date.now, logger = console }) {
  async function target(read, event) {
    let userId = event.userId, registration = null, activity = null
    if (event.registrationId !== undefined) {
      if (!M.matches(M.REGISTRATION_ID, event.registrationId) || !M.matches(M.ACTIVITY_ID, event.activityId) || event.userId !== undefined) M.fail('INVALID_ARGUMENT', '报名积分目标无效。')
      registration = await read('activityRegistrations', event.registrationId)
      if (!validRegistration(registration) || registration.activityId !== event.activityId) M.fail('NOT_FOUND', '该活动下未找到此报名。')
      activity = await read('activities', registration.activityId)
      if (activity?._id !== event.activityId || !M.label(activity.title, 200)) M.fail('NOT_FOUND', '报名所属活动不存在。')
      userId = registration.userId
    } else if (event.activityId !== undefined || !M.matches(M.USER_ID, userId)) M.fail('INVALID_ARGUMENT', '用户积分目标无效。')
    if (!profileMatches(await read('users', userId), userId, expectedAppId)) M.fail('NOT_FOUND', '未找到该微信用户。')
    return { userId, registration, activity }
  }

  return pointsHandler(async event => {
    const auth = await authorize(event?.token)
    if (!auth?.ok) return auth || { ok: false, error: { code: 'UNAUTHORIZED', message: '请先登录管理后台。' } }
    const operator = auth.admin?.username
    if (auth.admin?.role !== 'admin' || !M.label(operator, 64)) M.fail('FORBIDDEN', '仅平台管理员可管理积分。')
    const targets = ['token', 'userId', 'registrationId', 'activityId']
    if (event.action === 'points.listAdmin') {
      M.fields(event, [...targets, 'cursor'])
      const { userId } = await target(store.read, event)
      return page({ store, readControl, userId, cursor: event.cursor, admin: true, now })
    }
    if (event.action !== 'points.adjustAdmin') M.fail('INVALID_ARGUMENT', '不支持的积分操作。')
    M.fields(event, [...targets, 'delta', 'reason', 'requestId', 'expectedSequence', 'epoch', 'confirmed'])
    const { delta, requestId, expectedSequence, epoch } = event
    const reason = typeof event.reason === 'string' ? event.reason.trim() : ''
    if (!M.deltaValid(delta) || !M.label(reason, 200) || !M.matches(M.REQUEST_ID, requestId)
      || !M.count(expectedSequence) || !M.count(epoch)) M.fail('INVALID_ARGUMENT', '请输入有效的整数积分、调整原因和请求信息。')
    if (event.confirmed !== true) M.fail('CONFIRMATION_REQUIRED', '请先确认本次积分调整。')
    const id = M.entryId(operator, requestId)
    // The recovery guard holds a write lease until this transaction returns.
    const state = await readControl()
    if (state?.lock?.until > now()) maintenance()
    if (epochOf(state) !== epoch) stale()
    return store.atomic(async tx => {
      const prior = await tx.get(M.LEDGER, id)
      const { userId, registration, activity } = await target(tx.get, event)
      if (prior) {
        if (!M.validEntry(prior) || prior._id !== id) throw new Error('Invalid points receipt')
        if (prior.userId !== userId || prior.registrationId !== (registration?._id ?? null) || prior.activityId !== (activity?._id ?? null)
          || prior.delta !== delta || prior.reason !== reason || prior.sequence !== expectedSequence + 1 || prior.epoch !== epoch) M.fail('CONFLICT', '此请求标识已用于另一笔积分调整。')
        return { ok: true, userId, replayed: true, entry: M.view(prior, true) }
      }
      const current = account(await tx.get(M.ACCOUNTS, userId), userId)
      if (current.balance + delta < 0) M.fail('INSUFFICIENT_POINTS', '积分余额不足，无法扣减。')
      if (current.sequence !== expectedSequence) stale()
      const balance = current.balance + delta, sequence = current.sequence + 1
      if (!M.count(balance) || !M.count(sequence, 1)) M.fail('POINTS_LIMIT', '积分余额或流水数量已达到上限。')
      const entry = { _id: id, userId, sequence, balance, delta, reason, requestId, operator, epoch,
        kind: delta > 0 ? 'adminGrant' : 'adminDeduct', createdAt: new Date(now()).toISOString(),
        registrationId: registration?._id ?? null, activityId: activity?._id ?? null, activityTitle: activity?.title ?? null }
      await tx.set(M.ACCOUNTS, userId, { _id: userId, balance, sequence })
      await tx.set(M.LEDGER, id, entry)
      return { ok: true, userId, replayed: false, entry: M.view(entry, true) }
    })
  }, logger)
}

module.exports = { createAdminPointsService }
