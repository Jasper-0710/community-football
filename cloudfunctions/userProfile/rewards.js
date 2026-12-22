'use strict'

const { randomInt } = require('node:crypto')
const M = require('./points-model')
const R = require('./rewards-model')
const { account, epochOf, maintenance, profileMatches, pointsHandler } = require('./points-read')

const READ_ACTIONS = ['rewards.catalog', 'rewards.ordersMine', 'rewards.catalogAdmin', 'rewards.ordersAdmin']
const orderCursor = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z:po_[a-f0-9]{32}$/
const invalid = message => M.fail('INVALID_ARGUMENT', message)
const conflict = message => M.fail('CONFLICT', message)
const missing = () => M.fail('NOT_FOUND', '未找到对应的积分项目或记录。')
const claimCodeDate = time => new Date(time + 8 * 60 * 60 * 1000).toISOString().slice(0, 10).replace(/-/g, '')
async function findByClaimCode(store, code) {
  const rows = await store.scan(R.ORDERS, { claimCode: code }, '_id', 'asc', undefined, 2)
  return rows.find(row => row && row.claimCode === code) || null
}
const rejectShape = (row, keys) => {
  if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).some(k => !keys.includes(k))) invalid('积分项目包含无效字段。')
}
function offerInput(value) {
  rejectShape(value, ['kind','title','description','imageUrl','activityCode','active','cost','startAt','endAt','stockChange','limit','prizes'])
  const { kind,title,description,imageUrl,activityCode='',active,cost,startAt,endAt,stockChange,limit,prizes } = value
  const terms = { kind,title,description,imageUrl,activityCode,active,cost,startAt,endAt }
  const changeOK = v => Number.isSafeInteger(v) && Math.abs(v) <= R.MAX_STOCK
  if (!R.validTerms(terms)) invalid('请检查名称、图片地址、活动编码、积分和有效时间。')
  if (kind === 'exchange') {
    if (!changeOK(stockChange) || limit !== undefined || prizes !== undefined) invalid('请输入有效的库存增减数量。')
    return { ...terms, stockChange }
  }
  if (stockChange !== undefined || !R.integer(limit,1,1000) || !Array.isArray(prizes) || !prizes.length || prizes.length > 8) invalid('请设置参与上限及 1 至 8 项奖品。')
  const slots = prizes.map(p => {
    rejectShape(p, ['name','odds','stockChange','imageUrl','showInFront'])
    const prizeImage = p.imageUrl === undefined ? '' : p.imageUrl
    const showInFront = p.showInFront === undefined ? false : p.showInFront
    if (!M.label(p.name,80) || !R.integer(p.odds,0,R.ODDS) || !changeOK(p.stockChange) || !R.validTerms({ ...terms, kind:'exchange', title:'x', imageUrl:prizeImage }) || typeof showInFront !== 'boolean') invalid('请检查奖项名称、概率、图片地址和库存。')
    return { name:p.name, odds:p.odds, stockChange:p.stockChange, imageUrl:prizeImage, showInFront }
  })
  if (slots.reduce((n,p) => n+p.odds,0) > R.ODDS || active && !slots.some(p => p.odds > 0)) invalid('启用时至少有一个中奖奖项，中奖概率之和不能超过 100%。')
  return { ...terms, limit, prizes:slots }
}
function stockAfter(stock, delta) {
  const value = stock + delta
  if (!R.integer(value,0,R.MAX_STOCK)) conflict('库存变化超出允许范围，请刷新库存后重试。')
  return value
}
function checked(row, id, validate) {
  if (row && (!validate(row) || row._id !== id)) throw new Error('Invalid reward record')
  return row
}
function changePoints(current, row, operator, requestId, kind, delta, reason, epoch, now) {
  const balance = current.balance + delta, sequence = current.sequence + 1
  if (balance < 0) M.fail('INSUFFICIENT_POINTS', '积分不足。')
  if (!M.count(balance) || !M.count(sequence,1)) M.fail('POINTS_LIMIT', '积分账户已达到上限。')
  const entry = { _id:M.entryId(operator,requestId), userId:row.userId, sequence,balance,delta,reason, requestId,operator,epoch,kind,orderId:row._id,
    createdAt:now, registrationId:null, activityId:null, activityTitle:null }
  return { entry, account: { _id:row.userId, balance, sequence } }
}

function createRewardsService({ store, readControl, now = Date.now, random = randomInt, authorize, context, expectedAppId, logger = console }) {
  async function control() {
    const state = await readControl()
    if (state?.lock?.until > now()) maintenance()
    return epochOf(state)
  }
  function expectEpoch(actual, expected) {
    if (!M.count(expected)) invalid('缺少有效的记录版本。')
    if (actual !== expected) conflict('平台数据已更新，请刷新后重试。')
  }
  async function list(event, admin, userId, epoch, orders) {
    M.fields(event, [...(admin ? ['token'] : []), 'kind','cursor', ...(orders && admin ? ['status','code'] : [])])
    const { kind, status, code, cursor } = event
    if (kind !== undefined && !R.KINDS.includes(kind) || status !== undefined && !R.STATUSES.includes(status)) invalid('筛选条件无效。')
    const filters = { ...(kind ? { kind } : {}), ...(status ? { status } : {}) }
    if (!admin) Object.assign(filters, orders ? { userId } : { active:true })
    if (code !== undefined) {
      if (!R.isClaimCode(code) || cursor !== undefined) invalid('领取凭证格式无效。')
      const orderId = M.matches(M.ORDER_ID, code) ? code : (await findByClaimCode(store, code))?._id
      const order = orderId ? checked(await store.read(R.ORDERS,orderId),orderId,R.validOrder) : null
      expectEpoch(await control(),epoch)
      return { ok:true, epoch, rows:order && (!kind || order.kind === kind) && (!status || order.status === status) ? [R.orderView(order,true)] : [], nextCursor:null }
    }
    if (cursor !== undefined && !M.matches(orders ? orderCursor : R.REWARD_ID,cursor)) invalid('分页位置无效。')
    const field = orders ? 'sortKey' : '_id', collection = orders ? R.ORDERS : R.REWARDS
    const records = await store.scan(collection,filters,field,orders ? 'desc' : 'asc',cursor,M.PAGE_SIZE+1)
    expectEpoch(await control(),epoch)
    if (!records.every(orders ? R.validOrder : R.validReward) || records.some(row => Object.entries(filters).some(([key,val]) => row[key] !== val))) throw new Error('Invalid reward list')
    const rows = records.slice(0,M.PAGE_SIZE)
    const currentTime = now()
    return { ok:true, epoch, rows:rows.map(row => orders ? R.orderView(row,admin) : R.rewardView(row,currentTime)),
      nextCursor:records.length > M.PAGE_SIZE ? rows.at(-1)[field] : null }
  }

  async function save(event, actor, epoch) {
    M.fields(event,['token','id','expectedVersion','epoch','requestId','form'])
    const { id, expectedVersion, requestId } = event
    expectEpoch(epoch,event.epoch)
    if (!M.matches(R.REWARD_ID,id) || !M.matches(M.REQUEST_ID,requestId) || !M.count(expectedVersion)) invalid('保存请求无效。')
    const input = offerInput(event.form), fingerprint = M.hash(JSON.stringify([actor,epoch,expectedVersion,input]))
    return store.atomic(async tx => {
      const before = checked(await tx.get(R.REWARDS,id),id,R.validReward)
      if (before?.lastRewardRequest?.id === requestId) {
        if (before.lastRewardRequest.fingerprint !== fingerprint) conflict('此请求已用于不同的修改。')
        return { ok:true, reward:R.rewardView(before,now()) }
      }
      if ((before?.version ?? 0) !== expectedVersion || before && before.kind !== input.kind) conflict('项目已更新，请重新读取。')
      const { stockChange, prizes, limit, ...terms } = input
      const date = new Date(now()).toISOString()
      let stock = null, slots = null
      if (terms.kind === 'exchange') stock = stockAfter(before?.stock ?? 0,stockChange)
      else {
        if (before?.prizes.length > prizes.length || before?.prizes.some((p,i) => p.name !== prizes[i]?.name)) invalid('已保存的奖项名称与顺序不能修改；可停用奖项或追加新奖项。')
        slots = prizes.map((p,i) => ({ id:i+1, name:p.name, odds:p.odds, imageUrl:p.imageUrl, showInFront:p.showInFront, stock:stockAfter(before?.prizes[i]?.stock ?? 0,p.stockChange) }))
      }
      const row = { _id:id,...terms,stock,limit:limit ?? 0,prizes:slots,version:expectedVersion+1,createdAt:before?.createdAt ?? date,updatedAt:date,
        lastRewardRequest:{ id:requestId,fingerprint } }
      if (!R.validReward(row)) invalid('积分项目设置无效。')
      await tx.set(R.REWARDS,id,row)
      return { ok:true, reward:R.rewardView(row,now()) }
    })
  }

  async function consume(event, userId, epoch) {
    M.fields(event,['rewardId','expectedVersion','epoch','requestId'])
    expectEpoch(epoch,event.epoch)
    const { rewardId, expectedVersion, requestId } = event
    if (!M.matches(R.REWARD_ID,rewardId) || !M.matches(M.REQUEST_ID,requestId) || !M.count(expectedVersion,1)) invalid('积分消费请求无效。')
    const id = R.orderId(userId,requestId)
    let sample
    return store.atomic(async tx => {
      const prior = checked(await tx.get(R.ORDERS,id),id,R.validOrder)
      if (prior) {
        if (prior.userId !== userId || prior.rewardId !== rewardId || prior.rewardVersion !== expectedVersion || prior.epoch !== epoch) conflict('此请求已用于其他订单。')
        return { ok:true, order:R.orderView(prior) }
      }
      const reward = checked(await tx.get(R.REWARDS,rewardId),rewardId,R.validReward)
      if (!reward) missing()
      if (reward.version !== expectedVersion) conflict('积分或奖品规则已更新，请刷新后重试。')
      const time = now(), available = R.availability(reward,time), createdAt = new Date(time).toISOString()
      if (available === 'soldOut') M.fail('OUT_OF_STOCK','奖品库存不足，暂不能参加。')
      if (available !== 'available') M.fail('REWARD_CLOSED','当前不在可参与时间内。')
      const current = account(await tx.get(M.ACCOUNTS,userId),userId)
      if (current.balance < reward.cost) M.fail('INSUFFICIENT_POINTS','积分不足。')
      let prize = null, count = null
      if (reward.kind === 'draw') {
        const key = R.countId(userId,rewardId)
        const previous = checked(await tx.get(R.COUNTS,key),key,R.validCount)
        if ((previous?.used ?? 0) >= reward.limit) M.fail('DRAW_LIMIT','已达到本活动抽奖次数上限。')
        count = { _id:key,userId,rewardId,used:(previous?.used ?? 0)+1 }
        sample ??= random(R.ODDS)
        let boundary = 0
        for (const item of reward.prizes) if (sample < (boundary += item.odds)) { prize = item; break }
      }
      const status = reward.kind === 'draw' && !prize ? 'lost' : 'pending'
      let claimCode = null
      if (status === 'pending') {
        const prefix = reward.kind === 'draw' ? 'CJ' : 'DH'
        let found = false, previousRandom = null
        for (let attempt = 0; attempt < 32; attempt++) {
          const randomValue = Number(await random(100_000_000))
          const normalizedRandom = Number.isFinite(randomValue) ? Math.abs(Math.trunc(randomValue)) % 100_000_000 : null
          const fallback = parseInt(M.hash(`${id}:${attempt}`).slice(-8), 16) % 100_000_000
          const raw = normalizedRandom === null || attempt > 0 && normalizedRandom === previousRandom ? fallback : normalizedRandom
          previousRandom = normalizedRandom
          const suffix = String(raw).padStart(8, '0')
          const candidate = `${prefix}_${claimCodeDate(time)}_${R.activityCode(reward)}_${suffix}`
          const existing = await findByClaimCode(store, candidate)
          if (!existing) { claimCode = candidate; found = true; break }
        }
        if (!found) conflict('领取凭证生成失败，请重试。')
      }
      const row = { _id:id,userId,requestId,rewardId,rewardVersion:expectedVersion,epoch,kind:reward.kind,title:reward.title,
        prizeId:prize?.id ?? null,prizeName:prize?.name ?? null,cost:reward.cost,status,claimCode,
        drawRule:reward.kind === 'draw' ? { limit:reward.limit,sample,prizes:reward.prizes.map(({id,name,odds}) => ({id,name,odds})) } : null,
        createdAt,sortKey:`${createdAt}:${id}`,settlement:null,refundId:null }
      const debit = changePoints(current,row,`reward:${userId.slice(0,48)}`,requestId,
        reward.kind === 'draw' ? 'rewardDraw' : 'rewardExchange',-reward.cost,reward.title,epoch,createdAt)
      row.debitId = debit.entry._id
      if (reward.kind === 'exchange') await tx.set(R.REWARDS,rewardId,{ ...reward,stock:reward.stock-1 })
      else if (prize) await tx.set(R.REWARDS,rewardId,{ ...reward,prizes:reward.prizes.map(p => p.id === prize.id ? { ...p,stock:p.stock-1 } : p) })
      if (count) await tx.set(R.COUNTS,count._id,count)
      await tx.set(M.ACCOUNTS,userId,debit.account)
      await tx.set(M.LEDGER,debit.entry._id,debit.entry)
      await tx.set(R.ORDERS,id,row)
      return { ok:true, order:R.orderView(row) }
    })
  }

  async function settle(event, actor, epoch) {
    M.fields(event,['token','code','requestId','epoch','reason','confirmed'])
    expectEpoch(epoch,event.epoch)
    const { code, requestId, reason } = event, cancel = event.action === 'rewards.cancelAdmin'
    if (!R.isClaimCode(code) || !M.matches(M.REQUEST_ID,requestId) || (cancel ? !M.label(reason,200) : reason !== undefined)) invalid('领取凭证或撤销原因无效。')
    if (event.confirmed !== true) M.fail('CONFIRMATION_REQUIRED','请确认本次操作。')
    const orderId = M.matches(M.ORDER_ID, code) ? code : (await findByClaimCode(store, code))?._id
    if (!orderId) missing()
    return store.atomic(async tx => {
      const row = checked(await tx.get(R.ORDERS,orderId),orderId,R.validOrder)
      if (!row) missing()
      const status = cancel ? 'cancelled' : 'redeemed'
      if (row.status === status && row.settlement?.epoch === epoch && row.settlement.operator === actor
        && row.settlement.requestId === requestId && row.settlement.reason === (cancel ? reason : null)) return { ok:true, order:R.orderView(row,true) }
      if (row.status !== 'pending') conflict('该凭证已处理或没有可领取的奖品。')
      const at = new Date(Math.max(Date.parse(row.createdAt),now())).toISOString()
      const next = { ...row,status,settlement:{ operator:actor,requestId,at,epoch,reason:cancel ? reason : null } }
      if (cancel) {
        const reward = checked(await tx.get(R.REWARDS,row.rewardId),row.rewardId,R.validReward)
        if (!reward || reward.kind !== row.kind || reward.kind === 'draw' && reward.prizes[row.prizeId-1]?.name !== row.prizeName) throw new Error('Missing reward stock')
        const current = account(await tx.get(M.ACCOUNTS,row.userId),row.userId)
        const refund = changePoints(current,row,`reward-refund:${actor}`,M.hash(code).slice(0,32),'rewardRefund',row.cost,reason,epoch,at)
        const restored = reward.kind === 'exchange' ? { ...reward,stock:stockAfter(reward.stock,1) }
          : { ...reward,prizes:reward.prizes.map(p => p.id === row.prizeId ? { ...p,stock:stockAfter(p.stock,1) } : p) }
        await tx.set(R.REWARDS,reward._id,restored)
        await tx.set(M.ACCOUNTS,row.userId,refund.account)
        await tx.set(M.LEDGER,refund.entry._id,refund.entry)
        next.refundId = refund.entry._id
      }
      await tx.set(R.ORDERS,orderId,next)
      return { ok:true, order:R.orderView(next,true) }
    })
  }

  return pointsHandler(async event => {
    const action = event?.action
    if (!['rewards.consume','rewards.saveAdmin','rewards.redeemAdmin','rewards.cancelAdmin',...READ_ACTIONS].includes(action)) invalid('不支持的积分消费操作。')
    const admin = action.endsWith('Admin')
    let userId, actor
    if (admin) {
      const auth = await authorize?.(event.token)
      if (!auth?.ok) return auth || { ok:false,error:{ code:'UNAUTHORIZED',message:'请先登录管理后台。' } }
      actor = auth.admin?.username
      if (auth.admin?.role !== 'admin' || !M.label(actor,32)) M.fail('FORBIDDEN','仅平台管理员可管理积分奖品。')
    } else {
      const wx = context?.()
      if (!wx?.OPENID || typeof wx.OPENID !== 'string' || wx.APPID !== expectedAppId) M.fail('AUTH_REQUIRED','请先登录微信小程序。')
      userId = M.hash(`${wx.APPID}:${wx.OPENID}`)
      if (!profileMatches(await store.read('users',userId),userId,expectedAppId)) M.fail('AUTH_REQUIRED','请先登录微信小程序。')
    }
    const epoch = await control()
    if (READ_ACTIONS.includes(action)) return list(event,admin,userId,epoch,action === 'rewards.ordersMine' || action === 'rewards.ordersAdmin')
    if (action === 'rewards.consume') return consume(event,userId,epoch)
    if (action === 'rewards.saveAdmin') return save(event,actor,epoch)
    return settle(event,actor,epoch)
  },logger)
}

module.exports = { createRewardsService, READ_ACTIONS }
