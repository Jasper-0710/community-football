'use strict'

const { randomBytes, timingSafeEqual } = require('node:crypto')
const { userId, DEFAULT_APP_ID } = require('./service')
const { COLLECTION, ACTIVITY, CODE, registrationId, codeFor, visible, phone, active, listPage, view, ActivityRegistrationError, fail, fields } = require('./activity-registration-model')

const READ_ACTIONS = ['activityRegistrations.getMine', 'activityRegistrations.listMine', 'activityRegistrations.verifierStatus', 'activityRegistrations.inspect']
const enabledFor = (a, now) => visible(a) && a.registrationStartAt && a.registrationEndAt
  && now >= Date.parse(a.registrationStartAt) && now <= Date.parse(a.registrationEndAt) && now <= Date.parse(a.endAt)
const canCancel = (a, row, now) => row?.status === 'registered' && enabledFor(a, now) && now < Date.parse(a.startAt)
const liveCode = (a, row, now) => active(row) && visible(a) && now <= Date.parse(a.endAt)
const sorted = (a, b) => b.registeredAt.localeCompare(a.registeredAt) || a._id.localeCompare(b._id)

function createActivityRegistrationService({ store, context, expectedAppId = DEFAULT_APP_ID, groupLink, now = Date.now, logger = console }) {
  async function actor(get, identity, verifier = false) {
    const user = await get('users', identity.id)
    if (!user || user.appId !== identity.appId || user.openId !== identity.openId) fail('AUTH_REQUIRED', '请先登录微信小程序。')
    if (verifier && user.activityVerifier !== true) fail('FORBIDDEN', '此微信账号没有活动核验权限。')
    return user
  }

  async function group(a) {
    try {
      const url = a.groupImageId ? await groupLink(a._id, a.groupImageId) : a.groupUrl
      if (typeof url !== 'string' || url.length > 2000 || /\s/.test(url)) return ''
      const parsed = new URL(url)
      return parsed.protocol === 'https:' && !parsed.username && !parsed.password && !parsed.hash ? url : ''
    } catch { return '' }
  }

  async function mine(a, row, user, time) {
    const live = liveCode(a, row, time)
    return {
      ok: true, activityId: a._id, registration: row ? view(row) : null,
      registrationOpen: Boolean(enabledFor(a, time)), profileComplete: Boolean(user.nickname?.trim() && phone(user.personalPhone)),
      canCancel: Boolean(canCancel(a, row, time)), code: live ? codeFor(row) : '', groupUrl: live ? await group(a) : '',
    }
  }

  function visibleActivity(a) { if (!visible(a)) fail('NOT_FOUND', '活动不存在或暂未公开。') }

  async function lookup(event, get, time) {
    const parsed = typeof event.code === 'string' && CODE.exec(event.code)
    if (!parsed) fail('INVALID_CODE', '请扫描本人活动报名码。')
    const row = await get(COLLECTION, parsed[1])
    if (!active(row) || !timingSafeEqual(Buffer.from(event.code), Buffer.from(codeFor(row)))) fail('INVALID_CODE', '活动码已失效或不存在。')
    const activity = await get('activities', row.activityId)
    if (!visible(activity)) fail('INVALID_CODE', '活动已停用，当前活动码不可核验。')
    if (row.status !== 'checkedIn' && (time < Date.parse(activity.startAt) - 60 * 60 * 1000 || time > Date.parse(activity.endAt))) {
      fail('CHECKIN_CLOSED', '签到仅在活动开始前一小时至活动结束期间开放。')
    }
    return { row, activity }
  }

  function inspection(row, activity) {
    return { ok: true, registration: view(row), participant: row.nickname, title: activity.title, startAt: activity.startAt, endAt: activity.endAt }
  }

  return async event => {
    try {
      const wx = context()
      if (!wx?.OPENID || typeof wx.OPENID !== 'string' || !wx.APPID) fail('AUTH_REQUIRED', '请在微信小程序中登录。')
      if (wx.APPID !== expectedAppId) fail('APP_MISMATCH', '当前小程序不能办理活动报名。')
      const identity = { id: userId(wx.APPID, wx.OPENID), appId: wx.APPID, openId: wx.OPENID }
      const read = (name, id) => store.read(name, id)
      if (event.action === 'activityRegistrations.verifierStatus') {
        fields(event, [])
        const user = await actor(read, identity)
        return { ok: true, authorized: user.activityVerifier === true }
      }
      if (event.action === 'activityRegistrations.listMine') {
        fields(event, ['cursor'])
        await actor(read, identity)
        const rows = (await store.list({ userId: identity.id })).sort(sorted)
        const page = listPage(rows.map(view), event.cursor)
        page.registrations = await Promise.all(page.registrations.map(async row => {
          const a = await read('activities', row.activityId)
          const publiclyVisible = visible(a)
          return { ...row, title: publiclyVisible ? a.title : '已下架活动', startAt: publiclyVisible ? a.startAt : null, visible: Boolean(publiclyVisible) }
        }))
        return page
      }
      if (event.action === 'activityRegistrations.inspect' || event.action === 'activityRegistrations.checkIn') {
        const checking = event.action === 'activityRegistrations.checkIn'
        fields(event, checking ? ['code', 'expectedVersion'] : ['code'])
        if (checking && (!Number.isSafeInteger(event.expectedVersion) || event.expectedVersion < 1)) fail('INVALID_ARGUMENT', '请重新扫描活动码。')
        const perform = async (get, set) => {
          await actor(get, identity, true)
          const at = now()
          const { row, activity } = await lookup(event, get, at)
          if (!checking || row.status === 'checkedIn') return inspection(row, activity)
          if (event.expectedVersion !== row.version) fail('CONFLICT', '报名状态已变更，请重新扫码。')
          const iso = new Date(at).toISOString()
          const next = { ...row, status: 'checkedIn', version: row.version + 1, checkedInAt: iso, updatedAt: iso, checkedInBy: identity.id }
          await set(COLLECTION, next._id, next)
          return inspection(next, activity)
        }
        return checking ? await store.atomic(tx => perform(tx.get, tx.set)) : await perform(read)
      }
      const action = event.action
      if (!['activityRegistrations.getMine', 'activityRegistrations.join', 'activityRegistrations.cancel'].includes(action)) fail('INVALID_ARGUMENT', '不支持的活动报名操作。')
      const reading = action === 'activityRegistrations.getMine', joining = action === 'activityRegistrations.join'
      fields(event, reading ? ['activityId'] : ['activityId', 'expectedVersion'])
      if (typeof event.activityId !== 'string' || !ACTIVITY.test(event.activityId) || !reading && (!Number.isSafeInteger(event.expectedVersion) || event.expectedVersion < (joining ? 0 : 1))) fail('INVALID_ARGUMENT', '活动或报名版本无效，请刷新。')
      const id = registrationId(event.activityId, identity.id)
      if (reading) {
        const user = await actor(read, identity)
        const a = await read('activities', event.activityId)
        visibleActivity(a)
        const row = await read(COLLECTION, id)
        return await mine(a, row, user, now())
      }
      const { a, row, user, at } = await store.atomic(async tx => {
        const user = await actor(tx.get, identity)
        const a = await tx.get('activities', event.activityId)
        visibleActivity(a)
        const prior = await tx.get(COLLECTION, id)
        const at = now()
        if (joining && active(prior)) return { a, row: prior, user, at }
        if (!joining && prior?.status === 'cancelled' && prior.version === event.expectedVersion + 1) return { a, row: prior, user, at }
        if ((prior?.version || 0) !== event.expectedVersion) fail('CONFLICT', '报名状态已变更，请刷新后再操作。')
        const iso = new Date(at).toISOString()
        let row
        if (joining) {
          if (!enabledFor(a, at)) fail('REGISTRATION_CLOSED', '当前不在活动报名时间内。')
          if (!user.nickname?.trim() || !phone(user.personalPhone)) fail('PROFILE_INCOMPLETE', '请先在个人资料中填写昵称和手机号。')
          row = { _id: id, activityId: a._id, userId: identity.id, nickname: user.nickname, phone: phone(user.personalPhone), status: 'registered', codeNonce: randomBytes(24).toString('hex'), version: (prior?.version || 0) + 1, registeredAt: iso, updatedAt: iso, cancelledAt: null, checkedInAt: null, checkedInBy: null }
        } else {
          if (!canCancel(a, prior, at)) fail('CANCELLATION_CLOSED', '只能在报名窗口内、活动开始前取消未签到的报名。')
          row = { ...prior, status: 'cancelled', codeNonce: null, cancelledAt: iso, updatedAt: iso, version: prior.version + 1 }
        }
        await tx.set(COLLECTION, id, row)
        return { a, row, user, at }
      })
      return await mine(a, row, user, at)
    } catch (error) {
      if (error instanceof ActivityRegistrationError) return { ok: false, error: { code: error.code, message: error.message } }
      logger?.error?.('[activityRegistrations] operation failed')
      return { ok: false, error: { code: 'SERVICE_UNAVAILABLE', message: '活动报名服务暂不可用，请刷新后重试。' } }
    }
  }
}

module.exports = { createActivityRegistrationService, READ_ACTIONS }
