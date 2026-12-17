import { callWechatCloudFunction, WechatCloudError } from './wechat-cloud'
import { MyCompetitionsError, parseMyCompetitionTeam } from '../domain/my-competitions'

export async function getMyCompetitionTeam() {
  let response: any
  try { response = await callWechatCloudFunction('teamManagement', { action: 'competitions.mineTeam' }) }
  catch (error) {
    if (error instanceof WechatCloudError && error.code === 'UNSUPPORTED') {
      throw new MyCompetitionsError('UNSUPPORTED', '请在微信小程序中查看我的赛事。')
    }
    throw new MyCompetitionsError('SERVICE_UNAVAILABLE', '暂时无法读取球队归属，请稍后重试。')
  }
  if (response?.ok !== true) throw new MyCompetitionsError(response?.error?.code || 'INVALID_RESPONSE', response?.error?.message || '球队归属返回异常，请重新读取。')
  return parseMyCompetitionTeam(response)
}
