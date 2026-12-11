export const MAX_POINTS_ADJUSTMENT = 1_000_000
export type PointsTarget = { userId: string } | { activityId: string; registrationId: string }
export type PointsAdjustment = PointsTarget & { delta: number; reason: string; requestId: string; expectedSequence: number; epoch: number; confirmed: true }
export interface PointsEntry {
  id: string; kind: 'adminGrant' | 'adminDeduct' | 'rewardExchange' | 'rewardDraw' | 'rewardRefund'; delta: number; balance: number; sequence: number
  reason: string; createdAt: string; activityTitle: string | null
  orderId?: string
}
export const pointsKindLabel: Record<PointsEntry['kind'], string> = { adminGrant:'积分发放',adminDeduct:'积分扣减',rewardExchange:'礼品兑换',rewardDraw:'积分抽奖',rewardRefund:'退回积分' }
export interface AdminPointsEntry extends PointsEntry {
  operator: string; requestId: string; activityId: string | null; registrationId: string | null
}
interface PointsPage<T> { balance: number; sequence: number; entries: T[]; nextCursor: string | null }
const is = (pattern: RegExp, value: unknown): value is string => typeof value === 'string' && pattern.test(value)
const count = (value: unknown, min = 0): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= min
const label = (value: unknown, max: number): value is string => typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= max
const userId = /^[a-f0-9]{64}$/, requestId = /^[a-f0-9]{32}$/

export class PointsClientError extends Error {
  constructor(readonly code = 'INVALID_RESPONSE', message = '积分服务返回异常，请刷新后重试。') { super(message) }
}
function parseEntry(value: any): PointsEntry {
  if (!value || !is(/^pt_[a-f0-9]{48}$/, value.id) || !Number.isSafeInteger(value.delta) || !value.delta
    || Math.abs(value.delta) > MAX_POINTS_ADJUSTMENT
    || (value.orderId === undefined ? value.kind !== (value.delta > 0 ? 'adminGrant' : 'adminDeduct')
      : !is(/^po_[a-f0-9]{32}$/,value.orderId) || value.activityTitle !== null || (value.delta > 0 ? value.kind !== 'rewardRefund' : !['rewardExchange','rewardDraw'].includes(value.kind)))
    || !count(value.balance) || !count(value.sequence, 1) || !label(value.reason, 200)
    || typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt))
    || (value.activityTitle !== null && !label(value.activityTitle, 200))) throw new PointsClientError()
  const { id, kind, delta, balance, sequence, reason, createdAt, activityTitle } = value
  return { id, kind, delta, balance, sequence, reason, createdAt, activityTitle, ...(value.orderId ? { orderId:value.orderId } : {}) }
}
function parseAdminEntry(value: any): AdminPointsEntry {
  const base = parseEntry(value)
  if (!label(value.operator, 64) || !is(requestId, value.requestId)
    || (base.activityTitle === null ? value.activityId !== null || value.registrationId !== null
      : !is(/^a_[a-f0-9]{32}$/, value.activityId) || !is(/^ar_[a-f0-9]{32}$/, value.registrationId))) throw new PointsClientError()
  return { ...base, operator: value.operator, requestId: value.requestId, activityId: value.activityId, registrationId: value.registrationId }
}
function parsePage<T extends PointsEntry>(value: any, parse: (value: any) => T, cursor?: string): PointsPage<T> {
  if (value?.ok !== true || !count(value.balance) || !count(value.sequence) || !Array.isArray(value.entries)
    || (value.nextCursor !== null && !is(/^\d{1,16}:[1-9]\d{0,15}$/, value.nextCursor))) throw new PointsClientError()
  const through = cursor ? Number(cursor.split(':')[1]) : value.sequence
  const entries: T[] = value.entries.map(parse)
  if (entries.length !== Math.min(through, 20) || entries.some((row, index) => row.sequence !== through - index)
    || (!cursor && (entries[0]?.balance ?? 0) !== value.balance)
    || (through > 20 ? Number(value.nextCursor?.split(':')[1]) !== through - 20 : value.nextCursor !== null)) throw new PointsClientError()
  return { balance: value.balance, sequence: value.sequence, entries, nextCursor: value.nextCursor }
}
export const parseMyPoints = (value: unknown, cursor?: string) => parsePage(value, parseEntry, cursor)
export function parseAdminPoints(value: any, target: PointsTarget, cursor?: string) {
  const page = parsePage(value, parseAdminEntry, cursor)
  if (!is(userId, value.userId) || !count(value.epoch) || ('userId' in target && value.userId !== target.userId)) throw new PointsClientError()
  return { ...page, epoch: value.epoch, userId: value.userId }
}
export function parsePointsAdjustment(value: any, adjustment: PointsAdjustment) {
  if (value?.ok !== true || typeof value.replayed !== 'boolean' || !is(userId, value.userId)) throw new PointsClientError()
  const entry = parseAdminEntry(value.entry)
  if (entry.requestId !== adjustment.requestId || entry.delta !== adjustment.delta || entry.reason !== adjustment.reason
    || entry.sequence !== adjustment.expectedSequence + 1
    || ('userId' in adjustment ? value.userId !== adjustment.userId || entry.registrationId !== null
      : entry.registrationId !== adjustment.registrationId || entry.activityId !== adjustment.activityId)) throw new PointsClientError()
  return { replayed: value.replayed, entry }
}
