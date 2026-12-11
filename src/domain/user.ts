export const MAX_NICKNAME_LENGTH = 30
export const MAX_PHONE_DIGITS = 15
export const MAX_AVATAR_BYTES = 256 * 1024

export interface UserProfile {
  id: string
  nickname: string
  avatarFileId: string
  avatarUrl: string
  avatarUploadEnabled: boolean
  role: 'user' | 'leader' | 'admin'
  phone: string
  activityVerifier: boolean
  createdAt: string
  updatedAt: string
}

export interface AvatarUpload {
  base64: string
  format: 'jpeg' | 'png'
}

export class UserProfileError extends Error {
  constructor(public readonly code: string, message: string) {
    super(message)
    this.name = 'UserProfileError'
  }
}

// Unicode Cc/Cf/Cs ranges, matching the cloud nickname contract without property
// escapes that some WeChat runtimes reject. Iterate code points so valid emoji
// pairs are not mistaken for lone surrogate characters (Cs).
// Source: Unicode 16.0, extracted/DerivedGeneralCategory.txt.
const forbiddenNicknameRanges = [
  [0x0000, 0x001f], [0x007f, 0x009f], [0x00ad, 0x00ad],
  [0x0600, 0x0605], [0x061c, 0x061c], [0x06dd, 0x06dd],
  [0x070f, 0x070f], [0x0890, 0x0891], [0x08e2, 0x08e2],
  [0x180e, 0x180e], [0x200b, 0x200f], [0x202a, 0x202e],
  [0x2060, 0x2064], [0x2066, 0x206f], [0xd800, 0xdfff],
  [0xfeff, 0xfeff], [0xfff9, 0xfffb], [0x110bd, 0x110bd],
  [0x110cd, 0x110cd], [0x13430, 0x1343f], [0x1bca0, 0x1bca3],
  [0x1d173, 0x1d17a], [0xe0001, 0xe0001], [0xe0020, 0xe007f],
] as const

function hasForbiddenNicknameCharacter(value: string): boolean {
  for (const character of value) {
    const point = character.codePointAt(0)!
    if (forbiddenNicknameRanges.some(([start, end]) => point >= start && point <= end)) return true
  }
  return false
}

export function validateNickname(value: string): string {
  if (typeof value !== 'string') throw new UserProfileError('INVALID_NICKNAME', '请填写有效昵称。')
  // Match the cloud contract before trimming; hidden characters cannot disappear silently.
  if (hasForbiddenNicknameCharacter(value)) {
    throw new UserProfileError('INVALID_NICKNAME', '昵称不能包含换行或控制字符。')
  }
  const nickname = value.trim()
  if (!nickname) throw new UserProfileError('INVALID_NICKNAME', '请填写昵称。')
  if (Array.from(nickname).length > MAX_NICKNAME_LENGTH) {
    throw new UserProfileError('INVALID_NICKNAME', `昵称最多 ${MAX_NICKNAME_LENGTH} 个字。`)
  }
  return nickname
}

/** Keep a user's contact number optional and normalize presentation separators. */
export function validatePhone(value: string): string {
  if (typeof value !== 'string') throw new UserProfileError('INVALID_PHONE', '请填写有效的联系电话。')
  const trimmed = value.trim()
  if (!trimmed) return ''
  const phone = trimmed.replace(/[\s()-]/g, '')
  const digits = phone.startsWith('+') ? phone.slice(1) : phone
  if (!/^\+?\d+$/.test(phone) || digits.length < 7 || digits.length > MAX_PHONE_DIGITS) {
    throw new UserProfileError('INVALID_PHONE', '联系电话需为 7–15 位数字，可带国际区号。')
  }
  return phone
}

/** Treat only a successful, complete server response as an authenticated profile. */
export function parseUserProfileResponse(value: unknown): UserProfile {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new UserProfileError('INVALID_RESPONSE', '个人资料返回异常，请重试。')
  }
  const response = value as Record<string, unknown>
  if (response.ok === false) {
    const error = response.error as { code?: unknown; message?: unknown } | undefined
    throw new UserProfileError(
      typeof error?.code === 'string' && error.code.trim() ? error.code.trim() : 'PROFILE_FAILED',
      typeof error?.message === 'string' && error.message.trim() ? error.message.trim() : '个人资料操作失败，请重试。',
    )
  }
  const profile = response.profile as Record<string, unknown> | undefined
  if (response.ok !== true || !profile || typeof profile !== 'object' || Array.isArray(profile)
    || typeof profile.id !== 'string' || !/^[a-f0-9]{64}$/.test(profile.id)
    || typeof profile.nickname !== 'string'
    || typeof profile.avatarFileId !== 'string'
    || typeof profile.avatarUrl !== 'string'
    || typeof profile.avatarUploadEnabled !== 'boolean'
    || typeof profile.role !== 'string' || !['user', 'leader', 'admin'].includes(profile.role)
    || typeof profile.phone !== 'string' || typeof profile.activityVerifier !== 'boolean'
    || typeof profile.createdAt !== 'string' || !Number.isFinite(Date.parse(profile.createdAt))
    || typeof profile.updatedAt !== 'string' || !Number.isFinite(Date.parse(profile.updatedAt))) {
    throw new UserProfileError('INVALID_RESPONSE', '个人资料返回不完整，请重试。')
  }
  try {
    // An empty nickname is valid only for a newly created profile.
    if (profile.nickname !== '' && validateNickname(profile.nickname) !== profile.nickname) throw new Error('Untrimmed nickname')
    if (profile.avatarFileId && !/^cloud:\/\/[^\s]+$/.test(profile.avatarFileId)) throw new Error('Invalid avatar file')
    if (profile.avatarUrl && !/^https:\/\/[^\s]+$/.test(profile.avatarUrl)) throw new Error('Invalid avatar URL')
    if (profile.avatarUrl && !profile.avatarFileId) throw new Error('Incomplete avatar')
    if (profile.phone && validatePhone(profile.phone) !== profile.phone) throw new Error('Invalid phone')
  } catch {
    throw new UserProfileError('INVALID_RESPONSE', '个人资料返回异常，请重试。')
  }
  return {
    id: profile.id,
    nickname: profile.nickname,
    avatarFileId: profile.avatarFileId,
    avatarUrl: profile.avatarUrl,
    avatarUploadEnabled: profile.avatarUploadEnabled,
    role: profile.role as UserProfile['role'],
    phone: profile.phone,
    activityVerifier: profile.activityVerifier,
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
  }
}

export function avatarFormat(bytes: Uint8Array): AvatarUpload['format'] {
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg'
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (png.every((value, index) => bytes[index] === value)) return 'png'
  throw new UserProfileError('INVALID_AVATAR', '头像仅支持 JPG 或 PNG 图片，请重新选择。')
}
