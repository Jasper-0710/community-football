'use strict'
const { createHash } = require('node:crypto')
const { model: images } = require('./activity-images')
const ID = /^a_[a-f0-9]{32}$/, REQUEST = /^[a-f0-9]{32}$/
const STATUSES = ['draft', 'published', 'disabled', 'archived']
const PUBLIC_ACTIONS = ['activities.listPublic', 'activities.getPublic']
const ACTIONS = [...PUBLIC_ACTIONS, 'activities.listAdmin', 'activities.getAdmin', 'activities.create', 'activities.update']
class ActivityError extends Error { constructor(code, message) { super(message); this.code = code } }
const fail = (code, message) => { throw new ActivityError(code, message) }
const object = v => v && typeof v === 'object' && !Array.isArray(v)
function fields(v, allowed) { if (!object(v) || Object.keys(v).some(k => !allowed.includes(k))) fail('INVALID_ARGUMENT', '活动请求包含不支持的字段。') }
function text(v, label, max, required = false) {
  if (typeof v !== 'string') fail('INVALID_ARGUMENT', `请填写${label}。`)
  const out = v.trim()
  if (required && !out || Array.from(out).length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(out)) fail('INVALID_ARGUMENT', `${label}为空、过长或包含无效字符。`)
  return out
}
function dateTime(v, label, optional = false) {
  if (optional && v === null) return null
  if (typeof v !== 'string' || !/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.000Z$/.test(v) || !Number.isFinite(Date.parse(v)) || new Date(v).toISOString() !== v) fail('INVALID_ARGUMENT', `${label}无效，请重新选择。`)
  return v
}
function image(v, label) {
  if (v === '') return ''
  const out = text(v, label, 500)
  try { const url = new URL(out); if (url.protocol !== 'https:' || url.username || url.password || url.hash || /[\s\u0000-\u001f]/u.test(out)) throw new Error() }
  catch { fail('INVALID_ARGUMENT', `${label}须使用有效的HTTPS地址。`) }
  return out
}
function imageId(v) { if (v !== null && (typeof v !== 'string' || !images.IMAGE_ID.test(v))) fail('INVALID_ARGUMENT', '活动图片标识无效。'); return v }
function validateActivityForm(value) {
  fields(value, ['title', 'category', 'summary', 'organizer', 'contact', 'remark', 'coverUrl', 'coverImageId', 'groupUrl', 'groupImageId', 'registrationStartAt', 'registrationEndAt', 'startAt', 'endAt', 'location', 'body', 'status', 'displayEnabled', 'sortOrder'])
  const form = {
    title: text(value.title, '活动名称', 80, true), category: text(value.category, '活动类别', 40), summary: text(value.summary, '活动简介', 200),
    organizer: text(value.organizer, '主理人或主办方', 80), contact: text(value.contact, '联系方式', 100), remark: text(value.remark, '内部备注', 1000),
    coverImageId: imageId(value.coverImageId), groupImageId: imageId(value.groupImageId),
    coverUrl: value.coverImageId ? '' : image(value.coverUrl, '封面地址'), groupUrl: value.groupImageId ? '' : image(value.groupUrl, '群二维码地址'),
    registrationStartAt: dateTime(value.registrationStartAt, '报名开始时间', true), registrationEndAt: dateTime(value.registrationEndAt, '报名结束时间', true),
    startAt: dateTime(value.startAt, '活动开始时间'), endAt: dateTime(value.endAt, '活动结束时间'), location: text(value.location, '活动地点', 200),
    status: value.status, displayEnabled: value.displayEnabled, sortOrder: value.sortOrder,
  }
  if (!STATUSES.includes(form.status) || typeof form.displayEnabled !== 'boolean' || !Number.isSafeInteger(form.sortOrder) || Math.abs(form.sortOrder) > 9999) fail('INVALID_ARGUMENT', '发布状态、展示开关或排序值无效。')
  if (form.startAt > form.endAt || (form.registrationStartAt === null) !== (form.registrationEndAt === null) || form.registrationStartAt !== null && (form.registrationStartAt > form.registrationEndAt || form.registrationEndAt > form.endAt)) fail('INVALID_ARGUMENT', '结束时间不能早于开始时间；报名起止须同时填写，且报名不能晚于活动结束。')
  if (!Array.isArray(value.body) || !value.body.length || value.body.length > 30) fail('INVALID_ARGUMENT', '活动详情须包含1–30个图文段落。')
  form.body = value.body.map(b => {
    if (b?.type === 'text') { fields(b, ['type', 'text']); return { type: 'text', text: text(b.text, '详情文字', 2000, true) } }
    if (b?.type === 'image') {
      fields(b, ['type', 'url', 'imageId', 'caption'])
      const id = imageId(b.imageId ?? null), url = id ? '' : image(b.url, '正文图片地址')
      if (!id && !url) fail('INVALID_ARGUMENT', '请上传正文图片或填写HTTPS地址。')
      return { type: 'image', url, imageId: id, caption: text(b.caption, '图片说明', 100) }
    }
    fail('INVALID_ARGUMENT', '活动详情仅支持文字和图片段落。')
  })
  if (form.groupImageId && [form.coverImageId,...form.body.filter(b=>b.type==='image').map(b=>b.imageId)].includes(form.groupImageId) || form.groupUrl && [form.coverUrl,...form.body.filter(b=>b.type==='image').map(b=>b.url)].includes(form.groupUrl)) fail('INVALID_ARGUMENT','群二维码仅供内部使用，请勿同时设为公开封面或正文图片。')
  if (form.status === 'published' && (!form.organizer || !form.location || !form.coverImageId && !form.coverUrl)) fail('INVALID_ARGUMENT', '发布前请补齐主办信息、活动地点和封面图片。')
  if (Buffer.byteLength(JSON.stringify(form)) > 12000) fail('INVALID_ARGUMENT', '活动内容合计过长，请精简后保存。')
  return form
}
const visible = record => record && record.status === 'published' && record.displayEnabled === true && !record.deletedAt
const phase = (r, now) => now < Date.parse(r.startAt) ? 'upcoming' : now > Date.parse(r.endAt) ? 'ended' : 'ongoing'
function dateFilter(v) {
  if (typeof v !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(v) || !Number.isFinite(Date.parse(v)) || new Date(v).toISOString().slice(0,10) !== v) fail('INVALID_ARGUMENT', '活动日期筛选无效。')
  return v
}
function createActivityService({ store, storage, authorize, now = Date.now, logger = console }) {
  async function present(record, admin, full) {
    const out = Object.fromEntries(['title', 'category', 'summary', 'organizer', 'coverUrl', 'registrationStartAt', 'registrationEndAt', 'startAt', 'endAt', 'location', 'sortOrder'].map(k => [k, record[k]]))
    Object.assign(out, { id: record._id, phase: phase(record, now()), publishedAt: record.publishedAt === null ? null : new Date(record.publishedAt).toISOString(), updatedAt: new Date(record.updatedAt).toISOString() })
    if (full) out.body = record.body.map(b => b.type === 'text' ? { type: 'text', text: b.text } : { type: 'image', url: b.url, caption: b.caption, ...(admin ? { imageId: b.imageId || null } : {}) })
    if (admin) Object.assign(out, { contact: record.contact, remark: record.remark, groupUrl: record.groupUrl, groupImageId: record.groupImageId, coverImageId: record.coverImageId, status: record.status, displayEnabled: record.displayEnabled, version: record.version, createdAt: new Date(record.createdAt).toISOString() })
    const links = new Map()
    async function link(id) {
      if (!links.has(id)) links.set(id, (async () => {
        const file = await store.read('activityImages', id)
        if (!storage || file?.activityId !== record._id || file.status !== 'ready' || !file.referenced || !images.inventory(file).some(o => o.fileID === file.fileID && images.scopedObject(file, o, storage))) throw new Error('Activity image unavailable')
        const url = await storage.link(file.fileID), parsed = new URL(url)
        if (url.length > 2000 || parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash) throw new Error('Invalid activity image link')
        return url
      })())
      return links.get(id)
    }
    if (record.coverImageId) out.coverUrl = await link(record.coverImageId)
    // Private image links are never resolved or included in anonymous responses.
    if (admin && record.groupImageId) out.groupUrl = await link(record.groupImageId)
    if (full) for (let i = 0; i < record.body.length; i++) if (record.body[i].imageId) out.body[i].url = await link(record.body[i].imageId)
    return out
  }
  return async event => {
    try {
      if (!object(event) || !ACTIONS.includes(event.action)) fail('INVALID_ARGUMENT', '不支持的活动操作。')
      const publicOnly = PUBLIC_ACTIONS.includes(event.action), base = ['action', 'token', 'userInfo', 'tcbContext']
      if (!publicOnly) { const auth = await authorize(event.token); if (!auth.ok) return auth }
      if (['activities.create', 'activities.update'].includes(event.action)) {
        const creating = event.action === 'activities.create'
        fields(event, [...base, 'requestId', 'form', ...(creating ? [] : ['id', 'expectedVersion'])])
        if (typeof event.requestId !== 'string' || !REQUEST.test(event.requestId) || !creating && (typeof event.id !== 'string' || !ID.test(event.id) || !Number.isSafeInteger(event.expectedVersion) || event.expectedVersion < 1)) fail('INVALID_ARGUMENT', '活动标识或版本无效，请重新读取。')
        const form = validateActivityForm(event.form), id = creating ? `a_${event.requestId}` : event.id
        const fingerprint = createHash('sha256').update(JSON.stringify([event.action, event.expectedVersion || null, form])).digest('hex')
        return await store.atomic(async tx => {
          const record = await tx.get('activities', id)
          const retry = record?.requests?.find(r => r.id === event.requestId)
          if (retry) {
            if (retry.fingerprint !== fingerprint) fail('CONFLICT', '本次请求标识已用于其他修改，请重新读取活动。')
            return { ok: true, id, version: retry.version }
          }
          if (creating && record) fail('CONFLICT', '活动已创建，请刷新列表。')
          if (!creating && !record) fail('NOT_FOUND', '活动不存在。')
          if (!creating && record.version !== event.expectedVersion) fail('CONFLICT', '活动已被其他人修改，请重新读取后编辑。')
          const time = now(), version = (record?.version || 0) + 1
          const next = { ...record, ...form, _id: id, version, createdAt: record?.createdAt ?? time, updatedAt: time, publishedAt: form.status === 'published' ? record?.publishedAt ?? time : record?.publishedAt ?? null, requests: [...(record?.requests || []), { id: event.requestId, fingerprint, version }].slice(-20) }
          await images.syncImageReferences(tx, id, record, next, time)
          await tx.set('activities', id, next)
          return { ok: true, id, version }
        })
      }
      if (['activities.getPublic', 'activities.getAdmin'].includes(event.action)) {
        fields(event, [...base, 'id'])
        const record = typeof event.id === 'string' && ID.test(event.id) ? await store.read('activities', event.id) : null
        if (!record || publicOnly && !visible(record)) fail('NOT_FOUND', '活动不存在或暂未公开。')
        return { ok: true, activity: await present(record, !publicOnly, true) }
      }
      fields(event, [...base, 'query', 'dateFrom', 'dateTo', 'cursor', ...(!publicOnly ? ['status', 'displayEnabled'] : [])])
      const query = text(event.query ?? '', '活动名称', 80).normalize('NFKC').toLocaleLowerCase(), from = event.dateFrom == null ? null : dateFilter(event.dateFrom), to = event.dateTo == null ? null : dateFilter(event.dateTo)
      if (from && to && from > to || event.status != null && !STATUSES.includes(event.status) || event.displayEnabled != null && typeof event.displayEnabled !== 'boolean') fail('INVALID_ARGUMENT', '活动筛选条件无效。')
      const rows = (await store.scan('activities')).filter(r => (!publicOnly || visible(r)) && (!query || r.title.normalize('NFKC').toLocaleLowerCase().includes(query)) && (!event.status || r.status === event.status) && (event.displayEnabled == null || r.displayEnabled === event.displayEnabled) && (!from || Date.parse(r.endAt) >= Date.parse(`${from}T00:00:00+08:00`)) && (!to || Date.parse(r.startAt) <= Date.parse(`${to}T23:59:59.999+08:00`)))
        .sort((a,b) => b.sortOrder - a.sortOrder || b.createdAt - a.createdAt || a._id.localeCompare(b._id))
      const stamp = createHash('sha256').update(JSON.stringify([event.action, query, from, to, event.status, event.displayEnabled, rows.map(r => [r._id, r.version])])).digest('hex').slice(0,32)
      let offset = 0
      if (event.cursor != null) {
        if (typeof event.cursor !== 'string' || !/^[a-f0-9]{32}:\d{1,6}$/.test(event.cursor)) fail('INVALID_ARGUMENT', '分页位置无效，请刷新列表。')
        const [key, index] = event.cursor.split(':'); offset = Number(index)
        if (key !== stamp) fail('CONFLICT', '活动已更新，请重新查询。')
        if (!offset || offset % 20 || offset >= rows.length) fail('INVALID_ARGUMENT', '分页位置无效，请刷新列表。')
      }
      return { ok: true, activities: await Promise.all(rows.slice(offset,offset+20).map(r => present(r,!publicOnly,false))), total: rows.length, nextCursor: offset+20 < rows.length ? `${stamp}:${offset+20}` : null }
    } catch (error) {
      if (error instanceof ActivityError || error instanceof images.NewsImageError) return { ok: false, error: { code: error.code, message: error.message } }
      logger?.error?.('[activities] operation failed')
      return { ok: false, error: { code: 'SERVICE_UNAVAILABLE', message: '活动服务暂不可用，请稍后重试。' } }
    }
  }
}
module.exports = { createActivityService, validateActivityForm, PUBLIC_ACTIONS, STATUSES, ActivityError }
