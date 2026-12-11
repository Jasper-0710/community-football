'use strict'

const { ACTIVITY, view, listPage, fail, fields, ActivityRegistrationError } = require('./activity-registration-model')

function createAdminActivityRegistrationService({ store, authorize, logger = console }) {
  return async event => {
    try {
      const auth = await authorize(event?.token)
      if (!auth.ok) return auth
      fields(event, ['token', 'activityId', 'query', 'status', 'cursor'])
      if (event.action !== 'activityRegistrations.listAdmin' || typeof event.activityId !== 'string' || !ACTIVITY.test(event.activityId)
        || event.query !== undefined && (typeof event.query !== 'string' || event.query.length > 80)
        || event.status !== undefined && !['registered', 'cancelled', 'checkedIn'].includes(event.status)) fail('INVALID_ARGUMENT', '活动或报名筛选条件无效。')
      const activity = await store.read('activities', event.activityId)
      if (!activity) fail('NOT_FOUND', '活动不存在。')
      const query = (event.query || '').trim().normalize('NFKC').toLocaleLowerCase()
      const digits = /^[+\d ()-]+$/.test(query) ? query.replace(/\D/g, '') : ''
      const records = (await store.list({ activityId: activity._id, ...(event.status ? { status: event.status } : {}) }))
        .filter(row => !query || row.nickname.normalize('NFKC').toLocaleLowerCase().includes(query) || digits.length >= 3 && row.phone.includes(digits))
        .sort((a, b) => b.registeredAt.localeCompare(a.registeredAt) || a._id.localeCompare(b._id))
      const page = listPage(records.map(row => ({ ...view(row), nickname: row.nickname, phone: row.phone, verifierId: row.checkedInBy })), event.cursor)
      const names = new Map()
      page.registrations = await Promise.all(page.registrations.map(async ({ verifierId, ...row }) => {
        if (verifierId && !names.has(verifierId)) names.set(verifierId, store.read('users', verifierId))
        const verifier = verifierId ? await names.get(verifierId) : null
        return { ...row, verifier: verifierId ? (verifier?.nickname || '核验员') + ' · ' + verifierId.slice(0, 8) : '' }
      }))
      return { ...page, activityId: activity._id }
    } catch (error) {
      if (error instanceof ActivityRegistrationError) return { ok: false, error: { code: error.code, message: error.message } }
      logger?.error?.('[adminActivityRegistrations] operation failed')
      return { ok: false, error: { code: 'SERVICE_UNAVAILABLE', message: '报名名单暂不可用，请刷新后重试。' } }
    }
  }
}
module.exports = { createAdminActivityRegistrationService }
