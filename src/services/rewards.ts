import { PointsClientError } from '@/domain/points'
import { parseReward, parseRewardOrder, parseRewardPage, parseRewardPurchase, type RewardKind, type RewardPurchase } from '@/domain/rewards'
import { callWechatCloudFunction } from './wechat-cloud'

async function request(action:string, fields:Record<string,unknown>) {
  const value = await callWechatCloudFunction<any>('userProfile',{action,...fields})
  if (value?.ok === false && typeof value.error?.code === 'string' && typeof value.error?.message === 'string') throw new PointsClientError(value.error.code,value.error.message)
  return value
}
export async function getRewardCatalog(kind:RewardKind,cursor?:string) {
  return parseRewardPage(await request('rewards.catalog',{kind,...(cursor ? {cursor} : {})}),parseReward)
}
export async function getMyRewardOrders(cursor?:string) {
  return parseRewardPage(await request('rewards.ordersMine',cursor ? {cursor} : {}),parseRewardOrder)
}
export async function spendMyPoints(fields:RewardPurchase) {
  return parseRewardPurchase(await request('rewards.consume',fields),fields)
}
