import { safeContentImage } from './content'
import { validActivityId } from './activity'

export const registrationLabels = { registered: '已报名', cancelled: '已取消', checkedIn: '已签到' } as const
export type ActivityRegistrationStatus = keyof typeof registrationLabels
export interface ActivityRegistration {
  id: string
  activityId: string
  version: number
  status: ActivityRegistrationStatus
  registeredAt: string
  cancelledAt: string | null
  checkedInAt: string | null
}
export interface ActivityRegistrationState {
  registration: ActivityRegistration | null
  registrationOpen: boolean
  profileComplete: boolean
  canCancel: boolean
  code: string
  groupUrl: string
}
export interface MyActivityRegistration extends ActivityRegistration {
  title: string
  startAt: string | null
  visible: boolean
}
export interface AdminActivityRegistration extends ActivityRegistration {
  nickname: string
  phone: string
  verifier: string
}
export interface ActivityInspection {
  registration: ActivityRegistration
  participant: string
  title: string
  startAt: string
  endAt: string
}
export class ActivityRegistrationClientError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = 'ActivityRegistrationClientError' }
}
const invalid = (): never => { throw new ActivityRegistrationClientError('INVALID_RESPONSE', '活动报名服务返回异常，请刷新核对。') }
const date = (d: unknown): d is string => typeof d === 'string' && Number.isFinite(Date.parse(d))
const caption = (s: unknown, max: number): s is string => typeof s === 'string' && !!s.trim() && Array.from(s).length <= max
export const activityCodePattern = /^cfact1:(ar_[a-f0-9]{32}):[a-f0-9]{40}$/

function registration(v: any, activityId?: string): ActivityRegistration {
  if (!v || typeof v.id !== 'string' || !/^ar_[a-f0-9]{32}$/.test(v.id) || !validActivityId(v.activityId) || activityId && v.activityId !== activityId
    || !Number.isSafeInteger(v.version) || v.version < 1 || !Object.prototype.hasOwnProperty.call(registrationLabels, v.status) || !date(v.registeredAt)
    || (v.status === 'checkedIn' ? !date(v.checkedInAt) : v.checkedInAt !== null)
    || (v.status === 'cancelled' ? !date(v.cancelledAt) : v.cancelledAt !== null)) return invalid()
  const { id, version, status, registeredAt, cancelledAt, checkedInAt } = v
  return { id, activityId: v.activityId, version, status, registeredAt, cancelledAt, checkedInAt }
}

export function parseActivityRegistrationState(v: any, activityId: string): ActivityRegistrationState {
  if (v?.ok !== true || v.activityId !== activityId || typeof v.registrationOpen !== 'boolean' || typeof v.profileComplete !== 'boolean'
    || typeof v.canCancel !== 'boolean' || typeof v.code !== 'string' || typeof v.groupUrl !== 'string') return invalid()
  const row = v.registration === null ? null : registration(v.registration, activityId)
  if (v.canCancel && (row?.status !== 'registered' || !v.registrationOpen)
    || v.code && (!row || row.status === 'cancelled' || activityCodePattern.exec(v.code)?.[1] !== row.id)
    || v.groupUrl && (!v.code || !safeContentImage(v.groupUrl))) return invalid()
  return { registration: row, registrationOpen: v.registrationOpen, profileComplete: v.profileComplete, canCancel: v.canCancel, code: v.code, groupUrl: v.groupUrl }
}

function page<T extends ActivityRegistration>(v: any, row: (r: any) => T) {
  if (v?.ok !== true || !Array.isArray(v.registrations) || v.registrations.length > 20 || !Number.isSafeInteger(v.total) || v.total < v.registrations.length
    || v.nextCursor !== null && (typeof v.nextCursor !== 'string' || !/^[a-f0-9]{32}:\d{1,6}$/.test(v.nextCursor))) return invalid()
  const registrations: T[] = v.registrations.map(row)
  if (new Set(registrations.map(r => r.id)).size !== registrations.length) return invalid()
  return { registrations, total: v.total as number, nextCursor: v.nextCursor as string | null }
}

export const parseMyActivityRegistrations = (v: any) => page<MyActivityRegistration>(v, r => {
  if (!caption(r?.title, 80) || typeof r.visible !== 'boolean' || (r.visible ? !date(r.startAt) : r.startAt !== null)) return invalid()
  return { ...registration(r), title: r.title, startAt: r.startAt, visible: r.visible }
})

export function parseAdminActivityRegistrations(v: any, activityId: string) {
  if (v?.activityId !== activityId) return invalid()
  return page<AdminActivityRegistration>(v, r => {
    if (!caption(r?.nickname, 30) || typeof r.phone !== 'string' || !/^\+?\d{7,15}$/.test(r.phone)
      || (r.status === 'checkedIn' ? !caption(r.verifier, 41) : r.verifier !== '')) return invalid()
    return { ...registration(r, activityId), nickname: r.nickname, phone: r.phone, verifier: r.verifier }
  })
}

export function parseActivityInspection(v: any, code: string, checked = false): ActivityInspection {
  if (v?.ok !== true || !caption(v.title, 80) || !caption(v.participant, 30) || !date(v.startAt) || !date(v.endAt)) return invalid()
  const row = registration(v.registration)
  if (row.id !== activityCodePattern.exec(code)?.[1] || row.status === 'cancelled' || checked && row.status !== 'checkedIn') return invalid()
  return { registration: row, title: v.title, participant: v.participant, startAt: v.startAt, endAt: v.endAt }
}

export function parseActivityVerifierStatus(v: any) {
  if (v?.ok !== true || typeof v.authorized !== 'boolean') return invalid()
  return v.authorized
}
