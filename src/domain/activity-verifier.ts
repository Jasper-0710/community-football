import { validatePhone } from './user'

export interface ManagedUser {
  id: string
  nickname: string
  phone: string
  role: 'user' | 'leader' | 'admin'
  activityVerifier: boolean
  createdAt: string
  updatedAt: string
}

export interface ManagedUserPage {
  users: ManagedUser[]
  total: number
  nextCursor: string | null
}

export interface ActivityVerifierAck {
  requestId: string
  changed: boolean
  user: ManagedUser
}

export class ActivityVerifierError extends Error {
  constructor(public readonly code: string, message = '用户资料返回异常，请重试。') {
    super(message)
    this.name = 'ActivityVerifierError'
  }
}

function invalid(): never { throw new ActivityVerifierError('INVALID_RESPONSE') }
function time(value: unknown): value is string { return typeof value === 'string' && Number.isFinite(Date.parse(value)) }

export function parseManagedUser(value: unknown): ManagedUser {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid()
  const row = value as Record<string, unknown>
  if (typeof row.id !== 'string' || !/^[a-f0-9]{64}$/.test(row.id)
    || typeof row.nickname !== 'string' || typeof row.phone !== 'string'
    || typeof row.role !== 'string' || !['user', 'leader', 'admin'].includes(row.role)
    || typeof row.activityVerifier !== 'boolean' || !time(row.createdAt) || !time(row.updatedAt)) invalid()
  try { if (row.phone && validatePhone(row.phone) !== row.phone) invalid() } catch { invalid() }
  return {
    id: row.id, nickname: row.nickname, phone: row.phone,
    role: row.role as ManagedUser['role'], activityVerifier: row.activityVerifier,
    createdAt: row.createdAt, updatedAt: row.updatedAt,
  }
}

export function parseManagedUserPage(value: unknown): ManagedUserPage {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid()
  const row = value as Record<string, unknown>
  if (row.ok !== true || !Array.isArray(row.users) || row.users.length > 20
    || !Number.isSafeInteger(row.total) || (row.total as number) < 0 || (row.total as number) > 2000
    || !(row.nextCursor === null || typeof row.nextCursor === 'string' && /^[a-f0-9]{32}:\d{1,6}$/.test(row.nextCursor))) invalid()
  const users = row.users.map(parseManagedUser)
  if (new Set(users.map(user => user.id)).size !== users.length) invalid()
  return { users, total: row.total as number, nextCursor: row.nextCursor as string | null }
}

export function parseActivityVerifierAck(value: unknown, expectedRequestId: string, expectedUserId: string): ActivityVerifierAck {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid()
  const row = value as Record<string, unknown>
  if (row.ok !== true || row.requestId !== expectedRequestId || typeof row.changed !== 'boolean') invalid()
  const user = parseManagedUser(row.user)
  if (user.id !== expectedUserId) invalid()
  return { requestId: expectedRequestId, changed: row.changed, user }
}
