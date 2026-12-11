import { callWechatCloudFunction } from './wechat-cloud'
import {
  ActivityRegistrationClientError, parseActivityRegistrationState, parseMyActivityRegistrations,
  parseActivityInspection, parseActivityVerifierStatus,
} from '@/domain/activity-registration'

async function request(action: string, data = {}) {
  const result = await callWechatCloudFunction<any>('userProfile', { action: 'activityRegistrations.' + action, ...data })
  if (result?.ok === false && typeof result.error?.code === 'string' && typeof result.error?.message === 'string') {
    throw new ActivityRegistrationClientError(result.error.code, result.error.message)
  }
  return result
}

export const getActivityRegistration = async (activityId: string) => parseActivityRegistrationState(await request('getMine', { activityId }), activityId)
export const changeActivityRegistration = async (action: 'join' | 'cancel', activityId: string, expectedVersion: number) =>
  parseActivityRegistrationState(await request(action, { activityId, expectedVersion }), activityId)
export const getMyActivityRegistrations = async (cursor?: string) => parseMyActivityRegistrations(await request('listMine', cursor ? { cursor } : {}))
export const getActivityVerifierStatus = async () => parseActivityVerifierStatus(await request('verifierStatus'))
export const inspectActivityCode = async (code: string) => parseActivityInspection(await request('inspect', { code }), code)
export const checkInActivity = async (code: string, expectedVersion: number) => parseActivityInspection(await request('checkIn', { code, expectedVersion }), code, true)
export const openActivityProfile = () => uni.navigateTo({ url: '/pages/index/index?tab=profile', fail: () => uni.reLaunch({ url: '/pages/index/index?tab=profile' }) })
