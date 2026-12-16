import { parseReferences, type LifecycleFilter, type LifecycleOperation, type RecordReference } from '../../src/domain/record-lifecycle'
import {parseBackup,parseBackupStatus,parseRestorePlan,parseRestoreResult,BackupClientError} from '../../src/domain/recovery'
import {parseBadgeCleanup} from '../../src/domain/team-badge'
import {parseLeaderPage,parseTeamMutation,type TeamMutation} from '../../src/domain/team-maintenance'
import {parsePlatformSettings,type PlatformForm} from '../../src/domain/platform-settings'
import {platformImageId,parsePlatformUploadedImage} from '../../src/domain/external-entries'
import {parseCleanupResult} from './registration-maintenance'
import {parseRegistrationOverview,type RegistrationOverviewFilters} from './registration-overview'
import { parseMatch, parseMatchPage, type MatchScheduleForm } from '../../src/domain/match'
import { parseStandings, parseResultHistory, parseResultRestorePreview, parseResultRestoreAck, type ResultRestoreTarget, type ResultRestoreRequest, type StandingsRules, type ResultInput } from '../../src/domain/standings'
import type { GroupQualification } from '../../src/domain/match'
import { parseNewsArticle, parseNewsPage, parseSearchPage, parseContentOverview, type NewsForm, type ContentCategory, type SearchKind } from '../../src/domain/content'
import { parseNewsImage, parseNewsImageConfig, parseNewsImageUpload, parseNewsImageCleanup } from '../../src/domain/news-image'
import { parseLiveEntry, parseLivePage, parseLiveUploadedImage, parseLiveImageUpload, parseLiveImageCleanup, type LiveForm } from '../../src/domain/match-live'
import { parseEvaluationAdmin, parseEvaluationConfig, type EvaluationAdmin, type EvaluationConfig } from '../../src/domain/evaluation'
import { parseActivity, parseActivityPage, parseActivityMutation, parseActivityImage, validActivityImageId, type ActivityFilters, type ActivityForm } from '../../src/domain/activity'
import { parseManagedUserPage, parseActivityVerifierAck } from '../../src/domain/activity-verifier'
import { parseAdminActivityRegistrations, type ActivityRegistrationStatus } from '../../src/domain/activity-registration'
import { parseAdminPoints, parsePointsAdjustment, type PointsAdjustment, type PointsTarget } from '../../src/domain/points'
import { parseReward, parseRewardOrder, parseRewardPage, type RewardKind, type RewardStatus, type SaveReward, type SettleReward } from '../../src/domain/rewards'
export interface AdminSession {
  admin: { username: string; displayName: string; role: 'admin' }
  expiresAt: string
}
export interface AdminOverview extends AdminSession { availableModules: string[]; serverTime: string }
export class AdminApiError extends Error {
  constructor(public readonly code: string, message: string, public readonly references?: RecordReference[]) { super(message); this.name = 'AdminApiError' }
}

function checkSession(value: any): AdminSession {
  if (!value || !value.admin || typeof value.admin.username !== 'string'
    || typeof value.admin.displayName !== 'string' || value.admin.role !== 'admin'
    || typeof value.expiresAt !== 'string' || !Number.isFinite(Date.parse(value.expiresAt))) {
    throw new AdminApiError('INVALID_RESPONSE', '管理服务返回异常，请重试。')
  }
  return { admin: { username: value.admin.username, displayName: value.admin.displayName, role: 'admin' }, expiresAt: value.expiresAt }
}

export function createAdminApi(baseUrl: string, fetcher: typeof fetch = fetch, timeoutMs = 15_000) {
  async function request(action: string, fields: Record<string, unknown> = {}, token?: string): Promise<any> {
    let url: URL
    try {
      url = new URL(baseUrl)
      const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      if (!(url.protocol === 'https:' || url.protocol === 'http:' && loopback) || url.username || url.password || url.hash || url.search) throw new Error()
    } catch { throw new AdminApiError('NOT_CONFIGURED', '管理服务尚未配置，请联系平台负责人。') }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetcher(url.toString(), {
        method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store', signal: controller.signal,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ action, ...fields }),
      })
      if (response.status === 413) throw new AdminApiError('PAYLOAD_TOO_LARGE', '上传请求超过云网关大小限制，请刷新后台后重新选择图片；如仍失败，请更新云函数。')
      let data: any
      try { data = await response.json() } catch { throw new AdminApiError('INVALID_RESPONSE', '管理服务返回异常，请重试。') }
      if (data?.ok === false && typeof data.error?.code === 'string' && typeof data.error?.message === 'string') {
        throw new AdminApiError(data.error.code, data.error.message, parseReferences(data.error.references))
      }
      if (!response.ok || data?.ok !== true) throw new AdminApiError('INVALID_RESPONSE', '管理服务返回异常，请重试。')
      return data
    } catch (error) {
      if (error instanceof AdminApiError) throw error
      throw new AdminApiError(controller.signal.aborted ? 'TIMEOUT' : 'NETWORK_ERROR',
        controller.signal.aborted ? '请求超时，请重试。退出操作需再次确认成功。' : '暂时无法连接管理服务，请检查网络后重试。')
    } finally { clearTimeout(timer) }
  }
  return {
    async rewardCatalog(token:string,kind:RewardKind,cursor?:string) { return parseRewardPage(await request('rewards.catalogAdmin',{kind,...(cursor ? {cursor} : {})},token),parseReward) },
    async rewardOrders(token:string,filters:{kind?:RewardKind;status?:RewardStatus;code?:string},cursor?:string) { return parseRewardPage(await request('rewards.ordersAdmin',{...filters,...(cursor ? {cursor} : {})},token),parseRewardOrder) },
    async saveReward(token:string,fields:SaveReward) {
      const reward=parseReward((await request('rewards.saveAdmin',fields,token)).reward)
      if (reward.id !== fields.id || reward.version !== fields.expectedVersion+1) throw new AdminApiError('INVALID_RESPONSE','奖品保存回执不匹配。')
      return reward
    },
    async settleReward(token:string,fields:SettleReward) {
      const order=parseRewardOrder((await request(fields.reason ? 'rewards.cancelAdmin' : 'rewards.redeemAdmin',fields,token)).order)
      if (order.id !== fields.code || order.status !== (fields.reason ? 'cancelled' : 'redeemed')) throw new AdminApiError('INVALID_RESPONSE','奖品处理回执不匹配。')
      return order
    },
    async users(token:string,query='',cursor?:string){return parseManagedUserPage(await request('users.listAdmin',{query,...(cursor?{cursor}:{})},token))},
    async points(token: string, target: PointsTarget, cursor?: string) { return parseAdminPoints(await request('points.listAdmin', { ...target, ...(cursor ? { cursor } : {}) }, token), target, cursor) },
    async adjustPoints(token: string, adjustment: PointsAdjustment) { return parsePointsAdjustment(await request('points.adjustAdmin', adjustment, token), adjustment) },
    async setActivityVerifier(token:string,fields:{id:string;expectedUpdatedAt:string;requestId:string;activityVerifier:boolean}){return parseActivityVerifierAck(await request('users.setActivityVerifierAdmin',fields,token),fields.requestId,fields.id)},
    async activities(token:string,filters:ActivityFilters={},cursor?:string){return parseActivityPage(await request('activities.listAdmin',{...filters,...(cursor?{cursor}:{})},token),true)},
    async activityRegistrations(token:string,activityId:string,filters:{query:string;status?:ActivityRegistrationStatus},cursor?:string){return parseAdminActivityRegistrations(await request('activityRegistrations.listAdmin',{activityId,...filters,...(cursor?{cursor}:{})},token),activityId)},
    async activity(token:string,id:string){const a=parseActivity((await request('activities.getAdmin',{id},token)).activity,true,true);if(a.id!==id)throw new AdminApiError('INVALID_RESPONSE','活动与本次请求不匹配。');return a},
    async createActivity(token:string,requestId:string,form:ActivityForm){return parseActivityMutation(await request('activities.create',{requestId,form},token))},
    async updateActivity(token:string,id:string,expectedVersion:number,requestId:string,form:ActivityForm){return parseActivityMutation(await request('activities.update',{id,expectedVersion,requestId,form},token))},
    async activityImageConfig(token:string){return parseNewsImageConfig(await request('activities.images.config',{},token))},
    async startActivityImage(token:string,fields:{activityId:string;requestId:string;name:string;size:number;mime:string;sha256:string}){return parseNewsImageUpload(await request('activities.images.start',fields,token),validActivityImageId)},
    async activityImageChunk(token:string,id:string,index:number,data:string){const r=await request('activities.images.chunk',{id,index,data},token);if(r.index!==index)throw new AdminApiError('INVALID_RESPONSE','图片分片回执异常。')},
    async finishActivityImage(token:string,id:string){return parseActivityImage((await request('activities.images.finish',{id},token)).image)},
    async activityImage(token:string,id:string,activityId:string){const image=parseActivityImage((await request('activities.images.get',{id,activityId},token)).image);if(image.id!==id||image.activityId!==activityId)throw new AdminApiError('INVALID_RESPONSE','活动图片与请求不匹配。');return image},
    async cleanupActivityImages(token:string,dryRun=true,cursor?:string){const r=parseNewsImageCleanup(await request('activities.images.cleanup',{dryRun,...(cursor?{cursor}:{})},token),validActivityImageId);if(r.dryRun!==dryRun)throw new AdminApiError('INVALID_RESPONSE','图片清理回执异常。');return r},
    async backupStatus(token:string){return parseBackupStatus(await request('backup.status',{},token))},
    async backups(token:string){const r=await request('backup.list',{},token);if(!Array.isArray(r.backups)||r.backups.length>30)throw new BackupClientError();return r.backups.map(parseBackup)},
    async createBackup(token:string,requestId:string){return parseBackup((await request('backup.create',{requestId},token)).backup)},
    async backupChunk(token:string,id:string,digest:string,index:number):Promise<{index:number;total:number;data:string}>{return request('backup.chunk',{id,digest,index},token)},
    async previewBackup(token:string,id:string,digest:string){return parseRestorePlan((await request('backup.preview',{id,digest},token)).plan)},
    async applyBackup(token:string,planId:string,confirmation:string):Promise<{applied:boolean;rollbackId:string;completedAt:string}>{const r=await request('backup.apply',{planId,confirmation},token);if(typeof r.applied!=='boolean'||!/^b_[a-f0-9]{32}$/.test(r.rollbackId)||typeof r.completedAt!=='string'||!Number.isFinite(Date.parse(r.completedAt)))throw new BackupClientError();return r},
    async backupResult(token:string,planId:string){return parseRestoreResult(await request('backup.result',{planId},token))},
    async liveEntries(token: string, matchId: string, cursor?: string) { return parseLivePage(await request('live.listAdmin', { matchId, ...(cursor ? { cursor } : {}) }, token), true, matchId) },
    async publishLive(token: string, matchId: string, requestId: string, form: LiveForm) { return parseLiveEntry((await request('live.publish', { matchId, requestId, form }, token)).entry, true) },
    async correctLive(token: string, matchId: string, id: string, expectedVersion: number, requestId: string, form: LiveForm) { return parseLiveEntry((await request('live.correct', { matchId, id, expectedVersion, requestId, form }, token)).entry, true) },
    async deleteLive(token: string, matchId: string, id: string, expectedVersion: number, requestId: string) { await request('live.delete', { matchId, id, expectedVersion, requestId }, token) },
    async liveImageConfig(token: string) { return parseNewsImageConfig(await request('live.images.config', {}, token)) },
    async startLiveImage(token: string, fields: {entryId: string; requestId: string; name: string; size: number; mime: string; sha256: string}) { return parseLiveImageUpload(await request('live.images.start', fields, token)) },
    async liveImageChunk(token: string, id: string, index: number, data: string) { const r = await request('live.images.chunk', { id, index, data }, token); if (r.index !== index) throw new AdminApiError('INVALID_RESPONSE', '图片分片回执异常，请重试。') },
    async finishLiveImage(token: string, id: string) { return parseLiveUploadedImage((await request('live.images.finish', { id }, token)).image) },
    async liveImage(token: string, id: string, entryId: string) { return parseLiveUploadedImage((await request('live.images.get', { id, entryId }, token)).image) },
    async cleanupLiveImages(token: string, dryRun = true, cursor?: string) { const r = parseLiveImageCleanup(await request('live.images.cleanup', { dryRun, ...(cursor ? { cursor } : {}) }, token)); if (r.dryRun !== dryRun) throw new AdminApiError('INVALID_RESPONSE', '直播图片清理回执异常。'); return r },
    async platformSettings(token:string){return parsePlatformSettings((await request('settings.getAdmin',{},token)).settings)},
    async platformImageConfig(token:string){return parseNewsImageConfig(await request('settings.images.config',{},token))},
    async startPlatformImage(token:string,fields:{requestId:string;name:string;size:number;mime:string;sha256:string}){return parseNewsImageUpload(await request('settings.images.start',{...fields,settingsId:'primary'},token),platformImageId)},
    async platformImageChunk(token:string,id:string,index:number,data:string){const r=await request('settings.images.chunk',{id,index,data},token);if(r.index!==index)throw new AdminApiError('INVALID_RESPONSE','图片分片回执异常，请重试。')},
    async finishPlatformImage(token:string,id:string){return parsePlatformUploadedImage((await request('settings.images.finish',{id},token)).image)},
    async cleanupPlatformImages(token:string,dryRun=true,cursor?:string){const r=parseNewsImageCleanup(await request('settings.images.cleanup',{dryRun,...(cursor?{cursor}:{})},token),platformImageId);if(r.dryRun!==dryRun)throw new AdminApiError('INVALID_RESPONSE','图片清理回执异常。');return r},
    async savePlatformSettings(token:string,expectedVersion:number,requestId:string,form:PlatformForm){return parsePlatformSettings((await request('settings.update',{expectedVersion,requestId,form},token)).settings)},
    async newsImageConfig(token: string) { return parseNewsImageConfig(await request('news.images.config',{},token)) },
    async startNewsImage(token: string, fields: {articleId:string;requestId:string;name:string;size:number;mime:string;sha256:string}) { return parseNewsImageUpload(await request('news.images.start',fields,token)) },
    async newsImageChunk(token: string, id: string, index: number, data: string) { const r = await request('news.images.chunk',{id,index,data},token); if (r.index !== index) throw new AdminApiError('INVALID_RESPONSE','图片分片回执异常，请重试。') },
    async finishNewsImage(token: string, id: string) { return parseNewsImage((await request('news.images.finish',{id},token)).image) },
    async newsImage(token: string, id: string, articleId: string) { return parseNewsImage((await request('news.images.get',{id,articleId},token)).image) },
    async cleanupNewsImages(token: string, dryRun = true, cursor?: string) { const r = parseNewsImageCleanup(await request('news.images.cleanup',{dryRun,...(cursor?{cursor}:{})},token)); if (r.dryRun !== dryRun) throw new AdminApiError('INVALID_RESPONSE','图片清理回执异常，请重新检查。'); return r },
    async news(token: string, category?: ContentCategory, cursor?: string) { return parseNewsPage(await request('news.listAdmin', { ...(category ? { category } : {}), ...(cursor ? { cursor } : {}) }, token), true) },
    async article(token: string, id: string) { return parseNewsArticle((await request('news.getAdmin', { id }, token)).article, true, true) },
    async createNews(token: string, requestId: string, form: NewsForm) { return parseNewsArticle((await request('news.create', { requestId, form }, token)).article, true, true) },
    async updateNews(token: string, id: string, expectedVersion: number, form: NewsForm) { return parseNewsArticle((await request('news.update', { id, expectedVersion, form }, token)).article, true, true) },
    async deleteNews(token: string, id: string, expectedVersion: number) { await request('news.delete', { id, expectedVersion }, token) },
    async search(token: string, query: string, kind: 'all' | SearchKind = 'all', cursor?: string) { return parseSearchPage(await request('search.admin', { query, kind, ...(cursor ? { cursor } : {}) }, token)) },
    async contentOverview(token: string) { return parseContentOverview(await request('content.overview', {}, token)) },
    async standings(token: string, competitionId: string) { return parseStandings(await request('standings.getAdmin', { competitionId }, token), true) },
    async updateStandingsRules(token: string, competitionId: string, expectedRevision: number, rules: StandingsRules) { await request('standings.updateRules', { competitionId, expectedRevision, rules }, token) },
    async bindQualification(token: string, competitionId: string, id: string, expectedVersion: number, expectedRevision: number, homeQualification: GroupQualification | null, awayQualification: GroupQualification | null) { await request('standings.bindMatch', { competitionId, id, expectedVersion, expectedRevision, homeQualification, awayQualification }, token) },
    async saveResult(token: string, competitionId: string, id: string, expectedVersion: number, expectedRevision: number, requestId: string, reason: string, result: ResultInput) { await request('standings.saveResult', { competitionId, id, expectedVersion, expectedRevision, requestId, reason, result }, token) },
    async revokeResult(token: string, competitionId: string, id: string, expectedVersion: number, expectedRevision: number, requestId: string, reason: string) { await request('standings.revokeResult', { competitionId, id, expectedVersion, expectedRevision, requestId, reason }, token) },
    async resultHistory(token: string, competitionId: string, id: string, beforeVersion?: number) { return parseResultHistory(await request('standings.history', { competitionId, id, ...(beforeVersion ? { beforeVersion } : {}) }, token)) },
    async previewResultRestore(token: string, target: ResultRestoreTarget) { return parseResultRestorePreview(await request('standings.previewRestoreResult', target as unknown as Record<string, unknown>, token), target) },
    async restoreResult(token: string, form: ResultRestoreRequest) { return parseResultRestoreAck(await request('standings.restoreResult', form as unknown as Record<string, unknown>, token), form) },
    async cleanupRegistrationFiles(token:string,dryRun=true,cursor?:string) { const r=await request('registrations.cleanup',{dryRun,...(cursor?{cursor}:{})},token);if(r.dryRun!==dryRun)throw new AdminApiError('INVALID_RESPONSE','材料维护返回异常，请重新检查。');return parseCleanupResult(r) },
    async registrations(token:string,competitionId:string,status?:string,cursor?:string) { const r=await request('registrations.listAdmin',{competitionId,...(status?{status}:{}),...(cursor?{cursor}:{})},token);return {...parseRegistrationPage(r),stats:parseRegistrationStats(r.stats)} },
    async registrationOverview(token:string,filters:RegistrationOverviewFilters,cursor?:string) { return parseRegistrationOverview(await request('registrations.overviewAdmin',{...filters,...(cursor?{cursor}:{})},token),filters) },
    async registration(token:string,id:string) { return parseRegistration((await request('registrations.getAdmin',{id},token)).registration) },
    async reviewRegistration(token:string,id:string,expectedVersion:number,requestId:string,decision:'approved'|'rejected',reason:string,playerCount:number|null) { return parseRegistration((await request('registrations.review',{id,expectedVersion,requestId,decision,reason,playerCount},token)).registration) },
    async registrationFile(token:string,id:string,fileId:string) { return parseFileLink(await request('registrations.fileLink',{id,fileId},token)) },
    async registrationFileHistory(token:string,id:string,expectedVersion:number,cursor?:string) { return parseRegistrationFileHistory(await request('registrations.historyFiles',{id,expectedVersion,...(cursor?{cursor}:{})},token),id,expectedVersion) },
    async cleanupTeamBadges(token:string,dryRun=true,cursor?:string) {const result=parseBadgeCleanup(await request('teams.badges.cleanup',{dryRun,...(cursor?{cursor}:{})},token));if(result.dryRun!==dryRun)throw new AdminApiError('INVALID_RESPONSE','队徽清理回执异常。');return result},
    async teams(token: string, cursor?: string, filters?: { keyword?:string; district?:string }) { return parseTeamPage(await request('teams.listAdmin', { ...filters, ...(cursor ? { cursor } : {}) }, token)) },
    async team(token: string, id: string) { return parseManagedTeam((await request('teams.getAdmin', { id }, token)).team) },
    async teamLeaders(token:string,cursor?:string){return parseLeaderPage(await request('teams.leadersAdmin',cursor?{cursor}:{},token))},
    async mutateTeam(token:string,mutation:TeamMutation){const {action,...fields}=mutation;return parseTeamMutation(await request(action,fields,token),mutation)},
    async checkTeamDissolution(token:string,id:string,expectedVersion:number){const r=await request('teams.checkDissolutionAdmin',{id,expectedVersion},token);if(r.canDissolve!==true||r.version!==expectedVersion)throw new AdminApiError('INVALID_RESPONSE','解散条件返回异常，请重新读取球队。')},
    async competitions(token: string, cursor?: string, filters?: { keyword?:string; from?:string; to?:string; lifecycle?: LifecycleFilter }) { return parseCompetitionPage(await request('competitions.listAdmin', { ...filters, ...(cursor ? { cursor } : {}) }, token), true) },
    async recordReferences(token: string, entity: 'competitions' | 'matches', id: string, expectedVersion: number) {
      const result = await request(`${entity}.checkReferences`, { id, expectedVersion }, token)
      const references = parseReferences(result.references)
      if (!references || result.version !== expectedVersion || result.canSoftDelete !== (references.length === 0)) throw new AdminApiError('INVALID_RESPONSE', '关联检查结果无效，请刷新重试。')
      return references
    },
    async changeRecordLifecycle(token: string, entity: 'competitions' | 'matches', operation: LifecycleOperation, id: string, expectedVersion: number) {
      const result = await request(`${entity}.${operation}`, { id, expectedVersion }, token)
      const row = entity === 'competitions' ? parseCompetition(result.competition, true) : parseMatch(result.match, true)
      const validState = operation === 'restore' ? row.archivedAt == null && row.deletedAt == null : operation === 'archive' ? row.archivedAt != null : row.deletedAt != null
      if (row.id !== id || !validState || (row.version !== expectedVersion + 1 && !(operation === 'archive' && row.version === expectedVersion))) throw new AdminApiError('INVALID_RESPONSE', '操作结果无效，请刷新列表核对。')
    },
    async createCompetition(token: string, requestId: string, form: CompetitionForm) { return parseCompetition((await request('competitions.create', { requestId, form }, token)).competition, true) },
    async updateCompetition(token: string, id: string, expectedVersion: number, form: CompetitionForm) { return parseCompetition((await request('competitions.update', { id, expectedVersion, form }, token)).competition, true) },
    async competitionSwitch(token: string, id: string, expectedVersion: number, kind: 'visibility' | 'registration', enabled: boolean) { return parseCompetition((await request(`competitions.${kind}`, { id, expectedVersion, enabled }, token)).competition, true) },
    async matches(token: string, competitionId: string, cursor?: string, teamId?: string, lifecycle?: LifecycleFilter) {
      const fields = { competitionId, ...(lifecycle ? { lifecycle } : {}), ...(cursor ? { cursor } : {}), ...(teamId ? { teamId } : {}) }
      return parseMatchPage(await request('matches.listAdmin', fields, token), true)
    },
    async createMatch(token: string, requestId: string, form: MatchScheduleForm) {
      return parseMatch((await request('matches.create', { requestId, form }, token)).match, true)
    },
    async updateMatch(token: string, id: string, expectedVersion: number, form: MatchScheduleForm) {
      return parseMatch((await request('matches.update', { id, expectedVersion, form }, token)).match, true)
    },
    async evaluation(token: string, matchId: string): Promise<EvaluationAdmin> { return parseEvaluationAdmin(await request('evaluation.getAdmin', { matchId }, token)) },
    async configureEvaluation(token: string, competitionId: string, expectedVersion: number, requestId: string, config: Omit<EvaluationConfig, 'competitionId' | 'version' | 'updatedAt'>) {
      return parseEvaluationConfig((await request('evaluation.configure', { competitionId, expectedVersion, requestId, config }, token)).config)
    },
    async publishEvaluationAwards(token: string, matchId: string, expectedVersion: number, requestId: string, awards: { type: 'mvp' | 'lineup'; playerId: string; position: string | null; rank: number }[]) {
      return request('evaluation.publishAwards', { matchId, expectedVersion, requestId, awards }, token)
    },
    async moderateEvaluationComment(token: string, id: string, hidden: boolean, expectedVersion: number) { return request('evaluation.moderateComment', { id, hidden, expectedVersion }, token) },
    async login(username: string, password: string): Promise<AdminSession & { token: string }> {
      const value = await request('login', { username, password })
      const session = checkSession(value)
      if (typeof value.token !== 'string' || !/^[a-f0-9]{64}$/.test(value.token)) throw new AdminApiError('INVALID_RESPONSE', '管理服务返回异常，请重试。')
      return { ...session, token: value.token }
    },
    async session(token: string) { return checkSession(await request('session', {}, token)) },
    async logout(token: string) { await request('logout', {}, token) },
    async overview(token: string): Promise<AdminOverview> {
      const value = await request('overview', {}, token)
      const session = checkSession(value)
      if (!Array.isArray(value.availableModules) || !value.availableModules.every((x: unknown) => typeof x === 'string')
        || typeof value.serverTime !== 'string' || !Number.isFinite(Date.parse(value.serverTime))) throw new AdminApiError('INVALID_RESPONSE', '管理服务返回异常，请重试。')
      return { ...session, availableModules: value.availableModules, serverTime: value.serverTime }
    },
  }
}

export type AdminApi = ReturnType<typeof createAdminApi>

// Auth retains the API object created at login. Replacing only this module
// cannot add new methods to that object; reload to recreate it from current code.
if (import.meta.hot) import.meta.hot.accept(() => window.location.reload())
import { parseCompetition, parseCompetitionPage, type CompetitionForm } from '../../src/domain/competition'

import { parseTeamPage, parseManagedTeam } from '../../src/domain/team'
import {parseRegistration,parseRegistrationPage,parseRegistrationFileHistory,parseFileLink} from '../../src/domain/registration'
import {parseRegistrationStats} from '../../src/domain/competition'
