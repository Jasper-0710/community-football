import { PointsClientError } from './points'

export const rewardKinds = ['exchange', 'draw'] as const
export type RewardKind = typeof rewardKinds[number]
export const rewardLabels = { exchange:'礼品兑换', draw:'积分抽奖' }
export const orderLabels = { pending:'待领取',redeemed:'已核销',cancelled:'已撤销',lost:'未中奖' }
export type RewardStatus = keyof typeof orderLabels
export const availabilityLabels = { available:'可参加',inactive:'已下架',scheduled:'尚未开始',ended:'已结束',soldOut:'库存不足' }
export type Reward = {
  id:string; version:number; kind:RewardKind; title:string; description:string; imageUrl:string; activityCode:string; cost:number
  startAt:string; endAt:string; active:boolean; availability:keyof typeof availabilityLabels; stock:number|null
  limit:number; prizes:{id:number;name:string;odds:number;stock:number;imageUrl:string;showInFront:boolean}[]|null
}
export type RewardOrder = {
  id:string; rewardId:string; kind:RewardKind; status:RewardStatus; title:string; prizeName:string|null; cost:number
  createdAt:string; settledAt:string|null; cancelReason:string|null; claimCode:string|null; userId?:string; operator?:string|null
}
type Terms = Pick<Reward,'kind'|'title'|'description'|'imageUrl'|'activityCode'|'cost'|'startAt'|'endAt'|'active'>
export type RewardForm = Terms & ({kind:'exchange';stockChange:number} | {kind:'draw';limit:number;prizes:{name:string;odds:number;stockChange:number;imageUrl:string;showInFront:boolean}[]})
export type RewardPurchase = { rewardId:string; expectedVersion:number; epoch:number; requestId:string }
export type SaveReward = { id:string; expectedVersion:number; epoch:number; requestId:string; form:RewardForm }
export type SettleReward = { code:string; epoch:number; requestId:string; reason?:string; confirmed:true }
export type RewardPage<T> = { rows:T[]; epoch:number; nextCursor:string|null }
export const isRewardId = (v:unknown): v is string => typeof v === 'string' && /^pw_[a-f0-9]{32}$/.test(v)
export const isRewardCode = (v:unknown): v is string => typeof v === 'string' && /^po_[a-f0-9]{32}$/.test(v)
export const isRewardClaimCode = (v:unknown): v is string => typeof v === 'string' && /^(?:DH|CJ)_\d{8}_[A-Za-z0-9]{2,20}_\d{8}$/.test(v) || isRewardCode(v)
const integer = (v:unknown, min=0): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= min
const text = (x:unknown): x is string => typeof x === 'string' && x.length > 0
const date = (x:unknown) => text(x) && Number.isFinite(Date.parse(x))
const kind = (v:unknown): v is RewardKind => v === 'exchange' || v === 'draw'
const has = (row:object, value:unknown) => typeof value === 'string' && Object.prototype.hasOwnProperty.call(row,value)
const activityCode = (id:string) => id.slice(3,11).toUpperCase()
const validActivityCode = (v:unknown) => typeof v === 'string' && /^[A-Za-z0-9]{2,20}$/.test(v)
const validImage = (v:unknown) => typeof v === 'string' && (!v || /^https:\/\//i.test(v))
const invalid = (): never => { throw new PointsClientError('INVALID_RESPONSE','积分奖品服务回执无效，请重新读取。') }

export function parseReward(v:any):Reward {
  if (!v || !isRewardId(v.id) || !integer(v.version,1) || !kind(v.kind) || !text(v.title) || typeof v.description !== 'string'
    || !validImage(v.imageUrl) || !integer(v.cost,1) || !date(v.startAt) || !date(v.endAt)
    || typeof v.active !== 'boolean' || !has(availabilityLabels,v.availability)) return invalid()
  const code = v.activityCode === undefined || v.activityCode === '' ? activityCode(v.id) : v.activityCode
  if (!validActivityCode(code)) return invalid()
  let prizes:Reward['prizes'] = null
  if (v.kind === 'exchange') {
    if (!integer(v.stock) || v.prizes !== null || v.limit !== 0) return invalid()
  } else {
    if (v.stock !== null || !integer(v.limit,1) || !Array.isArray(v.prizes) || !v.prizes.length || v.prizes.length > 8) return invalid()
    prizes = v.prizes.map((p:any,i:number) => {
      const imageUrl = p?.imageUrl === undefined ? '' : p.imageUrl
      const showInFront = p?.showInFront === undefined ? false : p.showInFront
      return p?.id === i+1 && text(p.name) && integer(p.odds) && p.odds <= 10000 && integer(p.stock)
        && validImage(imageUrl) && typeof showInFront === 'boolean'
        ? { id:p.id,name:p.name,odds:p.odds,stock:p.stock,imageUrl,showInFront } : invalid()
    })
    if (prizes!.reduce((sum,p) => sum+p.odds,0)>10000) return invalid()
  }
  const {id,version,title,description,imageUrl,cost,startAt,endAt,active,stock,limit,availability} = v
  return {id,version,kind:v.kind,title,description,imageUrl,activityCode:code,cost,startAt,endAt,active,stock,limit,availability,prizes}
}
export function parseRewardOrder(v:any):RewardOrder {
  const claimOK = v?.claimCode === null || isRewardClaimCode(v?.claimCode)
  if (!v || !isRewardCode(v.id) || !isRewardId(v.rewardId) || !kind(v.kind) || !has(orderLabels,v.status) || !text(v.title)
    || !integer(v.cost,1) || !date(v.createdAt) || !claimOK || (v.status === 'pending' ? !isRewardClaimCode(v.claimCode) : v.claimCode !== null)
    || (v.status === 'redeemed' || v.status === 'cancelled' ? !date(v.settledAt) : v.settledAt !== null)
    || (v.status === 'cancelled' ? !text(v.cancelReason) : v.cancelReason !== null)
    || (v.kind === 'exchange' || v.status === 'lost' ? v.prizeName !== null : !text(v.prizeName))) return invalid()
  const {id,rewardId,title,prizeName,cost,status,createdAt,settledAt,cancelReason,claimCode} = v
  return { id,rewardId,kind:v.kind,title,prizeName,cost,status,createdAt,settledAt,cancelReason,claimCode,
    ...(typeof v.userId === 'string' && /^[a-f0-9]{64}$/.test(v.userId) ? {userId:v.userId,operator:typeof v.operator === 'string' ? v.operator : null} : {}) }
}
export function parseRewardPage<T>(v:any, parse:(v:unknown)=>T):RewardPage<T> {
  if (v?.ok !== true || !integer(v.epoch) || !Array.isArray(v.rows) || v.rows.length > 20 || (v.nextCursor !== null && !text(v.nextCursor))) return invalid()
  return {rows:v.rows.map(parse),epoch:v.epoch,nextCursor:v.nextCursor}
}
export function parseRewardPurchase(v:any, request:RewardPurchase) {
  const order=parseRewardOrder(v?.order)
  if (v.ok !== true || order.rewardId !== request.rewardId) return invalid()
  return order
}
export function rewardRequestId() {
  const values = typeof globalThis.crypto?.getRandomValues === 'function' ? globalThis.crypto.getRandomValues(new Uint8Array(16)) : Array.from({length:16},() => Math.floor(Math.random()*256))
  return Array.from(values,v => v.toString(16).padStart(2,'0')).join('')
}
export const rewardPercent = (basisPoints:number) => `${basisPoints/100}%`
export function isRewardPurchase(v:any):v is RewardPurchase {
  return Boolean(v && isRewardId(v.rewardId) && integer(v.expectedVersion,1) && integer(v.epoch) && typeof v.requestId === 'string' && /^[a-f0-9]{32}$/.test(v.requestId))
}
export function definiteRewardError(e:unknown) {
  return Boolean(e && typeof e === 'object' && 'code' in e && ['INVALID_ARGUMENT','CONFLICT','OUT_OF_STOCK','REWARD_CLOSED','DRAW_LIMIT','INSUFFICIENT_POINTS','POINTS_LIMIT','NOT_FOUND','FORBIDDEN'].includes(String(e.code)))
}
