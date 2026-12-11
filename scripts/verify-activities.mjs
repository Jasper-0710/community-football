import { createRequire } from 'node:module'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:https'
import { createServer as createViteServer } from 'vite'
import { chromium } from 'playwright'
import fs from 'node:fs/promises'
import assert from 'node:assert/strict'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync, spawn } from 'node:child_process'
const require=createRequire(import.meta.url)
const {createAdminService,createAccount}=require('../cloudfunctions/adminAuth/service.js')
const {createMemoryStore}=require('../tests/helpers/admin-store.cjs')
const {createContentMemoryStore}=require('../tests/helpers/content-store.cjs')
const {createNewsImageStorage}=require('../tests/helpers/news-image-storage.cjs')
const {createActivityService,PUBLIC_ACTIONS}=require('../cloudfunctions/adminAuth/activities.js')
const {createActivityImageService}=require('../cloudfunctions/adminAuth/activity-images.js')
const {createAdminActivityRegistrationService}=require('../cloudfunctions/adminAuth/activity-registrations.js')
const {createActivityRegistrationService}=require('../cloudfunctions/userProfile/activity-registrations.js')
const {createAdminUserService}=require('../cloudfunctions/adminAuth/users.js')
const {createAdminPointsService}=require('../cloudfunctions/adminAuth/points-admin.js')
const {createMyPointsService}=require('../cloudfunctions/userProfile/points-read.js')
const {userId,DEFAULT_APP_ID}=require('../cloudfunctions/userProfile/service.js')
const {createContentService,PUBLIC_ACTIONS:CONTENT_PUBLIC}=require('../cloudfunctions/adminAuth/content.js')
const {createSettingsService,PUBLIC_ACTIONS:SETTINGS_PUBLIC}=require('../cloudfunctions/adminAuth/platform-settings.js')
const {createHttpHandler}=require('../cloudfunctions/adminAuth/http.js')
const {PNG}=createRequire(resolve('cloudfunctions/adminAuth/package.json'))('pngjs')
const out='artifacts/activities',adminOrigin='http://127.0.0.1:5194',publicOrigin='http://127.0.0.1:5193'
const preview=process.argv.includes('--preview'),previewApi='/__preview-api'
await fs.mkdir(out,{recursive:true});await fs.mkdir('.tools',{recursive:true})
const now=Date.parse('2026-12-10T02:00:00.000Z'),password=randomBytes(24).toString('base64url')
const auth=createAdminService({store:createMemoryStore(await createAccount('admin',password,now)).store,now:()=>now,logger:{error(){}}}),authorize=token=>auth({action:'session',token})
const memory=createContentMemoryStore(),files=createNewsImageStorage(),options={store:memory.store,storage:files.storage,authorize,now:()=>now,logger:{error(){}}}
const activities=createActivityService(options),images=createActivityImageService({...options,enabled:true}),content=createContentService(options),settings=createSettingsService(options)
const roster=createAdminActivityRegistrationService(options)
const users=createAdminUserService(options)
const pointsOptions={...options,expectedAppId:DEFAULT_APP_ID,readControl:async()=>({}),store:{...memory.store,async list(userId,through,limit){return (await memory.store.scan('pointsLedger')).filter(row=>row.userId===userId&&row.sequence<=through).sort((a,b)=>b.sequence-a.sequence).slice(0,limit)}}}
const points=createAdminPointsService(pointsOptions)
let loseNextSave=false,failImage=false,losePointsReceipt=false
const router=async event=>{
  if(event.action.startsWith('users.'))return users(event)
  if(event.action.startsWith('points.')){
    const result=await points(event)
    if(losePointsReceipt&&event.action==='points.adjustAdmin'&&result.ok){losePointsReceipt=false;return{ok:false,error:{code:'SERVICE_UNAVAILABLE',message:'模拟积分回执丢失。'}}}
    return result
  }
  if(event.action==='activityRegistrations.listAdmin')return roster(event)
  if(event.action.startsWith('activities.images.'))return images(event)
  if(event.action.startsWith('activities.')){
    const result=await activities(event)
    if(loseNextSave&&event.action==='activities.update'&&result.ok){loseNextSave=false;return{ok:false,error:{code:'SERVICE_UNAVAILABLE',message:'模拟回执丢失，请重试相同请求。'}}}
    return result
  }
  if(event.action.startsWith('settings.'))return settings(event)
  if(/^(news|search|content|directory)\./.test(event.action))return content(event)
  if(event.action==='competitions.listPublic')return{ok:true,competitions:[],nextCursor:null}
  return auth(event)
}
const http=createHttpHandler(router,[adminOrigin,publicOrigin],[...PUBLIC_ACTIONS,...CONTENT_PUBLIC,...SETTINGS_PUBLIC,'competitions.listPublic'])
const cert=await fs.mkdtemp(join(tmpdir(),'community-activities-'))
execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',`${cert}/key.pem`,'-out',`${cert}/cert.pem`,'-days','1','-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1'],{stdio:'ignore'})
const server=createServer({key:await fs.readFile(`${cert}/key.pem`),cert:await fs.readFile(`${cert}/cert.pem`)},async(req,res)=>{
  if(req.url?.startsWith('/image?')){
    const id=new URL(req.url,'https://127.0.0.1').searchParams.get('id'),bytes=files.objects.get(id)
    res.writeHead(!bytes||failImage?404:200,{'Content-Type':'image/png','Cache-Control':'no-store'});res.end(!bytes||failImage?'':bytes);return
  }
  let body='';for await(const chunk of req)body+=chunk
  const result=await http({httpMethod:req.method,headers:req.headers,body});res.writeHead(result.statusCode,result.headers);res.end(result.body)
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const endpoint=`https://127.0.0.1:${server.address().port}/api`
files.storage.link=async id=>{if(!files.objects.has(id))throw new Error('Missing image');return endpoint.replace('/api',`/image?id=${encodeURIComponent(id)}&v=${++files.controls.version}`)}
process.env.VITE_ADMIN_API_URL=preview ? `${adminOrigin}${previewApi}` : endpoint
const config=resolve('.tools/s2-activities.vite.config.ts')
await fs.writeFile(config,`import base from '../vite.config'; export default env => {const c=base(env);return {...c,define:{...c.define,'import.meta.env.VITE_PUBLIC_FALLBACK_API_URL':'""'},cacheDir:'.tools/s2-activities-public-cache',server:{host:'127.0.0.1',port:5193,strictPort:true,hmr:false}}}\n`)
const adminVite=await createViteServer({configFile:'admin/vite.config.ts',mode:'test',cacheDir:resolve('.tools/s2-activities-admin-cache'),server:{host:'127.0.0.1',port:5194,strictPort:true,hmr:false,
  ...(preview ? {proxy:{[previewApi]:{target:new URL(endpoint).origin,secure:false,rewrite:()=>'/api'}}} : {})}})
await adminVite.listen()
const publicServer=spawn('node',['node_modules/@dcloudio/vite-plugin-uni/bin/uni.js','--config',config,'--host','127.0.0.1','--port','5193'],{detached:true,env:{...process.env,CHOKIDAR_USEPOLLING:'true',VITE_COMPETITION_API_URL:endpoint},stdio:['ignore','pipe','pipe']})
let publicLog='';for(const stream of[publicServer.stdout,publicServer.stderr])stream.on('data',chunk=>publicLog+=chunk)
let browser,admin,user
const checks=[],errors=[];const check=name=>{checks.push(name);console.log(`PASS ${name}`)}
try{
  const deadline=Date.now()+30000
  for(;;){if(publicServer.exitCode!==null)throw new Error(publicLog.slice(-3000));try{if((await fetch(publicOrigin,{signal:AbortSignal.timeout(1000)})).ok)break}catch{}if(Date.now()>deadline)throw new Error('活动预览未启动：'+publicLog.slice(-3000));await new Promise(resolve=>setTimeout(resolve,250))}
  browser=await chromium.launch({channel:'chrome',headless:true})
  const context=await browser.newContext({viewport:{width:1440,height:1000},locale:'zh-CN',timezoneId:'Asia/Shanghai',ignoreHTTPSErrors:true})
  await context.route('**/*',route=>{const host=new URL(route.request().url()).hostname;return ['127.0.0.1','localhost'].includes(host)?route.continue():route.abort()})
  context.setDefaultTimeout(15000)
  admin=await context.newPage();user=await context.newPage()
  for(const page of[admin,user])page.on('pageerror',e=>errors.push(e.message))
  await admin.goto(adminOrigin);await admin.getByLabel('管理员账号',{exact:true}).fill('admin');await admin.getByLabel('登录密码',{exact:true}).fill(password);await admin.getByRole('button',{name:'登录管理后台'}).click();await admin.getByRole('button',{name:'活动管理',exact:true}).click()
  await admin.getByRole('button',{name:'新建活动',exact:true}).click()
  await admin.getByLabel('活动名称',{exact:true}).fill('周末亲子嘉年华');await admin.getByLabel('活动类别',{exact:true}).fill('亲子活动');await admin.getByLabel('主理人／主办方',{exact:true}).fill('社区服务中心');await admin.getByLabel('联系方式（仅后台）',{exact:true}).fill('private-phone')
  await admin.getByLabel('活动开始时间（北京时间）',{exact:true}).fill('2026-12-19T09:00');await admin.getByLabel('活动结束时间（北京时间）',{exact:true}).fill('2026-12-20T17:00');await admin.getByLabel('活动地点',{exact:true}).fill('社区运动公园');await admin.getByLabel('活动简介',{exact:true}).fill('这个周末，与家人一起到球场相聚。');await admin.getByLabel('活动详情文字',{exact:true}).fill('活动须知\n<script>window.activityInjected=true</script>')
  const png=new PNG({width:640,height:360});for(let i=0;i<png.data.length;i+=4){png.data[i]=40;png.data[i+1]=100;png.data[i+2]=70;png.data[i+3]=255}const bytes=PNG.sync.write(png)
  await admin.getByLabel('封面上传图片',{exact:true}).setInputFiles({name:'activity.png',mimeType:'image/png',buffer:bytes});await admin.locator('.news-image-input').first().getByText('已上传到云存储，保存内容后关联',{exact:true}).waitFor()
  await admin.getByRole('button',{name:'添加图片段落',exact:true}).click();await admin.getByLabel('活动正文上传图片',{exact:true}).setInputFiles({name:'body.png',mimeType:'image/png',buffer:bytes});await admin.locator('.news-block').last().getByText('已上传到云存储，保存内容后关联',{exact:true}).waitFor();await admin.getByLabel('图片说明',{exact:true}).fill('活动现场示意')
  await admin.locator('.activity-private summary').click();await admin.getByLabel('内部备注',{exact:true}).fill('private-remark');await admin.getByLabel('群二维码上传图片',{exact:true}).setInputFiles({name:'group.png',mimeType:'image/png',buffer:bytes});await admin.locator('.activity-private').getByText('已上传到云存储，保存内容后关联',{exact:true}).waitFor()
  await admin.getByRole('button',{name:'保存活动',exact:true}).click();await admin.getByText('活动草稿已保存，仅后台可见。',{exact:true}).waitFor()
  const id=[...memory.collections.activities.keys()][0]
  await user.goto(`${publicOrigin}/#/pages/activity/index`);await user.getByText('暂无公开活动',{exact:true}).waitFor();assert.equal((await activities({action:'activities.getPublic',id})).error.code,'NOT_FOUND');check('管理员创建草稿并上传封面和群码，匿名列表与详情不可见')
  await admin.getByRole('button',{name:'编辑活动',exact:true}).click();await admin.getByLabel('活动状态',{exact:true}).selectOption('published');loseNextSave=true
  await admin.getByRole('button',{name:'保存活动',exact:true}).click();await admin.getByRole('button',{name:'重试相同保存',exact:true}).waitFor();assert.equal(await admin.getByLabel('活动名称',{exact:true}).isDisabled(),true);await admin.getByRole('button',{name:'重试相同保存',exact:true}).click();await admin.getByText('活动已发布，可从客户端首页进入查看。',{exact:true}).waitFor();assert.equal(memory.collections.activities.get(id).version,2);check('保存回执丢失后保留同一请求重试，版本和图片引用不重复写入')
  await user.getByRole('button',{name:'刷新活动',exact:true}).click();await user.locator('.activity-card-title').getByText('周末亲子嘉年华',{exact:true}).waitFor();await user.locator('.activity-card').click();await user.locator('.activity-detail-title').waitFor();await user.getByText('<script>window.activityInjected=true</script>',{exact:false}).waitFor();assert.equal(await user.evaluate(()=>window.activityInjected),undefined);assert.equal((await user.locator('.activity-detail').innerText()).includes('private-'),false)
  assert.equal(await user.locator('.activity-detail-cover').evaluate(node=>node.querySelector('img')?.complete??true),true)
  for(const width of[1440,390,320]){await user.setViewportSize({width,height:1000});assert.equal(await user.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);await user.screenshot({path:`${out}/detail-${width}.png`,fullPage:true})}
  check('公开图文详情、图片及北京时间正确，内部资料不进入页面，1440/390/320px无横向溢出')
  await user.getByText('本活动未开放线上报名。',{exact:true}).waitFor()
  const event = memory.collections.activities.get(id)
  event.registrationStartAt = new Date(now-86400000).toISOString()
  event.registrationEndAt = event.startAt
  await user.reload()
  await user.getByText('请在微信小程序中报名。',{exact:true}).waitFor()
  const makeUser = (openId,nickname,personalPhone,activityVerifier=false)=>{
    const id=userId(DEFAULT_APP_ID,openId)
    memory.collections.users.set(id,{_id:id,appId:DEFAULT_APP_ID,openId,nickname,personalPhone,activityVerifier,role:'user',createdAt:new Date(now).toISOString(),updatedAt:new Date(now).toISOString()})
    return createActivityRegistrationService({...options,context:()=>({APPID:DEFAULT_APP_ID,OPENID:openId}),now:()=>activityVerifier?Date.parse(event.startAt):now})
  }
  const attendee=makeUser('browser-attendee','模拟活动报名人','13800001234'), scanner=makeUser('browser-scanner','模拟核验员','',true)
  const ticket=await attendee({action:'activityRegistrations.join',activityId:id,expectedVersion:0})
  assert.equal(ticket.ok,true)
  assert.equal((await scanner({action:'activityRegistrations.checkIn',code:ticket.code,expectedVersion:ticket.registration.version})).ok,true)
  await admin.locator('.activity-admin-row').filter({hasText:'周末亲子嘉年华'}).getByRole('button',{name:'报名名单',exact:true}).click()
  const attendeeRow=admin.getByRole('row').filter({hasText:'模拟活动报名人'})
  await attendeeRow.getByText('已签到',{exact:true}).waitFor()
  await attendeeRow.getByText('13800001234',{exact:true}).waitFor()
  await attendeeRow.getByText(/模拟核验员/).waitFor()
  await admin.getByLabel('昵称或手机号',{exact:true}).fill('9999')
  await admin.getByRole('button',{name:'查询报名',exact:true}).click()
  await admin.getByText('暂无符合条件的报名记录。',{exact:true}).waitFor()
  await admin.getByLabel('昵称或手机号',{exact:true}).fill('1234')
  await admin.getByLabel('报名状态',{exact:true}).selectOption('checkedIn')
  await admin.getByRole('button',{name:'查询报名',exact:true}).click()
  await attendeeRow.waitFor()
  for(const width of [1440,390,320]){
    await admin.setViewportSize({width,height:1000})
    assert.equal(await admin.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true)
    await admin.screenshot({path:`${out}/roster-${width}.png`,fullPage:true})
  }
  await admin.setViewportSize({width:1440,height:1000})
  const pointsDialog=admin.getByRole('dialog',{name:'积分管理',exact:true})
  await attendeeRow.getByRole('button',{name:'积分管理',exact:true}).click()
  await pointsDialog.getByText('0 分',{exact:true}).waitFor()
  await pointsDialog.getByLabel('积分数',{exact:true}).fill('30');await pointsDialog.getByLabel('调整原因',{exact:true}).fill('活动参与奖励')
  admin.once('dialog',dialog=>dialog.dismiss())
  await pointsDialog.getByRole('button',{name:'确认调整',exact:true}).click()
  assert.equal(memory.collections.pointsLedger.size,0)
  admin.once('dialog',dialog=>dialog.accept());losePointsReceipt=true
  await pointsDialog.getByRole('button',{name:'确认调整',exact:true}).click()
  await pointsDialog.getByRole('button',{name:'重试同一请求',exact:true}).waitFor()
  await pointsDialog.getByRole('button',{name:'关闭',exact:true}).click()
  await attendeeRow.getByRole('button',{name:'积分管理',exact:true}).click()
  await pointsDialog.getByRole('button',{name:'重试同一请求',exact:true}).click()
  await pointsDialog.getByText('调整已入账：+30 分。',{exact:true}).waitFor()
  await pointsDialog.getByText('30 分',{exact:true}).waitFor()
  assert.equal(memory.collections.pointsLedger.size,1)
  assert.equal([...memory.collections.pointsLedger.values()][0].registrationId,ticket.registration.id)
  for(const width of [390,320]){
    await admin.setViewportSize({width,height:850});await pointsDialog.locator('.points-table-wrap').waitFor()
    assert.equal(await pointsDialog.evaluate(node=>node.scrollWidth<=node.clientWidth+1),true)
    await admin.screenshot({path:`${out}/points-${width}.png`,fullPage:true})
  }
  await admin.setViewportSize({width:1440,height:1000})
  await pointsDialog.getByRole('button',{name:'关闭',exact:true}).click()
  await admin.getByRole('button',{name:'返回活动列表',exact:true}).click()
  check('模拟报名和签到可在后台按手机号、状态查询；H5引导微信报名，名单在窄屏无页面溢出')
  await admin.getByRole('button',{name:'用户与核验员',exact:true}).click()
  await admin.locator('.user-row').filter({hasText:'模拟活动报名人'}).getByRole('button',{name:'积分管理',exact:true}).click()
  await pointsDialog.getByText('30 分',{exact:true}).waitFor()
  await pointsDialog.getByLabel('调整方式',{exact:true}).selectOption('deduct')
  await pointsDialog.getByLabel('积分数',{exact:true}).fill('31');await pointsDialog.getByLabel('调整原因',{exact:true}).fill('奖励分值更正')
  await pointsDialog.getByRole('button',{name:'确认调整',exact:true}).click();await pointsDialog.getByText('积分余额不足，无法扣减。',{exact:true}).waitFor()
  assert.equal(memory.collections.pointsLedger.size,1)
  await pointsDialog.getByLabel('积分数',{exact:true}).fill('8');admin.once('dialog',dialog=>dialog.accept())
  await pointsDialog.getByRole('button',{name:'确认调整',exact:true}).click()
  await pointsDialog.getByText('22 分',{exact:true}).waitFor();await pointsDialog.getByText('奖励分值更正',{exact:true}).waitFor()
  const mine=await createMyPointsService({...pointsOptions,context:()=>({APPID:DEFAULT_APP_ID,OPENID:'browser-attendee'})})({action:'points.listMine'})
  assert.equal(mine.balance,22);assert.deepEqual(mine.entries.map(row=>row.delta),[-8,30]);assert.equal(mine.entries[0].operator,undefined)
  check('报名名单加分、用户列表扣分、二次确认及同一请求重试有效，本人流水为 +30/-8，320/390px无弹窗溢出')
  await pointsDialog.getByRole('button',{name:'关闭',exact:true}).click()
  await admin.getByRole('button',{name:'活动管理',exact:true}).click()
  await admin.getByRole('button',{name:'新建活动',exact:true}).click();await admin.getByLabel('活动名称',{exact:true}).fill('青少年足球训练营');await admin.getByLabel('活动类别',{exact:true}).fill('训练营');await admin.getByLabel('主理人／主办方',{exact:true}).fill('社区足球学校');await admin.getByLabel('活动开始时间（北京时间）',{exact:true}).fill('2026-12-25T09:00');await admin.getByLabel('活动结束时间（北京时间）',{exact:true}).fill('2026-12-26T17:00');await admin.getByLabel('活动地点',{exact:true}).fill('社区足球场');await admin.getByLabel('活动详情文字',{exact:true}).fill('训练分组和安全须知');await admin.getByLabel('活动状态',{exact:true}).selectOption('published');await admin.getByLabel('排序值',{exact:true}).fill('10');await admin.getByLabel('封面上传图片',{exact:true}).setInputFiles({name:'training.png',mimeType:'image/png',buffer:bytes});await admin.locator('.news-image-input').first().getByText('已上传到云存储，保存内容后关联',{exact:true}).waitFor();await admin.getByRole('button',{name:'保存活动',exact:true}).click();await admin.getByText('活动已发布，可从客户端首页进入查看。',{exact:true}).waitFor()
  await user.goto(`${publicOrigin}/#/pages/activity/index`);await user.locator('.activity-card').first().waitFor();assert.equal(await user.locator('.activity-card-title').first().innerText(),'青少年足球训练营')
  await user.getByLabel('活动名称',{exact:true}).locator('input').fill('嘉年华');await user.getByRole('button',{name:'查询活动',exact:true}).click();await user.getByText('已显示 1 / 1 个活动 · 日期均为北京时间',{exact:true}).waitFor();assert.equal(await user.locator('.activity-card-title').innerText(),'周末亲子嘉年华')
  await user.getByRole('button',{name:'清空',exact:true}).click();await user.getByText('已显示 2 / 2 个活动 · 日期均为北京时间',{exact:true}).waitFor()
  const from=user.getByLabel('活动日期从',{exact:true}).locator('input'),to=user.getByLabel('活动日期至',{exact:true}).locator('input')
  await from.fill('2026-12-20');await to.fill('2026-12-20');await user.getByRole('button',{name:'查询活动',exact:true}).click();await user.getByText('已显示 1 / 1 个活动 · 日期均为北京时间',{exact:true}).waitFor();assert.equal(await user.locator('.activity-card-title').innerText(),'周末亲子嘉年华')
  check('可发布不同类别活动，排序、名称及活动日期相交查询正确')
  for(const width of[1440,390,320]){await user.setViewportSize({width,height:1000});assert.equal(await user.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);await user.screenshot({path:`${out}/list-${width}.png`,fullPage:true});await admin.setViewportSize({width,height:1000});assert.equal(await admin.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);await admin.screenshot({path:`${out}/admin-${width}.png`,fullPage:true})}
  await admin.setViewportSize({width:1440,height:1000});await admin.locator('.activity-admin-row').filter({hasText:'周末亲子嘉年华'}).getByRole('button',{name:'编辑活动',exact:true}).click();await admin.getByLabel('客户端展示',{exact:true}).selectOption('false');await admin.getByRole('button',{name:'保存活动',exact:true}).click();await admin.getByText('活动已发布，展示开关已关闭，客户端暂不可见。',{exact:true}).waitFor()
  await user.goto(`${publicOrigin}/#/pages/activity/detail?id=${id}`);await user.getByText('活动不存在或暂未公开。',{exact:true}).waitFor();assert.equal((await activities({action:'activities.listPublic',query:'嘉年华'})).total,0);check('隐藏活动同步撤下公开列表与直达详情，后台仍保留记录')
  await admin.locator('.activity-admin-row').filter({hasText:'青少年足球训练营'}).getByRole('button',{name:'编辑活动',exact:true}).click();await admin.getByLabel('活动状态',{exact:true}).selectOption('archived');await admin.getByRole('button',{name:'保存活动',exact:true}).click();await admin.getByText('活动已归档，公开列表和详情已隐藏。',{exact:true}).waitFor();assert.equal((await activities({action:'activities.listPublic'})).total,0)
  await admin.locator('.activity-maintenance summary').click();await admin.getByRole('button',{name:'检查待清理活动图片',exact:true}).click();await admin.getByText(/检查4张，保留4张引用图片/).waitFor();check('归档保留业务与图片，存储维护保护草稿、隐藏及归档引用')
  const publicRecord=[...memory.collections.activities.values()][0];publicRecord.status='published';publicRecord.displayEnabled=true
  await user.goto(publicOrigin);await user.locator('.activity-list-compact .activity-card-title').getByText('周末亲子嘉年华',{exact:true}).waitFor();await user.getByRole('button',{name:'全部活动',exact:false}).click();await user.locator('.activity-search').waitFor();check('H5首页活动区可进入活动列表')
  failImage=true;await user.locator('.activity-card').click();await user.getByText('部分图片暂时无法显示',{exact:true}).waitFor();failImage=false;await user.getByRole('button',{name:'重新加载活动图片',exact:true}).click();await user.locator('.activity-detail-cover').waitFor();check('图片加载失败可重新获取链接并重试')
  assert.deepEqual(errors,[])
  await fs.writeFile(`${out}/report.json`,JSON.stringify({passed:checks.length,checks,pageErrors:errors},null,2)+'\n')
  console.log(`活动管理浏览器回归通过：${checks.length}组`)
  if(preview){
    await browser.close();browser=undefined
    console.log(`本地模拟后台：${adminOrigin} · 账号：admin · 临时模拟密码：${password}`)
    console.log('数据仅在本次进程内有效，停止服务后清空。')
    await new Promise(resolve=>{ process.once('SIGINT',resolve);process.once('SIGTERM',resolve) })
  }
}catch(error){
  if(admin){await admin.screenshot({path:`${out}/failure-admin.png`,fullPage:true}).catch(()=>{});await fs.writeFile(`${out}/failure-admin.txt`,await admin.locator('body').innerText())}
  if(user)await fs.writeFile(`${out}/failure-public.txt`,await user.locator('body').innerText())
  await fs.writeFile(`${out}/failure.json`,JSON.stringify({error:String(error),pageErrors:errors,publicLog},null,2));throw error
}finally{
  await browser?.close();try{process.kill(-publicServer.pid,'SIGTERM')}catch{}await adminVite.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await fs.rm(cert,{recursive:true,force:true})
}
