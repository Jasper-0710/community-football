import { ContentClientError, safeContentImage, type NewsBlock } from './content'
import { NEWS_IMAGE_MAX_BYTES } from './news-image'
export const activityStatuses = ['draft', 'published', 'disabled', 'archived'] as const
export type ActivityStatus = typeof activityStatuses[number]
export const activityStatusLabels: Record<ActivityStatus, string> = { draft: '草稿', published: '已发布', disabled: '已停用', archived: '已归档' }
export interface ActivityForm {
  title: string; category: string; summary: string; organizer: string; contact: string; remark: string
  coverUrl: string; coverImageId: string | null; groupUrl: string; groupImageId: string | null
  registrationStartAt: string | null; registrationEndAt: string | null; startAt: string; endAt: string; location: string
  body: NewsBlock[]; status: ActivityStatus; displayEnabled: boolean; sortOrder: number
}
export interface Activity extends Omit<ActivityForm, 'body' | 'status' | 'displayEnabled' | 'contact' | 'remark' | 'groupUrl' | 'groupImageId' | 'coverImageId'> {
  id: string; body?: NewsBlock[]; phase: 'upcoming' | 'ongoing' | 'ended'; publishedAt: string | null; updatedAt: string
}
export interface ManagedActivity extends Activity {
  status: ActivityStatus; displayEnabled: boolean; contact: string; remark: string; groupUrl: string; groupImageId: string | null; coverImageId: string | null
  version: number; createdAt: string
}
export interface ActivityFilters { query?: string; dateFrom?: string; dateTo?: string; status?: ActivityStatus; displayEnabled?: boolean }
export const validActivityId = (v: unknown): v is string => typeof v === 'string' && /^a_[a-f0-9]{32}$/.test(v)
export const validActivityImageId = (v: unknown): v is string => typeof v === 'string' && /^ai_[a-f0-9]{32}$/.test(v)
const object = (v: any): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v)
const text = (v: unknown, max: number, required = false): v is string => typeof v === 'string' && (!required || !!v.trim()) && Array.from(v).length <= max
const iso = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v))
const integer = (v: unknown): v is number => Number.isSafeInteger(v)
const url = (v: unknown) => v === '' || safeContentImage(v)
const imageId = (v: unknown) => v === null || validActivityImageId(v)
const invalid = (): never => { throw new ContentClientError('INVALID_RESPONSE', '活动服务返回异常，请重新读取。') }
export function parseActivity(v: unknown, admin: true, full?: boolean): ManagedActivity
export function parseActivity(v: unknown, admin?: false, full?: boolean): Activity
export function parseActivity(v: unknown, admin = false, full = false): Activity | ManagedActivity {
  if (!object(v) || !validActivityId(v.id) || !text(v.title,80,true) || !text(v.category,40) || !text(v.summary,200) || !text(v.organizer,80) || !text(v.location,200) || !url(v.coverUrl) || !iso(v.startAt) || !iso(v.endAt) || v.startAt > v.endAt || (v.registrationStartAt !== null && !iso(v.registrationStartAt)) || (v.registrationEndAt !== null && !iso(v.registrationEndAt)) || (v.registrationStartAt === null) !== (v.registrationEndAt === null) || v.registrationStartAt !== null && (v.registrationStartAt > v.registrationEndAt || v.registrationEndAt > v.endAt) || !integer(v.sortOrder) || Math.abs(v.sortOrder) > 9999 || !['upcoming','ongoing','ended'].includes(v.phase) || v.publishedAt !== null && !iso(v.publishedAt) || !iso(v.updatedAt) || !admin && v.publishedAt === null) return invalid()
  const out: Activity = { id:v.id,title:v.title,category:v.category,summary:v.summary,organizer:v.organizer,location:v.location,coverUrl:v.coverUrl,registrationStartAt:v.registrationStartAt,registrationEndAt:v.registrationEndAt,startAt:v.startAt,endAt:v.endAt,sortOrder:v.sortOrder,phase:v.phase,publishedAt:v.publishedAt,updatedAt:v.updatedAt }
  if (full) {
    if (!Array.isArray(v.body) || !v.body.length || v.body.length > 30) return invalid()
    out.body = v.body.map((b: any): NewsBlock => {
      if (object(b) && b.type === 'text' && text(b.text,2000,true)) return { type:'text',text:b.text }
      if (object(b) && b.type === 'image' && safeContentImage(b.url) && text(b.caption,100) && (!admin || imageId(b.imageId ?? null))) return { type:'image',url:b.url,caption:b.caption,...(admin ? {imageId:b.imageId || null} : {}) }
      return invalid()
    })
  }
  if (admin) {
    if (!activityStatuses.includes(v.status) || typeof v.displayEnabled !== 'boolean' || !text(v.contact,100) || !text(v.remark,1000) || !url(v.groupUrl) || !imageId(v.coverImageId) || !imageId(v.groupImageId) || !integer(v.version) || v.version < 1 || !iso(v.createdAt)) return invalid()
    Object.assign(out, { status:v.status,displayEnabled:v.displayEnabled,contact:v.contact,remark:v.remark,groupUrl:v.groupUrl,coverImageId:v.coverImageId,groupImageId:v.groupImageId,version:v.version,createdAt:v.createdAt })
  }
  return out
}
export function parseActivityPage(v: any, admin: true): { activities: ManagedActivity[]; total: number; nextCursor: string | null }
export function parseActivityPage(v: any, admin?: false): { activities: Activity[]; total: number; nextCursor: string | null }
export function parseActivityPage(v: any, admin = false) {
  if (!object(v) || v.ok !== true || !Array.isArray(v.activities) || v.activities.length > 20 || !integer(v.total) || v.total < v.activities.length || v.nextCursor !== null && (typeof v.nextCursor !== 'string' || !/^[a-f0-9]{32}:\d{1,6}$/.test(v.nextCursor))) return invalid()
  const activities = v.activities.map(a => admin ? parseActivity(a,true) : parseActivity(a))
  if (new Set(activities.map(a => a.id)).size !== activities.length) return invalid()
  return { activities, total:v.total as number, nextCursor:v.nextCursor as string | null }
}
export function parseActivityMutation(v: any) {
  if (v?.ok !== true || !validActivityId(v.id) || !integer(v.version) || v.version < 1) return invalid()
  return { id:v.id as string,version:v.version as number }
}
export function parseActivityImage(v: any) {
  if (!object(v) || !validActivityImageId(v.id) || !validActivityId(v.activityId) || !text(v.name,120,true) || !integer(v.size) || v.size < 1 || v.size > NEWS_IMAGE_MAX_BYTES || !['image/png','image/jpeg'].includes(v.mime) || !integer(v.width) || !integer(v.height) || v.width < 1 || v.height < 1 || v.width > 4096 || v.height > 4096 || v.width*v.height > 8_000_000 || !safeContentImage(v.url)) return invalid()
  return { id:v.id as string,activityId:v.activityId as string,name:v.name as string,size:v.size as number,mime:v.mime as string,width:v.width as number,height:v.height as number,url:v.url as string }
}
export function activityDetailUrl(id: string) { return `/pages/activity/detail?id=${id}` }
export function activityDate(value: string) { return new Date(Date.parse(value)+8*3600000).toISOString().slice(0,16).replace('T',' ') }
export const activityPhaseLabels: Record<Activity['phase'], string> = { upcoming:'即将开始',ongoing:'进行中',ended:'活动回顾' }
// datetime-local controls always display Beijing time, independent of the operator's timezone.
export const activityLocalTime = (value: string | null) => value ? activityDate(value).replace(' ','T') : ''
export function activityIsoTime(value: string) {
  if (!value) return null
  const time = Date.parse(`${value}:00+08:00`)
  if (!/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) || !Number.isFinite(time) || activityLocalTime(new Date(time).toISOString()) !== value) throw new ContentClientError('INVALID_ARGUMENT','请填写有效的活动时间。')
  return new Date(time).toISOString()
}
