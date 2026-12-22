import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import { createServer as createVite } from 'vite'

const require=createRequire(import.meta.url)
const {createRecoveryMemory}=require('../tests/helpers/recovery-store.cjs')
const {createMemoryStore}=require('../tests/helpers/admin-store.cjs')
const {createAdminService,createAccount}=require('../cloudfunctions/adminAuth/service')
const {createHttpHandler}=require('../cloudfunctions/adminAuth/http')
const {createRewardsService}=require('../cloudfunctions/adminAuth/rewards')
const {createAdminPointsService}=require('../cloudfunctions/adminAuth/points-admin')
const {createMyPointsService}=require('../cloudfunctions/userProfile/points-read')
const P=require('../cloudfunctions/userProfile/points-model')
const preview=process.argv.includes('--preview'), front='http://127.0.0.1:5323', back='http://127.0.0.1:5324'
const config=resolve(`.tools/s2-rewards-${preview?'preview':'test'}.vite.config.ts`), out='artifacts/rewards'
const password='Local-Rewards-2026', app='local-rewards', openId='sample-user', id=P.hash(`${app}:${openId}`), now=() => Date.parse('2026-12-11T04:00:00Z')
const date=new Date(now()).toISOString(), profile={id,role:'user',nickname:'模拟用户',phone:'',activityVerifier:false,avatarFileId:'',avatarUrl:'',avatarUploadEnabled:false,createdAt:date,updatedAt:date}
const memory=createRecoveryMemory(), collections=memory.collections
collections.users.set(id,{_id:id,appId:app,openId})
const store={...memory.store,async read(name,key){return collections[name].get(key)},
  async scan(name,filters,field,direction,cursor,limit){return [...collections[name].values()]
    .filter(row=>Object.entries(filters).every(([k,v])=>row[k]===v)&&(!cursor||(direction==='asc'?row[field]>cursor:row[field]<cursor)))
    .sort((a,b)=>a[field]===b[field]?0:(a[field]>b[field]?1:-1)*(direction==='asc'?1:-1)).slice(0,limit)},
  async list(userId,through,limit){return [...collections.pointsLedger.values()].filter(row=>row.userId===userId&&row.sequence<=through).sort((a,b)=>b.sequence-a.sequence).slice(0,limit)},
}
const options={store,readControl:memory.control.read,now,expectedAppId:app,logger:{error(){}}}, context=()=>({APPID:app,OPENID:openId})
const adminAuth=createAdminService({store:createMemoryStore(await createAccount('admin',password,now())).store,now})
const authorize=token=>adminAuth({action:'session',token})
const adminRewards=createRewardsService({...options,authorize}), userRewards=createRewardsService({...options,context,...(!preview?{random:()=>0}:{})})
const mine=createMyPointsService({...options,context})
const session=await adminAuth({action:'login',username:'admin',password})
assert.equal(session.ok,true)
const token=session.token
assert.equal((await createAdminPointsService({...options,authorize})({action:'points.adjustAdmin',token,userId:id,requestId:'d'.repeat(32),delta:100,
  expectedSequence:0,epoch:0,confirmed:true,reason:'本地演示起始积分'})).ok,true)
if(preview){
  const base={description:'本地测试数据',imageUrl:'',active:true,cost:10,startAt:'2026-12-10T00:00:00.000Z',endAt:'2026-12-14T00:00:00.000Z'}
  for(const [char,form] of [['a',{...base,title:'社区足球围巾',kind:'exchange',stockChange:5}],['b',{...base,title:'社区抽奖',kind:'draw',limit:3,prizes:[{name:'社区训练球',odds:2000,stockChange:4}]}]])
    assert.equal((await adminRewards({action:'rewards.saveAdmin',token,requestId:char.repeat(32),id:`pw_${char.repeat(32)}`,expectedVersion:0,epoch:0,form})).ok,true)
}
const http=createHttpHandler(event=>event.action.startsWith('rewards.')?adminRewards(event):adminAuth(event),[back])
let lose=!preview
const server=createServer(async(req,res)=>{
  let body='';for await(const chunk of req) body+=chunk
  if(req.url==='/simulate-wechat'){
    if(req.headers.origin!==front){res.writeHead(403);res.end();return}
    res.setHeader('Access-Control-Allow-Origin',front);res.setHeader('Access-Control-Allow-Headers','Content-Type')
    if(req.method==='OPTIONS'){res.writeHead(204);res.end();return}
    const event=JSON.parse(body), result=event.action==='getOrCreate'?{ok:true,profile}:event.action==='points.listMine'?await mine(event):await userRewards(event)
    if(lose&&event.action==='rewards.consume'&&result.ok){lose=false;res.end(JSON.stringify({ok:false,error:{code:'SERVICE_UNAVAILABLE',message:'模拟回执丢失，请查询上次结果。'}}));return}
    res.end(JSON.stringify(result));return
  }
  const result=await http({httpMethod:req.method,headers:req.headers,body});res.writeHead(result.statusCode,result.headers);res.end(result.body)
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const endpoint=`http://127.0.0.1:${server.address().port}`
await mkdir('.tools',{recursive:true});await mkdir(out,{recursive:true})
const transport=`export class WechatCloudError extends Error {}\nexport function initializeWechatCloud() {}\nlet guard=()=>{}\nexport function setWechatRecoveryGuard(fn){guard=fn}\nexport async function callWechatCloudFunction(name,data){guard(name,data);const r=await fetch(${JSON.stringify(endpoint+'/simulate-wechat')},{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});return r.json()}`
await writeFile(config,`import {defineConfig} from 'vite';import uni from '@dcloudio/vite-plugin-uni';export default defineConfig({cacheDir:'.tools/s2-rewards-h5-cache',plugins:[{name:'s2-rewards-fixture',enforce:'pre',transform(code,id){if(id.endsWith('/src/services/wechat-cloud.ts'))return ${JSON.stringify(transport)};if(id.endsWith('/src/services/user-profile.ts'))return code.replace(/export function supportsWechatProfile\\(\\): boolean \\{[\\s\\S]*?\\n\\}/,'export function supportsWechatProfile(): boolean { return true }')}},uni()],server:{host:'127.0.0.1',port:5323,strictPort:true,hmr:false}})`)
process.env.VITE_ADMIN_API_URL=endpoint
const adminVite=await createVite({configFile:'admin/vite.config.ts',mode:'test',cacheDir:resolve('.tools/s2-rewards-admin-cache'),server:{host:'127.0.0.1',port:5324,strictPort:true,hmr:false}})
await adminVite.listen()
const client=spawn('node',['node_modules/@dcloudio/vite-plugin-uni/bin/uni.js','--config',config,'--host','127.0.0.1','--port','5323'],{
  detached:true,env:{...process.env,VITE_COMPETITION_API_URL:'',VITE_PUBLIC_FALLBACK_API_URL:'',CHOKIDAR_USEPOLLING:'true'},stdio:['ignore','pipe','pipe'],
})
let log='', browser, admin, user
for(const stream of [client.stdout,client.stderr])stream.on('data',part=>{log=(log+part).slice(-8000)})
const checks=[], errors=[]
const check=name=>{checks.push(name);console.log(`PASS ${name}`)}
try{
  const deadline=Date.now()+30000
  for(;;){if(client.exitCode!==null||Date.now()>deadline)throw new Error(log);try{if((await fetch(front,{signal:AbortSignal.timeout(1500)})).ok)break}catch{}await new Promise(r=>setTimeout(r,200))}
  if(preview){
    console.log(`模拟后台：${back}   登录：admin / ${password}\n模拟用户：${front}/#/pages/profile/points（点微信登录进入模拟账号）`)
    await new Promise(done=>{process.once('SIGTERM',done);process.once('SIGINT',done)})
  }else{
    browser=await chromium.launch({channel:'chrome',headless:true})
    const pages=await browser.newContext({viewport:{width:1360,height:1000},locale:'zh-CN',timezoneId:'Asia/Shanghai'})
    pages.setDefaultTimeout(15000)
    await pages.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort())
    admin=await pages.newPage();user=await pages.newPage()
    for(const page of [admin,user])page.on('pageerror',e=>errors.push(e.message))
    await admin.goto(back);await admin.getByLabel('管理员账号').fill('admin');await admin.getByLabel('登录密码').fill(password);await admin.getByRole('button',{name:'登录管理后台'}).click()
    await admin.getByRole('button',{name:'积分奖品',exact:true}).click()
    const fill=async(title)=>{await admin.getByLabel('名称',{exact:true}).fill(title);await admin.getByLabel('开始时间（北京时间）').fill('2026-12-10T10:00');await admin.getByLabel('结束时间（北京时间）').fill('2026-12-14T10:00');await admin.getByLabel('启用',{exact:true}).check()}
    await admin.getByRole('button',{name:'新增兑换礼品'}).click();await fill('社区足球围巾');await admin.getByLabel('初始库存').fill('2');await admin.getByRole('button',{name:'保存项目'}).click();await admin.getByText('剩余 2 件',{exact:true}).waitFor()
    await user.goto(`${front}/#/pages/profile/points`);await user.getByText('微信登录',{exact:true}).click();await user.getByText('礼品兑换',{exact:true}).click()
    async function buy(name){await user.getByText(name,{exact:true}).click();await user.getByText('确定',{exact:true}).click()}
    await buy('确认兑换');await user.getByText('模拟回执丢失，请查询上次结果。',{exact:true}).waitFor();await user.reload();await user.getByText('查询上次结果',{exact:true}).click()
    await user.getByText(/领取凭证：(DH|CJ)_/).first().waitFor();assert.equal(collections.pointsAccounts.get(id).balance,90);assert.equal(collections.pointsOrders.size,1)
    check('小程序兑换、刷新后查询旧回执、一次扣分和库存一致')
    const first=[...collections.pointsOrders.keys()][0]
    await admin.getByRole('button',{name:'订单与核销'}).click();await admin.getByLabel('领取凭证').fill(first);await admin.getByRole('button',{name:'查询订单'}).click()
    admin.once('dialog',dialog=>dialog.accept());await admin.getByRole('button',{name:'核销领取'}).click();await admin.getByText('领取凭证已核销。',{exact:true}).waitFor()
    await user.getByText('刷新',{exact:true}).click();await user.getByText('已核销',{exact:true}).waitFor();assert.equal(await user.getByText(/领取凭证：(DH|CJ)_/).count(),0)
    check('后台按凭证核销，小程序回读且旧凭证撤下')
    await user.getByText('礼品兑换',{exact:true}).click();await buy('确认兑换');await user.getByText(/领取凭证：(DH|CJ)_/).first().waitFor()
    const second=[...collections.pointsOrders.keys()].find(key=>key!==first)
    await admin.getByLabel('领取凭证').fill(second);await admin.getByRole('button',{name:'查询订单'}).click();await admin.getByRole('button',{name:'撤销订单'}).click();await admin.getByLabel('撤销原因').fill('测试退回');admin.once('dialog',dialog=>dialog.accept());await admin.getByRole('button',{name:'确认撤销'}).click();await admin.getByText('已撤销，积分和库存已退回。',{exact:true}).waitFor()
    assert.equal(collections.pointsAccounts.get(id).balance,90);assert.equal([...collections.pointsRewards.values()][0].stock,1)
    check('撤销未核销订单，退回积分和库存')
    await admin.getByRole('button',{name:'积分抽奖',exact:true}).click();await admin.getByRole('button',{name:'新增抽奖活动'}).click();await fill('社区抽奖');await admin.getByLabel('奖项 1 名称').fill('足球');await admin.getByLabel('中奖概率（%）').fill('50');await admin.getByLabel('库存增减（当前 0 件）').fill('1');await admin.getByLabel('前端展示奖项概览').check();await admin.getByRole('button',{name:'保存项目'}).click();await admin.getByText('社区抽奖',{exact:true}).waitFor()
    const drawTab=user.locator('.reward-tabs').getByText('积分抽奖',{exact:true})
    await drawTab.click();await user.getByText('未中奖',{exact:true}).waitFor();await buy('参与抽奖');await user.getByText('恭喜获得「足球」。',{exact:true}).waitFor()
    await drawTab.click();await user.getByText('库存不足',{exact:true}).waitFor();assert.equal(collections.pointsAccounts.get(id).balance,80)
    check('抽奖配置、概率展示、中奖及售罄暂停')
    for(const w of [390,320])for(const [name,page] of [['admin',admin],['client',user]]){
      await page.setViewportSize({width:w,height:850});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,`${name} ${w}px`)
      await page.screenshot({path:`${out}/${name}-${w}.png`,fullPage:true})
    }
    assert.deepEqual(errors,[])
    await writeFile(`${out}/report.json`,JSON.stringify({checks,errors,scope:'isolated browser; simulated WeChat transport and isolated transactional storage'},null,2))
  }
}catch(e){
  await admin?.screenshot({path:`${out}/failure-admin.png`,fullPage:true}).catch(()=>{})
  await user?.screenshot({path:`${out}/failure-client.png`,fullPage:true}).catch(()=>{})
  await writeFile(`${out}/failure.txt`,String(e)+'\n'+log);throw e
}finally{
  await browser?.close();await adminVite.close();try{process.kill(-client.pid,'SIGTERM')}catch{}
  server.closeAllConnections();await new Promise(done=>server.close(done));await rm(config,{force:true})
}
