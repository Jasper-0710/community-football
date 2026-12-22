import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { parseRewardOrder, parseRewardPage, parseReward } from '../src/domain/rewards'
import { parseMyPoints } from '../src/domain/points'

const require = createRequire(import.meta.url)
const P = require('../cloudfunctions/adminAuth/points-model')
const R = require('../cloudfunctions/adminAuth/rewards-model')
const M = require('../cloudfunctions/adminAuth/recovery-model')
const { createRewardsService } = require('../cloudfunctions/adminAuth/rewards')
const { createAdminPointsService } = require('../cloudfunctions/adminAuth/points-admin')
const { createMyPointsService } = require('../cloudfunctions/adminAuth/points-read')
const { createRecoveryMemory } = require('./helpers/recovery-store.cjs')
const app = 'test-app', date = Date.parse('2026-12-11T04:00:00.000Z')
const req = (n:number) => n.toString(16).padStart(32,'0')
const shop = `pw_${req(1)}`, draw = `pw_${req(2)}`
const uid = P.hash(`${app}:alice`), other = P.hash(`${app}:bob`)
const terms = {title:'社区球衣',description:'',imageUrl:'',startAt:'2026-12-11T03:00:00.000Z',endAt:'2026-12-14T04:00:00.000Z',cost:10,active:true}
const sale = { ...terms,kind:'exchange',stockChange:1 }
const campaign = { ...terms,title:'社区抽奖',kind:'draw',limit:2,prizes:[{name:'球衣',odds:2500,stockChange:1},{name:'球袜',odds:2500,stockChange:2}] }
const consume = (rewardId:string,n:number,version=1) => ({action:'rewards.consume',rewardId,requestId:req(n),expectedVersion:version,epoch:0})

async function fixture() {
  const { collections, store:db, control } = createRecoveryMemory()
  for (const [id,openId] of [[uid,'alice'],[other,'bob']]) collections.users.set(id,{_id:id,appId:app,openId})
  let failSet = '', clock = date, sample = 0, sampleCalls = 0, claimFallback = 0, claimRandoms:number[] = []
  const store = { ...db,
    read:async (name:string,id:string) => structuredClone(collections[name].get(id)),
    scan:async (name:string, filters:Record<string,unknown>,field:string,dir:string,cursor:string|undefined,n:number) => [...collections[name].values()]
      .filter(row => Object.entries(filters).every(([k,v]) => row[k] === v) && (!cursor || (dir === 'asc' ? row[field] > cursor : row[field] < cursor)))
      .sort((a,b) => a[field] === b[field] ? 0 : (a[field] > b[field] ? 1 : -1)*(dir === 'asc' ? 1 : -1)).slice(0,n),
    list:async (id:string,through:number,n:number) => [...collections.pointsLedger.values()].filter(row => row.userId === id && row.sequence <= through).sort((a,b) => b.sequence-a.sequence).slice(0,n),
    atomic:(fn:any) => db.atomic((tx:any) => fn({...tx,async set(name:string,id:string,value:object) { if (name === failSet) throw new Error('simulated aborted write'); await tx.set(name,id,value) }})),
  }
  const authorize=async (token:string) => token === 'admin' || token === 'verifier' ? {ok:true,admin:{username:token,role:token}}
    : {ok:false,error:{code:'UNAUTHORIZED',message:'未登录'}}
  const opts={store,readControl:control.read,now:() => clock,expectedAppId:app,logger:{error(){}}}
  const admin=createRewardsService({...opts,authorize})
  const user=(OPENID='alice',APPID=app) => createRewardsService({...opts,context:() => ({APPID,OPENID}),random:(max:number) => max === R.ODDS ? (sampleCalls++,sample) : claimRandoms.shift() ?? claimFallback++})
  const adjustment=createAdminPointsService({...opts,authorize})
  for (const [i,id] of [uid,other].entries()) assert.equal((await adjustment({action:'points.adjustAdmin',token:'admin',userId:id,
    delta:100,expectedSequence:0,epoch:0,requestId:req(91+i),reason:'模拟积分',confirmed:true})).ok,true)
  const save=(id:string,form:object,version=0,n=1) => admin({action:'rewards.saveAdmin',token:'admin',id,expectedVersion:version,epoch:0,requestId:req(n),form})
  const settle=(code:string,reason?:string,n=20) => admin({action:reason ? 'rewards.cancelAdmin' : 'rewards.redeemAdmin',code,token:'admin',epoch:0,confirmed:true,requestId:req(n),...(reason ? {reason} : {})})
  return {collections,db,control,admin,user,save,settle,mine:createMyPointsService({...opts,context:() => ({APPID:app,OPENID:'alice'})}),
    at:(t:number) => { clock=t },sample:(v:number) => { sample=v },queueClaimRandom:(...values:number[]) => { claimRandoms.push(...values) },sampleCalls:() => sampleCalls,fail:(v:string) => { failSet=v }}
}

test('S2-05 exchange is atomic, replayable, and reserves only the last available unit once', async () => {
  const f=await fixture()
  assert.equal((await f.save(shop,sale)).reward.stock,1)
  f.fail(R.ORDERS)
  assert.equal((await f.user()(consume(shop,3))).error.code,'SERVICE_UNAVAILABLE')
  assert.equal(f.collections.pointsRewards.get(shop).stock,1)
  assert.equal(f.collections.pointsAccounts.get(uid).balance,100)
  assert.equal(f.collections.pointsLedger.size,2)
  f.fail('')
  const a=consume(shop,3), outcomes=await Promise.all([f.user()(a),f.user('bob')(consume(shop,4))]);
  assert.equal(outcomes.filter(o => o.ok).length,1)
  assert.equal(outcomes.filter(o => o.error?.code === 'OUT_OF_STOCK').length,1)
  const user=outcomes[0].ok ? f.user() : f.user('bob'), input=outcomes[0].ok ? a : consume(shop,4)
  assert.deepEqual((await user(input)).order,outcomes.find(o => o.ok).order)
  assert.equal(f.collections.pointsOrders.size,1)
  assert.equal(f.collections.pointsLedger.size,3)
  assert.equal(f.collections.pointsRewards.get(shop).stock,0)
  assert.equal((await f.save(shop,{...sale,stockChange:2},1,2)).reward.stock,2)
  assert.equal((await f.save(shop,{...sale,stockChange:2},1,2)).reward.stock,2)
  assert.equal((await f.save(shop,{...sale,stockChange:3},1,2)).error.code,'CONFLICT')
  assert.equal((await f.user()({...consume(shop,7),expectedVersion:1})).error.code,'CONFLICT')
  assert.equal((await f.user()({...consume(shop,7,2),userId:other})).error.code,'INVALID_ARGUMENT')
})

test('S2-05 claim codes use independent 8-digit randomness and retry collisions', async () => {
  const f=await fixture()
  await f.save(shop,{...sale,stockChange:3})
  f.queueClaimRandom(12345678)
  const first=(await f.user()(consume(shop,301))).order
  assert.match(first.claimCode,/^DH_20261211_[A-Z0-9]+_12345678$/)
  f.queueClaimRandom(12345678,87654321)
  const second=(await f.user()(consume(shop,302))).order
  assert.match(second.claimCode,/^DH_20261211_[A-Z0-9]+_87654321$/)
  assert.notEqual(first.claimCode,second.claimCode)

  await f.save(draw,campaign)
  f.sample(2499); f.queueClaimRandom(76543210)
  const win=(await f.user('bob')(consume(draw,303))).order
  assert.match(win.claimCode,/^CJ_20261211_[A-Z0-9]+_76543210$/)
  assert.equal(win.prizeName,'球衣')
})

test('S2-05 owner isolation, admin-only fulfilment, and single cancellation refund', async () => {
  const f=await fixture()
  await f.save(shop,{...sale,stockChange:2})
  const first=parseRewardOrder((await f.user()(consume(shop,3))).order)
  const second=parseRewardOrder((await f.user()(consume(shop,4))).order)
  assert.equal((await f.user('bob')({action:'rewards.ordersMine'})).rows.length,0)
  assert.equal((await f.user('alice','wrong-app')({action:'rewards.ordersMine'})).error.code,'AUTH_REQUIRED')
  assert.equal((await f.admin({action:'rewards.ordersAdmin',token:'verifier'})).error.code,'FORBIDDEN')
  assert.equal((await f.admin({action:'rewards.ordersAdmin',token:'admin',code:first.claimCode})).rows[0].userId,uid)
  const verified=(await f.settle(first.id)).order
  assert.equal(verified.status,'redeemed'); assert.equal(verified.claimCode,null)
  assert.deepEqual((await f.settle(first.id)).order,verified)
  assert.equal((await f.settle(first.id,'已发放',21)).error.code,'CONFLICT')
  f.fail(P.LEDGER)
  assert.equal((await f.settle(second.id,'未领取',22)).error.code,'SERVICE_UNAVAILABLE')
  assert.equal(f.collections.pointsRewards.get(shop).stock,0)
  f.fail('')
  const cancelled=(await f.settle(second.id,'未领取',22)).order
  assert.equal(cancelled.status,'cancelled')
  assert.deepEqual((await f.settle(second.id,'未领取',22)).order,cancelled)
  assert.equal((await f.settle(second.id,'未领取',23)).error.code,'CONFLICT')
  assert.equal(f.collections.pointsRewards.get(shop).stock,1)
  const points=parseMyPoints(await f.mine({action:'points.listMine'}))
  assert.equal(points.balance,90)
  assert.deepEqual(points.entries.map(row => row.kind),['rewardRefund','rewardExchange','rewardExchange','adminGrant'])
  assert.equal(points.entries[0].orderId,second.id)
  assert.equal((points.entries[1] as any).operator,undefined)
})

test('S2-05 bounds probability, tracks misses, enforces the personal limit, and pauses sold-out draws', async () => {
  const f=await fixture()
  assert.equal((await f.save(draw,{...campaign,prizes:[...campaign.prizes,{name:'错误',odds:5001,stockChange:2}]})).error.code,'INVALID_ARGUMENT')
  await f.save(draw,campaign)
  const page=parseRewardPage(await f.user()({action:'rewards.catalog',kind:'draw'}),parseReward)
  assert.equal(page.rows[0].prizes?.[0].odds,2500)
  f.sample(5000)
  const first=await f.user()(consume(draw,10))
  assert.equal(first.order.status,'lost'); assert.equal(first.order.claimCode,null)
  assert.deepEqual((await f.user()(consume(draw,10))).order,first.order); assert.equal(f.sampleCalls(),1)
  f.sample(2500)
  assert.equal((await f.user()(consume(draw,11))).order.prizeName,'球袜')
  assert.equal((await f.user()(consume(draw,12))).error.code,'DRAW_LIMIT')
  f.sample(2499)
  const win=(await f.user('bob')(consume(draw,12))).order
  assert.equal(win.prizeName,'球衣')
  assert.equal((await f.user('bob')(consume(draw,13))).error.code,'OUT_OF_STOCK')
  assert.equal(f.collections.pointsAccounts.get(other).balance,90)
  assert.equal((await f.settle(win.id,'放弃奖品',24)).order.status,'cancelled')
  assert.equal(f.collections.pointsRewards.get(draw).prizes[0].stock,1)
  assert.equal(f.collections.pointsAccounts.get(other).balance,100)
  assert.equal(f.collections.pointsDrawCounts.get(R.countId(other,draw)).used,1)
  const old = f.collections.pointsRewards.get(draw)
  assert.equal((await f.save(draw,{...campaign,prizes:campaign.prizes.map((p,i) => ({...p,stockChange:0,odds:i ? 100 : 900}))},old.version,25)).ok,true)
  assert.equal(f.collections.pointsOrders.get(first.order.id).drawRule.prizes[0].odds,2500)
  f.at(Date.parse(terms.endAt))
  assert.equal((await f.user('bob')(consume(draw,13,2))).error.code,'REWARD_CLOSED')
})

test('S2-05 paginates without leaking orders or committing a denied purchase; backup keeps order/ledger links', async () => {
  const f=await fixture()
  await f.save(shop,{...sale,cost:1,stockChange:30})
  for(let i=100;i<122;i++) assert.equal((await f.user()(consume(shop,i))).ok,true)
  const page=await f.user()({action:'rewards.ordersMine'}), rest=await f.user()({action:'rewards.ordersMine',cursor:page.nextCursor})
  assert.equal(new Set([...page.rows,...rest.rows].map(o=>o.id)).size,22)
  const sample=page.rows[0]
  await f.save(draw,{...campaign,cost:101})
  assert.equal((await f.user('bob')(consume(draw,201))).error.code,'INSUFFICIENT_POINTS')
  assert.equal(f.collections.pointsDrawCounts.size,0)
  const older=await f.db.snapshot()
  await f.settle(sample.id)
  const current=await f.db.snapshot()
  assert.equal(M.validateData(current).pointsOrders.length,22)
  assert.throws(() => M.materialize(older,current),/覆盖已核销/)
  const corrupt=structuredClone(current)
  corrupt.pointsOrders[0].debitId=corrupt.pointsOrders[1].debitId
  assert.throws(() => M.validateData(corrupt),/订单与流水/)
  const strict=structuredClone(current); delete strict.pointsDrawCounts
  assert.throws(() => M.validateData(strict),/集合范围/)
  const oldEmpty=Object.fromEntries(M.COLLECTIONS.filter((name:string)=>!M.REWARD_COLLECTIONS.includes(name)).map((name:string)=>[name,[]]))
  assert.deepEqual(M.validateData(oldEmpty).pointsOrders,[])
})
