'use strict'
const { REFERENCE_FIELDS, referenceCollection, hasRecordedResult } = require('./reference-guard')
const { createHash, randomBytes } = require('node:crypto')
const { validRow: validActivityRegistration, active: activeActivityRegistration } = require('./activity-registration-model')
const { calculateStandings, validateRules } = require('./standings-engine')
const points = require('./points-model')
const rewards = require('./rewards-model')
const REWARD_COLLECTIONS = [rewards.REWARDS, rewards.ORDERS, rewards.COUNTS]
const COLLECTIONS = ['users', 'leaderTeamBindings', 'teams', 'players', 'competitions', 'registrations', 'registrationFiles', 'matches', 'resultRevisions', 'newsArticles', 'newsImages', 'teamBadges', 'platformSettings', 'matchLiveEntries', 'matchLiveImages', 'evaluationConfigs', 'playerRatings', 'playerComments', 'playerAwards', 'platformImages', 'activities', 'activityImages', 'activityRegistrations', points.ACCOUNTS, points.LEDGER, ...REWARD_COLLECTIONS]
// More small activity images fit within the existing total byte and mutation bounds.
const MAX_RECORDS = 2000, MAX_BYTES = 2 * 1024 * 1024, MAX_CHANGES = 80, CHUNK_BYTES = 32768, MAX_ASSETS = 64, MAX_ASSET_BYTES = 32 * 1024 * 1024
class RecoveryError extends Error { constructor(code, message) { super(message); this.code = code } }
const fail = (code, message) => { throw new RecoveryError(code, message) }
function canonical(value) { if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'; if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}'; return JSON.stringify(value) }
const digest = value => createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : canonical(value)).digest('hex')
const backupKey = id => 'recovery_backup_' + id
const planKey = id => 'recovery_plan_' + id
function normalize(data) { return Object.fromEntries(COLLECTIONS.map(name => [name, [...(data[name] || [])].sort((a,b) => a._id.localeCompare(b._id))])) }
function validateData(data) {
  // Pre-F archives have exactly the original 19 collections. Only this known
  // addition may be absent; never silently accept missing/unknown business data.
  if (data && !Array.isArray(data) && !Object.hasOwn(data, 'platformImages')) data = {...data,platformImages:[]}
  // Only the known pre-activities schema may omit BOTH new collections.
  if (data && !Array.isArray(data) && !Object.hasOwn(data,'activities') && !Object.hasOwn(data,'activityImages')) data = {...data,activities:[],activityImages:[]}
  if (data && !Array.isArray(data) && !Object.hasOwn(data,'activityRegistrations')) data = {...data,activityRegistrations:[]}
  if (data && !Array.isArray(data) && !Object.hasOwn(data, points.ACCOUNTS) && !Object.hasOwn(data, points.LEDGER)) data = { ...data, [points.ACCOUNTS]: [], [points.LEDGER]: [] }
  if (data && !Array.isArray(data) && REWARD_COLLECTIONS.every(name => !Object.hasOwn(data,name))) data = { ...data, ...Object.fromEntries(REWARD_COLLECTIONS.map(name => [name,[]])) }
  if (!data || Array.isArray(data) || Object.keys(data).length !== COLLECTIONS.length || COLLECTIONS.some(name => !Array.isArray(data[name]))) fail('INVALID_BACKUP', '备份集合范围或格式不完整。')
  let count = 0
  const maps = Object.fromEntries(COLLECTIONS.map(name => [name, new Map(data[name].map(row => [row?._id, row]))]))
  const link = (name, id, label) => { if (id && !maps[name].has(id)) fail('INVALID_BACKUP', `备份缺少${label}关联记录。`); return maps[name].get(id) }
  const playerPhoto = (id, playerId) => {
    if (!id) return
    const match = typeof id === 'string' && /^cloud:\/\/[^/]+\/player-photos\/([a-f0-9]{64})\/(p_[a-f0-9]{32})\/[a-f0-9]{48}\.(?:jpg|png)$/.exec(id)
    // The uploader can be a former leader after an authorized ownership transfer.
    if (!match || match[2] !== playerId || !maps.users.has(match[1])) fail('INVALID_BACKUP', '球员照片引用无效。')
  }
  // Older developer-prepared samples deliberately have no authenticated user.
  // Preserve those explicit synthetic owners without inventing login identities.
  const synthetic = row => row?.fixture?.synthetic === true && typeof row.fixture.batchId === 'string' && row.fixture.batchId.length > 0 && row.fixture.source === 'developer-prepared; no real user submission or review'
  const owner = (row, id, label, team) => {
    if (!id || maps.users.has(id)) return link('users', id, label)
    const sample = synthetic(row) && !maps.leaderTeamBindings.has(id) && (team === undefined || synthetic(team) && team.fixture.batchId === row.fixture.batchId && team.leaderUserId === id)
    if (!sample) link('users', id, label)
  }
  for (const name of COLLECTIONS) {
    count += data[name].length
    if (maps[name].size !== data[name].length || data[name].some(row => !row || Array.isArray(row) || typeof row._id !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(row._id))) fail('INVALID_BACKUP', '备份记录标识无效或重复。')
  }
  if (count > MAX_RECORDS || Buffer.byteLength(canonical(data)) > MAX_BYTES) fail('LIMIT_EXCEEDED', '备份超出当前支持的2000条记录或2MiB范围。')
  if (data.platformSettings.some(row => row._id !== 'primary')) fail('INVALID_BACKUP', '备份不能包含认证、恢复控制或审计记录。')
  for (const row of data.platformSettings) for (const image of row.form?.external?.insurance?.images || []) {
    const file = link('platformImages', image.imageId, '投保图片')
    if (!file || file.settingsId !== 'primary' || file.status !== 'ready' || !file.referenced) fail('INVALID_BACKUP', '备份投保图片引用无效。')
  }
  for (const row of data.leaderTeamBindings) { link('users', row._id, '领队用户'); link('teams', row.teamId, '领队球队') }
  for (const row of data.teams) { owner(row, row.leaderUserId, '球队领队'); if (!Array.isArray(row.roster)) fail('INVALID_BACKUP', '球队名单格式无效。'); for (const p of row.roster) link('players', p.id, '球员档案'); link('teamBadges', row.badgeId, '球队队徽') }
  for (const row of data.players) {
    link('teams', row.teamId, '球员球队')
    playerPhoto(row.photoFileId, row._id)
  }
  for (const row of data.registrations) {
    link('competitions', row.competitionId, '报名赛事'); const team = link('teams', row.teamId, '报名球队'); owner(row, row.ownerUserId, '报名用户', team || null)
    for (const file of row.attachments || []) link('registrationFiles', file.id, '报名材料')
    if (row.players !== undefined && (!Array.isArray(row.players) || row.players.length > 200 || new Set(row.players.map(p => p?.id)).size !== row.players.length)) fail('INVALID_BACKUP', '报名球员快照无效。')
    for (const p of row.players || []) {
      const archive = link('players', p?.id, '报名球员')
      if (!archive || archive.teamId !== row.teamId) fail('INVALID_BACKUP', '报名球员快照归属无效。')
      playerPhoto(p.photoFileId, p.id)
    }
  }
  for (const row of data.matches) { link('competitions', row.competitionId, '比赛赛事'); for (const side of ['home', 'away']) { link('teams', row[side+'TeamId'], '参赛球队'); const prior = link('matches', row[side+'From'], '晋级比赛'); if (prior && prior.competitionId !== row.competitionId) fail('INVALID_BACKUP', '晋级来源跨赛事。') } }
  for (const row of data.resultRevisions) link('matches', row.matchId, '赛果历史比赛')
  for (const row of data.newsArticles) { link('competitions', row.competitionId, '新闻赛事'); link('newsImages', row.coverImageId, '新闻封面'); for (const block of row.body || []) if (block.type === 'image') link('newsImages', block.imageId, '新闻图片') }
  for (const row of data.activities) {
    try {
      const {validateActivityForm}=require('./activities')
      const keys=['title','category','summary','organizer','contact','remark','coverUrl','coverImageId','groupUrl','groupImageId','registrationStartAt','registrationEndAt','startAt','endAt','location','body','status','displayEnabled','sortOrder']
      validateActivityForm(Object.fromEntries(keys.map(k=>[k,row[k]])))
      if(!/^a_[a-f0-9]{32}$/.test(row._id)||!Number.isSafeInteger(row.version)||row.version<1||!Number.isFinite(row.createdAt)||!Number.isFinite(row.updatedAt))throw new Error()
    } catch { fail('INVALID_BACKUP','备份活动内容格式无效。') }
    const ids=require('./activity-images').model.imageIds(row)
    for(const id of ids){const file=link('activityImages',id,'活动图片');if(!file||file.activityId!==row._id||file.status!=='ready'||!file.referenced)fail('INVALID_BACKUP','备份活动图片归属或引用无效。')}
  }
  for (const row of data.activityRegistrations) {
    if (!validActivityRegistration(row)) fail('INVALID_BACKUP', '备份活动报名或签到记录格式无效。')
    link('activities', row.activityId, '报名活动')
    link('users', row.userId, '活动报名用户')
    link('users', row.checkedInBy, '签到核验员')
  }
  const ledgerByUser = new Map()
  for (const row of data[points.LEDGER]) {
    if (!points.validEntry(row)) fail('INVALID_BACKUP', '备份积分流水格式无效。')
    link(points.ACCOUNTS, row.userId, '积分账户')
    if (row.registrationId !== null) {
      const registration = link('activityRegistrations', row.registrationId, '积分关联报名')
      if (registration.userId !== row.userId || registration.activityId !== row.activityId) fail('INVALID_BACKUP', '备份积分与活动报名归属不一致。')
    }
    if (!ledgerByUser.has(row.userId)) ledgerByUser.set(row.userId, [])
    ledgerByUser.get(row.userId).push(row)
  }
  for (const row of data[points.ACCOUNTS]) {
    if (!points.validAccount(row)) fail('INVALID_BACKUP', '备份积分账户格式无效。')
    const user = link('users', row._id, '积分用户')
    if (typeof user.appId !== 'string' || !user.appId || typeof user.openId !== 'string' || !user.openId || points.hash(`${user.appId}:${user.openId}`) !== row._id) fail('INVALID_BACKUP', '备份积分用户归属无效。')
    const entries = ledgerByUser.get(row._id) || []
    let balance = 0
    for (const [index, entry] of entries.sort((a, b) => a.sequence - b.sequence).entries()) {
      balance += entry.delta
      if (entry.sequence !== index + 1 || entry.balance !== balance || !points.count(balance)) fail('INVALID_BACKUP', '备份积分流水不连续或余额不一致。')
    }
    if (row.sequence !== entries.length || row.balance !== balance) fail('INVALID_BACKUP', '备份积分账户与流水不一致。')
  }
  const expectedCounts = new Map(), usedEntries = new Set()
  for (const row of data[rewards.REWARDS]) if (!rewards.validReward(row)) fail('INVALID_BACKUP','备份积分项目或库存格式无效。')
  for (const order of data[rewards.ORDERS]) {
    if (!rewards.validOrder(order)) fail('INVALID_BACKUP','备份积分订单格式无效。')
    const reward = link(rewards.REWARDS,order.rewardId,'积分项目')
    if (reward.kind !== order.kind || reward.version < order.rewardVersion || order.prizeId && reward.prizes?.[order.prizeId-1]?.name !== order.prizeName) fail('INVALID_BACKUP','备份积分订单与奖项不匹配。')
    const matchEntry = (id,kind,delta) => {
      const row = link(points.LEDGER,id,'订单积分流水')
      if (usedEntries.has(id) || row.userId !== order.userId || row.orderId !== order._id || row.kind !== kind || row.delta !== delta) fail('INVALID_BACKUP','备份积分订单与流水不匹配。')
      usedEntries.add(id)
    }
    matchEntry(order.debitId,order.kind === 'draw' ? 'rewardDraw' : 'rewardExchange',-order.cost)
    if (order.refundId) matchEntry(order.refundId,'rewardRefund',order.cost)
    if (order.kind === 'draw') {
      const id = rewards.countId(order.userId,order.rewardId)
      expectedCounts.set(id,(expectedCounts.get(id) ?? 0)+1)
    }
  }
  if (data[points.LEDGER].some(row => row.orderId && !usedEntries.has(row._id)) || data[rewards.COUNTS].length !== expectedCounts.size
    || data[rewards.COUNTS].some(row => !rewards.validCount(row) || row.used !== expectedCounts.get(row._id))) fail('INVALID_BACKUP','备份订单流水或抽奖次数不一致。')
  for (const row of data.matchLiveEntries) { link('matches', row.matchId, '直播比赛'); for (const image of row.images || []) link('matchLiveImages', image.id || image.imageId, '直播图片') }
  for (const name of ['evaluationConfigs', 'playerRatings', 'playerComments', 'playerAwards']) for (const row of data[name]) { link('competitions', row.competitionId, '评价赛事'); if (name !== 'evaluationConfigs') link('matches', row.matchId, '评价比赛') }
  for (const [entity, references] of Object.entries(REFERENCE_FIELDS)) {
    for (const row of data[entity]) {
      for (const field of ['archivedAt', 'deletedAt']) {
        if (row[field] != null && (!Number.isSafeInteger(row[field]) || row[field] < 0 || row[field] > 8640000000000000)) fail('INVALID_BACKUP', '赛事或赛程的归档、删除时间无效。')
      }
      if (row.deletedAt == null) continue
      if (row.archivedAt != null || entity === 'matches' && hasRecordedResult(row)) fail('INVALID_BACKUP', '已删除赛事或赛程的状态无效。')
      for (const [type, fields] of Object.entries(references)) {
        if (data[referenceCollection(type)].some(candidate => fields.some(field => candidate[field] === row._id))) fail('INVALID_BACKUP', '备份仍引用已软删的赛事或赛程。')
      }
    }
  }
  // Rankings are computed from facts, never imported as a separate stale table.
  for (const c of data.competitions) { if (c.standingsRules) validateRules(c.standingsRules); calculateStandings(c, data.matches.filter(m => m.competitionId === c._id), maps.teams) }
  return normalize(data)
}
function assetIds(data) {
  const ids = new Set(), add = id => { if (typeof id === 'string' && id.startsWith('cloud://')) ids.add(id) }
  for (const u of data.users) add(u.avatarFileId)
  for (const t of data.teams) add(t.badgeFileId)
  for (const p of data.players) add(p.photoFileId)
  for (const r of data.registrations) {
    for (const a of r.attachments || []) add(a.fileID)
    for (const p of r.players || []) add(p.photoFileId)
  }
  for (const name of ['registrationFiles', 'newsImages', 'teamBadges', 'matchLiveImages', 'platformImages', 'activityImages']) for (const row of data[name] || []) if (row.status === 'ready') add(row.fileID)
  if (ids.size > MAX_ASSETS) fail('LIMIT_EXCEEDED', '本轮备份最多支持64个最终文件，请先安排分批归档方案。')
  return [...ids].sort()
}
function materialize(target, current) {
  const result = normalize(JSON.parse(JSON.stringify(target)))
  const targetOrders = new Map(result[rewards.ORDERS].map(row => [row._id,row]))
  if ((current[rewards.ORDERS] || []).some(row => row.status === 'redeemed' && canonical(row) !== canonical(targetOrders.get(row._id)))) fail('INVALID_BACKUP','该恢复会覆盖已核销的奖品订单，请保留履约记录后再恢复。')
  for (const name of COLLECTIONS) {
    const previous = new Map(current[name].map(r => [r._id, r]))
    for (const row of result[name]) {
      const before = previous.get(row._id)
      if (canonical(row) === canonical(before)) continue
      for (const field of ['version', 'scheduleMutationVersion']) if (Number.isSafeInteger(row[field]) || Number.isSafeInteger(before?.[field])) row[field] = Math.max(row[field] || 0, before?.[field] || 0) + 1
      if (name === 'users' && row.favorites) { row.favorites.version = Math.max(row.favorites.version || 0, before?.favorites?.version || 0) + 1; row.favorites.requests = [] }
      if (name === 'activityRegistrations' && activeActivityRegistration(row)) row.codeNonce = randomBytes(24).toString('hex')
      for (const key of ['lastRequestId','lastFingerprint','lastBadgeRequest','lastOwnerRequest','lastReviewRequest','lastAdminRequest','lastExpectedVersion','lastRewardRequest','requests']) delete row[key]
    }
  }
  return result
}
function changes(current, target) {
  const operations = [], summary = []
  for (const name of COLLECTIONS) {
    const before = new Map(current[name].map(row => [row._id,row])), after = new Map(target[name].map(row => [row._id,row]))
    const stats = { collection: name, created: 0, updated: 0, removed: 0, unchanged: 0 }
    for (const id of new Set([...before.keys(), ...after.keys()])) {
      if (canonical(before.get(id)) === canonical(after.get(id))) { stats.unchanged++; continue }
      stats[!after.has(id) ? 'removed' : before.has(id) ? 'updated' : 'created']++
      operations.push({ collection: name, id, before: before.get(id) || null, after: after.get(id) || null })
    }
    summary.push(stats)
  }
  return { operations, summary, totalChanges: operations.length }
}
module.exports = { COLLECTIONS, REWARD_COLLECTIONS, MAX_RECORDS, MAX_BYTES, MAX_CHANGES, CHUNK_BYTES, MAX_ASSETS, MAX_ASSET_BYTES, RecoveryError, fail, canonical, digest, backupKey, planKey, normalize, validateData, assetIds, materialize, changes }
