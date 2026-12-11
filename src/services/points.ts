import { callWechatCloudFunction } from './wechat-cloud'
import { parseMyPoints, PointsClientError } from '@/domain/points'

export async function getMyPoints(cursor?: string) {
  const result = await callWechatCloudFunction<any>('userProfile', { action: 'points.listMine', ...(cursor ? { cursor } : {}) })
  if (result?.ok === false && typeof result.error?.code === 'string' && typeof result.error?.message === 'string') {
    throw new PointsClientError(result.error.code, result.error.message)
  }
  return parseMyPoints(result, cursor)
}
