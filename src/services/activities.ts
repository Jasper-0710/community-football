import { requestPublicData } from './public-data'
import { parseActivity, parseActivityPage, type ActivityFilters } from '../domain/activity'
export async function listPublicActivities(filters: Pick<ActivityFilters,'query'|'dateFrom'|'dateTo'> = {}, cursor?: string) {
  return parseActivityPage(await requestPublicData({ action:'activities.listPublic',...filters,...(cursor ? {cursor} : {}) }))
}
export async function getPublicActivity(id: string) {
  const result = await requestPublicData({ action:'activities.getPublic',id })
  return parseActivity(result.activity,false,true)
}
