import {createRequire} from 'node:module'
import {randomBytes} from 'node:crypto'
import {createServer} from 'node:https'
import {execFileSync,spawn} from 'node:child_process'
import {mkdtemp,readFile,mkdir,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'
import {createServer as createViteServer} from 'vite'
import {chromium} from 'playwright'
const require=createRequire(import.meta.url)
const previewOnly=process.argv.includes('--preview')
const {createAdminService,createAccount}=require('../cloudfunctions/adminAuth/service.js')
const {createHttpHandler}=require('../cloudfunctions/adminAuth/http.js')
const {createUserProfileHandler}=require('../cloudfunctions/userProfile/service.js')
const {createTeamService,APP_ID,userId}=require('../cloudfunctions/teamManagement/service.js')
const {createRegistrationService}=require('../cloudfunctions/teamManagement/registrations.js')
const {createRegistrationFileService}=require('../cloudfunctions/teamManagement/registration-files.js')
const {createRegistrationCleanupService}=require('../cloudfunctions/adminAuth/registration-cleanup.js')
const {createAdminRegistrationService}=require('../cloudfunctions/adminAuth/registrations.js')
const {createCompetitionService,PUBLIC_ACTIONS}=require('../cloudfunctions/adminAuth/competitions.js')
const {createAdminTeamService}=require('../cloudfunctions/adminAuth/teams.js')
const {createAdminTeamStore}=require('../cloudfunctions/adminAuth/team-store.js')
const {createMemoryStore}=require('../tests/helpers/admin-store.cjs')
const {createRegistrationMemory}=require('../tests/helpers/registration-store.cjs')
const out='artifacts/registrations/browser';await mkdir(out,{recursive:true})
// The generated Vite transport lives under the ignored tooling directory. A
// fresh checkout does not contain that directory, so create it before writing
// the temporary config instead of relying on a prior local run.
await mkdir('.tools',{recursive:true})
const certDir=await mkdtemp(join(tmpdir(),'football-d05-'))
execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',join(certDir,'key.pem'),'-out',join(certDir,'cert.pem'),'-days','1','-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1'],{stdio:'ignore'})
const password=randomBytes(24).toString('base64url'),authMemory=createMemoryStore(await createAccount('admin',password,Date.now()))
const auth=createAdminService({store:authMemory.store,logger:{error(){}}}),memory=createRegistrationMemory(),identity={APPID:APP_ID,OPENID:'isolated-d05-browser-owner'}
const profile=createUserProfileHandler({cloud:{getWXContext:()=>identity,database:memory.database},logger:{error(){}}})
await profile({action:'getOrCreate'});await profile({action:'update',profile:{nickname:'测试领队'}})
const teams=createTeamService({store:memory.store,context:()=>identity,logger:{error(){}}})
const team=await teams({action:'create',requestId:'a'.repeat(32),form:{name:'上海社区联调足球队',district:'黄浦区',description:'测试球队',contactPhone:'021-55556666'}});assert.equal(team.ok,true)
for(let index=0;index<5;index++){const id='p_'+(index+1).toString(16).repeat(32),saved=await teams({action:'savePlayer',id,expectedVersion:memory.read('teams',team.team.id).version,form:{name:`参赛测试球员${index+1}`,number:index+1,position:'midfielder',gender:'male',birthDate:'2000-01-01'}});assert.equal(saved.ok,true)}
const clock={value:Date.now()},now=()=>clock.value,storageFiles=new Map()
const storage={path:id=>id,async prepare(path){return path},async upload(path,b){storageFiles.set(path,Buffer.from(b));return path},async download(path){return Buffer.from(storageFiles.get(path))},async remove(ids){ids.forEach(id=>storageFiles.delete(id));return ids},async link(){return 'https://example.test/material.pdf'}}
const registrations=createRegistrationService({store:memory.registrationStore,context:()=>identity,storage,uploadsEnabled:true,now,logger:{error(){}}})
const files=createRegistrationFileService({store:memory.store,context:()=>identity,storage,enabled:true,now,logger:{error(){}}})
const adminRegistrations=createAdminRegistrationService({store:memory.registrationStore,authorize:token=>auth({action:'session',token}),storage,uploadsEnabled:true,now,logger:{error(){}}})
const competitions=createCompetitionService({store:memory.competitionStore,authorize:token=>auth({action:'session',token}),now,logger:{error(){}}})
const adminTeams=createAdminTeamService({store:createAdminTeamStore(memory.queryDb),authorize:token=>auth({action:'session',token}),storage,logger:{error(){}}})
const cid='c_'+'c'.repeat(32),time=new Date(now()).toISOString()
memory.seed('competitions',cid,{name:'上海赛区社区足球邀请赛',description:'以球会友，共赴绿茵。',format:'group_knockout',formatDescription:'小组循环赛后进入淘汰赛',startDate:'2026-11-20',endDate:'2026-11-25',venue:'上海社区足球场',registrationRequirements:'提交完整球员名单和参赛承诺书，核对球员参赛资格。',registrationStartAt:new Date(now()-86400000).toISOString(),registrationEndAt:new Date(now()+86400000).toISOString(),displayEnabled:true,registrationEnabled:true,registrationConfig:{projects:['男子组'],teamLimit:16,minPlayers:5,maxPlayers:18},version:1,registrationRulesVersion:1,createdAt:now(),updatedAt:now()})
const second='c_'+'d'.repeat(32),eventName='跨赛事验收冬季杯'
function seedOverview() {
 const submission='2026-12-10T16:00:00.000Z',states=['pending','approved','rejected','cancelled']
 const base=memory.read('competitions',cid)
 memory.seed('competitions',second,{...base,name:eventName,displayEnabled:false,startDate:'2026-12-10',endDate:'2026-12-13',registrationStats:{pending:6,approved:0,occupied:6}})
 memory.seed('competitions',cid,{...base,registrationStats:{pending:0,approved:6,occupied:6}})
 for(let i=0;i<23;i++){
  const eventId=i%2?cid:second,teamId='t_'+i.toString(16).padStart(64,'0'),status=states[i%4]
  const review=status==='approved'?{decision:status,playerCount:5,reason:'',reviewedAt:submission,rules:{minPlayers:5,maxPlayers:18,rulesVersion:1}}
   :status==='rejected'?{decision:status,playerCount:null,reason:'请补充模拟报名材料。',reviewedAt:submission}:null
  memory.seed('registrations','r_'+i.toString(16).padStart(64,'0'),{
   competitionId:eventId,teamId,status,review,version:1,createdAt:submission,submittedAt:submission,updatedAt:submission,
   competitionSnapshot:{name:memory.read('competitions',eventId).name,requirements:'模拟参赛说明',minPlayers:5,maxPlayers:18},
   form:{teamName:'星河验收队 '+i,district:'黄浦区',project:'男子组',leaderName:'模拟领队',contactPhone:'021-55556666'},
   attachments:[{id:'f_'+'a'.repeat(32),name:'模拟报名材料.pdf',size:100,extension:'pdf'}],
  })
 }
 memory.seed('teams','t_'+'f'.repeat(64),{...memory.read('teams',team.team.id),name:'星河验收队',district:'浦东新区'})
}
const adminBase='http://127.0.0.1:5196',userBase='http://127.0.0.1:5198'
const cleanup=createRegistrationCleanupService({store:memory.registrationStore,storage,authorize:token=>auth({action:'session',token}),now,logger:{error(){}}})
const http=createHttpHandler(event=>{
 if(event.action==='registrations.review'){
  reviewCalls++
  if(failReview){failReview=false;return {ok:false,error:{code:'SERVICE_UNAVAILABLE',message:'模拟审核服务暂不可用，请重新读取报名核对结果。'}}}
 }
 return event.action==='registrations.cleanup'?cleanup(event):event.action?.startsWith('registrations.')?adminRegistrations(event):event.action?.startsWith('competitions.')?competitions(event):event.action?.startsWith('teams.')?adminTeams(event):auth(event)
},[adminBase,userBase],PUBLIC_ACTIONS)
let failChunk=true,failSubmit=true,submitCalls=0,reviewCalls=0,failReview=false,loseReviewReceipt=false,failHistory=false,historyLinkCalls=[]
const server=createServer({key:await readFile(join(certDir,'key.pem')),cert:await readFile(join(certDir,'cert.pem'))},async(req,res)=>{
 let body='';for await(const chunk of req)body+=chunk
 if(req.url.startsWith('/wx/')){
  if(req.headers.origin!==userBase){res.writeHead(403);res.end();return}
  res.setHeader('Access-Control-Allow-Origin',userBase);res.setHeader('Access-Control-Allow-Headers','Content-Type')
  if(req.method==='OPTIONS'){res.writeHead(204);res.end();return}res.setHeader('Content-Type','application/json')
  const event=JSON.parse(body)
  if(event.action==='registrations.fileLink')historyLinkCalls.push(event.fileId)
  if(event.action==='registrations.historyFiles'&&failHistory){failHistory=false;res.end(JSON.stringify({ok:false,error:{code:'SERVICE_UNAVAILABLE',message:'模拟历史材料读取中断，请重试。'}}));return}
  if(failChunk&&event.action==='files.chunk'){failChunk=false;res.end(JSON.stringify({ok:false,error:{code:'SERVICE_UNAVAILABLE',message:'模拟传输中断，请重试上传。'}}));return}
  if(event.action==='registrations.submit'){submitCalls++;if(failSubmit){failSubmit=false;res.end(JSON.stringify({ok:false,error:{code:'SERVICE_UNAVAILABLE',message:'模拟报名服务暂不可用，请重新读取报名核对结果。'}}));return}}
  const fn=req.url==='/wx/userProfile'?profile:event.action?.startsWith('registrations.')?registrations:event.action?.startsWith('files.')?files:teams
  res.end(JSON.stringify(await fn(event)))
 }else{if(JSON.parse(body||'{}').action==='registrations.fileLink')historyLinkCalls.push(JSON.parse(body).fileId);const r=await http({httpMethod:req.method,headers:req.headers,body});res.writeHead(r.statusCode,r.headers);if(loseReviewReceipt&&JSON.parse(body||'{}').action==='registrations.review'&&r.statusCode===200){loseReviewReceipt=false;res.end('{')}else res.end(r.body)}
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const endpoint=`https://127.0.0.1:${server.address().port}`
process.env.VITE_ADMIN_API_URL=(previewOnly?adminBase:endpoint)+'/api';process.env.VITE_COMPETITION_API_URL=endpoint+'/api'
const pdf=Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF'),testConfig=resolve('.tools/d05-browser.vite.config.ts')
const transport=`export class WechatCloudError extends Error {}\nexport function initializeWechatCloud() {}\nlet recoveryGuard=()=>{}\nexport function setWechatRecoveryGuard(check){recoveryGuard=check}\nexport async function callWechatCloudFunction(name,data){recoveryGuard(name,data);const r=await fetch(${JSON.stringify(endpoint+'/wx/')}+name,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});return r.json()}`
const chooser=`export async function chooseRegistrationFiles(count:number):Promise<UploadDraft[]>{return [{requestId:teamRequestId(),path:'isolated-material.pdf',name:'球队参赛名单.pdf',size:${pdf.length},progress:0,error:''}]}\n`
await writeFile(testConfig,`import {defineConfig} from 'vite';import uni from '@dcloudio/vite-plugin-uni';export default defineConfig({cacheDir:'.tools/d05-vite-cache',plugins:[{name:'isolated-d05-transport',enforce:'pre',transform(code,id){if(id.endsWith('/src/services/wechat-cloud.ts'))return ${JSON.stringify(transport)};if(id.endsWith('/src/services/user-profile.ts'))return code.replace(/export function supportsWechatProfile\\(\\): boolean \\{[\\s\\S]*?\\n\\}/,'export function supportsWechatProfile(): boolean { return true }');if(id.endsWith('/src/services/registrations.ts'))return code.replace(/export async function chooseRegistrationFiles[\\s\\S]*?(?=export async function uploadRegistrationFile)/,${JSON.stringify(chooser)}).replace("let data=''",${JSON.stringify('let data='+JSON.stringify(pdf.toString('base64')))});}},uni()],server:{host:'127.0.0.1',port:5198,strictPort:true,hmr:false}})`)
const vite=await createViteServer({configFile:'admin/vite.config.ts',mode:'test',cacheDir:resolve('.tools/d05-admin-vite-cache'),server:{host:'127.0.0.1',port:5196,strictPort:true,watch:{usePolling:true},hmr:false,...(previewOnly?{proxy:{'/api':{target:endpoint,secure:false}}}:{})}});await vite.listen()
if(previewOnly){
 seedOverview()
 console.log(`S2-08 模拟预览：${adminBase}\n本地账号：admin\n临时密码：${password}`)
 const stop=()=>{server.closeAllConnections();server.close();void vite.close().then(async()=>{await rm(testConfig,{force:true});await rm(certDir,{recursive:true,force:true})})}
 process.once('SIGINT',stop);process.once('SIGTERM',stop)
}else{
const userServer=spawn('node',['node_modules/@dcloudio/vite-plugin-uni/bin/uni.js','--config',testConfig,'--host','127.0.0.1','--port','5198'],{detached:true,env:{...process.env,CHOKIDAR_USEPOLLING:'true'},stdio:['ignore','pipe','pipe']})
let previewLog='';userServer.stdout.on('data',d=>{previewLog+=d});userServer.stderr.on('data',d=>{previewLog+=d})
const browser=await chromium.launch({channel:'chrome',headless:true}),context=await browser.newContext({viewport:{width:1440,height:1000},locale:'zh-CN',timezoneId:'Asia/Shanghai',ignoreHTTPSErrors:true});context.setDefaultTimeout(12000)
const admin=await context.newPage(),user=await context.newPage(),errors=[],checks=[]
for(const page of [admin,user])page.on('pageerror',e=>errors.push(e.message))
admin.on('dialog',d=>void d.accept())
const check=name=>{checks.push(name);console.log('PASS '+name)}
const click=text=>user.getByText(text,{exact:true}).click()
const fill=(id,value)=>user.locator(`#${id} input,input#${id}`).fill(value)
const leaderInput=()=>user.locator('#registration-leader input, input#registration-leader')
const noOverflow=async page=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true)
const snapshot=async(page,name)=>{await page.bringToFront();await page.screenshot({path:`${out}/${name}.png`,fullPage:true,animations:'disabled',timeout:10000})}
const saved=()=>[...memory.records].filter(([k])=>k.startsWith('registrations/')).map(([,r])=>r)[0]
try{
 const deadline=Date.now()+30000;while(true){if(userServer.exitCode!==null)throw Error(previewLog.slice(-3000));try{if((await fetch(userBase,{signal:AbortSignal.timeout(1000)})).ok)break}catch{}if(Date.now()>deadline)throw Error(previewLog.slice(-3000));await new Promise(r=>setTimeout(r,250))}
 await user.setViewportSize({width:320,height:844})
 await user.goto(userBase+'/#/pages/team/manage',{waitUntil:'networkidle'});await click('微信登录');await click('编辑球队资料');await fill('team-leader-name','周一队');await noOverflow(user);await click('保存球队资料');await user.locator('.owned-team-card').getByText('周一队',{exact:true}).waitFor()
 await user.locator('.managed-player-row').filter({hasText:'参赛测试球员1'}).getByText('编辑',{exact:true}).click()
 await fill('player-id-number','110101200001010010');await click('选择照片');await user.getByText('请在微信小程序中选择球员照片。',{exact:true}).waitFor()
 await noOverflow(user);await snapshot(user,'private-player-editor-320');await click('保存球员');await user.locator('.team-player-editor').waitFor({state:'detached'})
 assert.equal(memory.read('players','p_'+'1'.repeat(32)).idNumber,'110101200001010010')
 assert.equal('idNumber' in memory.read('teams',team.team.id).roster[0],false)
 check('S2-06 owner edits private player data at 320px; H5 explains native photo selection and public roster fields stay isolated')
 await user.goto(userBase+'/#/pages/competition/detail?id='+cid,{waitUntil:'networkidle'});await click('为我的球队报名');await user.locator('.registration-form').waitFor();await click('全选');assert.equal(await user.locator('.registration-player-option.selected').count(),5)
 assert.equal(await leaderInput().inputValue(),'周一队')
 assert.equal(await user.getByRole('button',{name:'选择报名项目',exact:true}).innerText(),'男子组')
 const feedback=user.locator('.registration-submit-feedback')
 const visibleFeedback=async text=>{await feedback.filter({hasText:text}).waitFor();await user.waitForFunction(()=>{const box=document.querySelector('.registration-submit-feedback')?.getBoundingClientRect();return box&&box.top>=0&&box.bottom<=innerHeight});const box=await feedback.boundingBox();assert.ok(box&&box.y>=0&&box.y+box.height<=844,'submission feedback must be visible next to the button at 320px')}
 await fill('registration-leader','');await click('提交报名，等待审核');await visibleFeedback('请填写领队姓名。');assert.equal(saved(),undefined);assert.equal(submitCalls,0)
 await fill('registration-leader','张领队');await fill('registration-phone','abc');await click('提交报名，等待审核');await visibleFeedback('请填写有效的联系方式');assert.equal(submitCalls,0)
 await fill('registration-phone','021-55556666');await click('提交报名，等待审核');await visibleFeedback('请上传至少一份报名材料');assert.equal(submitCalls,0)
 await click('＋ 选择报名材料（0/5）');await user.getByText('模拟传输中断，请重试上传。',{exact:true}).waitFor();await click('提交报名，等待审核');await visibleFeedback('有材料上传失败');assert.equal(submitCalls,0)
 await click('重试上传');await user.getByText(/上传完成/).waitFor();assert.equal(storageFiles.size,2)
 assert.equal(await feedback.filter({hasText:'有材料上传失败'}).count(),0,'a successful upload retry must clear the obsolete submission error')
 assert.equal(await user.locator('.uni-toast').isVisible(),false,'the obsolete upload-failed toast must also be dismissed')
 check('single project defaults correctly; missing leader, invalid phone, missing material and failed upload show visible feedback at 320px without submitting; successful retry dismisses the obsolete alert and toast')
 for(const width of [390,320]){await user.setViewportSize({width,height:844});await noOverflow(user);await snapshot(user,`form-${width}`);const small=await user.locator('.registration-page').evaluate(el=>[...el.querySelectorAll('*')].filter(e=>e.textContent.trim()&&e.children.length===0&&getComputedStyle(e).display!=='none'&&parseFloat(getComputedStyle(e).fontSize)<14).map(e=>e.textContent));assert.deepEqual(small,[])}
 check('320px and 390px form sections, files and buttons have no horizontal overflow and text is at least 14px')
 await click('提交报名，等待审核');await user.locator('.uni-modal__btn').filter({hasText:'取消'}).click();assert.equal(saved(),undefined);assert.equal(submitCalls,0)
 await click('提交报名，等待审核');await user.locator('.uni-modal__btn').filter({hasText:'确认提交'}).click();await visibleFeedback('模拟报名服务暂不可用');assert.equal(saved(),undefined);assert.equal(submitCalls,1)
 assert.equal(await user.locator('.registration-submit .primary-button').getAttribute('disabled'),'true');await click('提交报名，等待审核');assert.equal(submitCalls,1);await snapshot(user,'submit-failure-320')
 await click('重新读取报名');await user.locator('.registration-form').waitFor();await click('全选');await fill('registration-leader','张领队');await click('＋ 选择报名材料（0/5）');await user.getByText(/上传完成/).waitFor()
 await click('提交报名，等待审核');await user.locator('.uni-modal__btn').filter({hasText:'确认提交'}).click();await user.locator('.registration-summary').waitFor();assert.equal(saved().status,'pending');assert.equal(submitCalls,2);await snapshot(user,'pending-320')
 assert.equal(saved().form.leaderName,'张领队');assert.equal(memory.read('teams',team.team.id).leaderName,'周一队')
 check('cancel confirmation writes nothing; submission failure stays visible and blocks duplicate submissions until explicit reload; retry reaches pending review')
 await admin.goto(adminBase,{waitUntil:'networkidle'});await admin.getByLabel('管理员账号',{exact:true}).fill('admin');await admin.getByLabel('登录密码',{exact:true}).fill(password);await admin.getByRole('button',{name:'登录管理后台'}).click();await admin.locator('.workspace').waitFor()
 await admin.getByRole('button',{name:'赛事管理',exact:true}).click();await admin.getByRole('button',{name:'编辑赛事'}).click();await admin.getByLabel('报名项目 *（每行一个）').fill('男子组\n女子组\n青年组');await admin.getByLabel('球队上限',{exact:true}).fill('20');await admin.getByLabel('每队人数下限 *',{exact:true}).fill('2');await admin.getByLabel('每队人数上限 *',{exact:true}).fill('18');await admin.getByRole('button',{name:'保存赛事'}).click();await admin.locator('.competition-form').waitFor({state:'detached'});assert.deepEqual(memory.read('competitions',cid).registrationConfig,{projects:['男子组','女子组','青年组'],teamLimit:20,minPlayers:2,maxPlayers:18})
 await admin.getByRole('button',{name:'报名审核',exact:true}).click()
 await admin.getByLabel('选择赛事',{exact:true}).selectOption(cid)
 await admin.locator('.registration-inbox-item').click()
 await admin.setViewportSize({width:320,height:844})
 const visibleReviewFeedback=async(decision,text)=>{
  const feedback=admin.locator(`#review-feedback-${decision}`)
  await feedback.filter({hasText:text}).waitFor()
  await admin.waitForFunction(id=>{const box=document.getElementById(id)?.getBoundingClientRect();return box&&box.top>=0&&box.bottom<=innerHeight},`review-feedback-${decision}`)
  assert.equal(await feedback.getAttribute('role'),'alert')
 }
 await admin.getByRole('button',{name:'审核通过',exact:true}).click();await visibleReviewFeedback('approved','请填写核对后的参赛人数');assert.equal(reviewCalls,0);assert.equal(saved().status,'pending')
 assert.match(await admin.locator('#verified-count-help').innerText(),/2–18/);assert.match(await admin.locator('.review-requirements').innerText(),/5–18/)
 for(const invalid of ['0','19','2.5']){
  await admin.getByLabel('核对后的参赛人数 *').fill(invalid)
  await admin.getByRole('button',{name:'审核通过',exact:true}).click();await visibleReviewFeedback('approved','2–18人的整数');assert.equal(reviewCalls,0)
 }
 await admin.getByLabel('核对后的参赛人数 *').fill('5');await admin.getByRole('button',{name:'审核通过',exact:true}).click();await visibleReviewFeedback('approved','请先核对报名材料，再勾选');assert.equal(reviewCalls,0);await noOverflow(admin);await snapshot(admin,'review-missing-confirmation-320')
 await admin.getByRole('button',{name:'驳回报名',exact:true}).click();await visibleReviewFeedback('rejected','请填写具体驳回原因');assert.equal(reviewCalls,0)
 check('approval uses the current event player range and requires material confirmation; each missing or invalid field shows nearby visible feedback at 320px without writing a review')
 await admin.getByLabel('核对后的参赛人数 *').fill('2');await admin.getByLabel('已核对报名材料与参赛要求').check()
 await admin.getByRole('button',{name:'审核通过',exact:true}).click();await visibleReviewFeedback('approved','核对人数须与本次报名名单的5人一致');assert.equal(saved().status,'pending')
 await admin.getByLabel('核对后的参赛人数 *').fill('5')
 await admin.getByRole('button',{name:'审核通过',exact:true}).click();await admin.getByRole('status').filter({hasText:'审核通过'}).waitFor()
 assert.equal(saved().status,'approved');assert.equal(saved().competitionSnapshot.minPlayers,5);assert.equal(saved().review.playerCount,5);assert.equal(saved().review.rules.minPlayers,2)
 await snapshot(admin,'current-rules-approved-320')
 await click('重新读取');await user.locator('.registration-summary .application-status.approved').waitFor()
 check('registration uses the current 2–18 review rules while preserving its original 5–18 rules; approval also requires a headcount matching the five-player snapshot')
 assert.equal(await user.locator('.registration-player-snapshot').count(),1)
 assert.equal(await user.locator('.registration-player-snapshot .registration-file').count(),5)
 await admin.evaluate(()=>{window.__certificatePrinted=0;window.print=()=>{window.__certificatePrinted++}})
 await admin.getByRole('button',{name:'打印／另存参赛证 PDF',exact:true}).click()
 await admin.waitForFunction(()=>window.__certificatePrinted===1)
 await admin.emulateMedia({media:'print'})
 assert.equal(await admin.locator('.certificate-print-card').count(),5)
 await admin.setViewportSize({width:1440,height:1000});await snapshot(admin,'certificates-print')
 const certificatePdf=await admin.pdf({path:`${out}/certificates.pdf`,printBackground:true,preferCSSPageSize:true})
 assert.equal((certificatePdf.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length,5,'print output should contain five certificates and no blank pages')
 await admin.emulateMedia({media:'screen'});await admin.setViewportSize({width:320,height:844})
 await user.locator('.registration-player-snapshot').getByText('参赛证',{exact:true}).first().click()
 await user.locator('.registration-card-preview').waitFor();await noOverflow(user);await snapshot(user,'certificate-preview-320')
 await click('← 返回报名');await user.locator('.registration-summary').waitFor()
 check('five-player snapshot renders once; approved owner opens a private certificate preview and administrator refreshes approval before printing all five cards')
 await click('修改报名资料');assert.equal(await leaderInput().inputValue(),'张领队');await click('保存修改并重新审核');await user.locator('.uni-modal__btn').filter({hasText:'确认提交'}).click();await user.locator('.registration-summary').waitFor();assert.equal(saved().status,'pending')
 await user.goto(userBase+'/#/pages/registration/card?id='+saved()._id,{waitUntil:'networkidle'})
 await user.getByText('仅已通过且包含球员名单的报名可以生成参赛证。',{exact:true}).waitFor();assert.equal(await user.locator('.registration-card-preview').count(),0)
 await user.goto(userBase+'/#/pages/registration/manage?id='+saved()._id,{waitUntil:'networkidle'});await user.locator('.registration-summary').waitFor()
 check('a certificate link refuses a registration that has returned to pending review')
 check('private leader name saved from My Team prefills a new registration; a manual override does not change the default and keeps its value when editing the submitted registration')
 await admin.getByRole('button',{name:'刷新报名',exact:true}).click();await admin.locator('.registration-inbox-item').click()
 // Change the live rules after the admin already opened this detail.
 const current=memory.read('competitions',cid)
 memory.seed('competitions',cid,{...current,registrationConfig:{...current.registrationConfig,minPlayers:4},registrationRulesVersion:current.registrationRulesVersion+1})
 const beforeTightened=reviewCalls
 await admin.getByLabel('核对后的参赛人数 *').fill('2');await admin.getByLabel('已核对报名材料与参赛要求').check()
 await admin.getByRole('button',{name:'审核通过',exact:true}).click();await visibleReviewFeedback('approved','4–18人的整数')
 assert.match(await admin.locator('#verified-count-help').innerText(),/4–18/);assert.equal(reviewCalls,beforeTightened);assert.equal(saved().status,'pending')
 await snapshot(admin,'current-rules-tightened-320')
 check('a detail left open during another settings change reloads current rules before validation; 2 players is rejected after tightening to 4–18, with no review write')
 await admin.getByLabel('驳回原因（驳回时必填）').fill('请补充球员参赛承诺书。');await admin.getByRole('button',{name:'驳回报名'}).click();await admin.getByRole('status').filter({hasText:'已驳回'}).waitFor();assert.equal(saved().status,'rejected');assert.equal(memory.read('competitions',cid).registrationStats.occupied,0)
 await click('重新读取');await user.getByText('请补充球员参赛承诺书。',{exact:true}).first().waitFor();await snapshot(user,'rejected-320');check('admin can edit event configuration, reject with reason and release a place; leader sees rejection')
 await click('重新报名');await user.locator('.registration-form').waitFor();await click('保存修改并重新审核');await user.locator('.uni-modal__btn').filter({hasText:'确认提交'}).click();await user.locator('.registration-summary').waitFor();assert.equal(saved().status,'pending')
 await admin.getByRole('button',{name:'刷新报名',exact:true}).click();await admin.locator('.registration-inbox-item').click();await admin.getByLabel('核对后的参赛人数 *').fill('5');await admin.getByLabel('已核对报名材料与参赛要求').check();await admin.setViewportSize({width:1440,height:1000});await noOverflow(admin);await snapshot(admin,'review-desktop')
 for(const width of [390,320]){await admin.setViewportSize({width,height:844});await noOverflow(admin);await snapshot(admin,`review-${width}`)}
 failReview=true
 const beforeReviewFailure=reviewCalls
 await admin.getByRole('button',{name:'审核通过',exact:true}).click();await visibleReviewFeedback('approved','模拟审核服务暂不可用');assert.equal(saved().status,'pending');assert.equal(reviewCalls,beforeReviewFailure+1)
 assert.equal(await admin.getByRole('button',{name:'审核通过',exact:true}).isDisabled(),true)
 await admin.getByRole('button',{name:'审核通过',exact:true}).evaluate(el=>el.click());assert.equal(reviewCalls,beforeReviewFailure+1)
 await admin.waitForFunction(()=>{const box=[...document.querySelectorAll('.review-reload button')].find(el=>el.textContent==='重新读取当前报名')?.getBoundingClientRect();return box&&box.top>=0&&box.bottom<=innerHeight})
 await snapshot(admin,'review-service-failure-320')
 await admin.getByRole('button',{name:'重新读取当前报名',exact:true}).click();await admin.getByLabel('核对后的参赛人数 *').fill('5');await admin.getByLabel('已核对报名材料与参赛要求').check()
 loseReviewReceipt=true
 await admin.getByRole('button',{name:'审核通过',exact:true}).click();await admin.locator('#review-feedback-approved').waitFor();assert.equal(saved().status,'approved');assert.equal(reviewCalls,beforeReviewFailure+2)
 assert.equal(await admin.getByRole('button',{name:'审核通过',exact:true}).isDisabled(),true)
 await admin.getByRole('button',{name:'重新读取当前报名',exact:true}).click();await admin.locator('.review-result').waitFor()
 assert.deepEqual(await admin.locator('.registration-stat-cards strong').allTextContents(),['0','1','1'],'lost committed receipt recovery must refresh all counters')
 assert.equal(await admin.locator('.registration-inbox-item .application-status').innerText(),'已通过','lost committed receipt recovery must refresh the inbox status')
 assert.equal(reviewCalls,beforeReviewFailure+2,'recovery must only read, never submit another review')
 await admin.waitForFunction(()=>{const box=document.querySelector('.review-result')?.getBoundingClientRect();return box&&box.top>=0&&box.bottom<=innerHeight})
 await snapshot(admin,'review-approved-320')
 check('uncertain review failures block repeats; committed lost receipts recover detail, inbox status and counters together without another review')
 await admin.getByLabel('报名状态',{exact:true}).selectOption('approved');await admin.locator('.registration-inbox-item').waitFor();assert.equal(await admin.locator('.registration-inbox-item').count(),1)
 check('resubmission returns to review; verified player count and approval feed the final participant list')
 await click('重新读取');await user.locator('.registration-summary .application-status.approved').waitFor();await click('修改报名资料');await fill('registration-leader','更新后的领队');await click('保存修改并重新审核');await user.locator('.uni-modal__btn').filter({hasText:'确认提交'}).click();await user.locator('.registration-summary').waitFor();assert.equal(saved().status,'pending');assert.equal(memory.read('competitions',cid).registrationStats.approved,0)
 await user.locator('.registration-summary').getByText('撤销报名',{exact:true}).click();await user.locator('.uni-modal__btn').filter({hasText:'取消'}).click();assert.equal(saved().status,'pending');await user.locator('.registration-summary').getByText('撤销报名',{exact:true}).click();await user.locator('.uni-modal__btn').filter({hasText:'撤销报名'}).click();await user.locator('.registration-summary .application-status.cancelled').waitFor();assert.equal(memory.read('competitions',cid).registrationStats.occupied,0)
 check('editing approved information clears approval; cancellation requires confirmation and releases capacity')
 await click('查看历史材料');await user.getByText('暂无已替换的历史附件。',{exact:true}).waitFor();await click('收起历史材料')
 const historical=saved().attachments[0]
 await click('重新报名');await user.locator('.registration-form').waitFor();await user.locator('.upload-file').getByText('移除',{exact:true}).click()
 await click('＋ 选择报名材料（0/5）');await user.getByText(/上传完成/).waitFor();await click('保存修改并重新审核');await user.locator('.uni-modal__btn').filter({hasText:'确认提交'}).click();await user.locator('.registration-summary').waitFor()
 assert.notEqual(saved().attachments[0].id,historical.id)
 failHistory=true;await click('查看历史材料');await user.getByText('模拟历史材料读取中断，请重试。',{exact:true}).waitFor();await click('重试读取历史材料')
 await user.locator('.registration-file-history .registration-file').waitFor();assert.equal(await user.locator('.registration-file-history .registration-file').count(),1)
 assert.match(await user.locator('.registration-file-history').innerText(),/首次提交于/)
 const oldRegistry=memory.read('registrationFiles',historical.id)
 for(let i=1;i<=21;i++)memory.seed('registrationFiles','f_'+i.toString(16).padStart(32,'0'),{...oldRegistry,name:i===1?'很长的历史报名材料名称用于检查手机窄屏换行与按钮布局.pdf':`旧名单${i}.pdf`,firstSubmittedAt:undefined})
 await click('收起历史材料');await click('重新读取');await click('查看历史材料')
 await user.getByText('加载更多历史材料',{exact:true}).waitFor();await click('加载更多历史材料');await user.waitForFunction(()=>document.querySelectorAll('.registration-file-history .registration-file').length===22)
 assert.match(await user.locator('.registration-file-history').innerText(),/旧材料未记录首次提交时间/)
 for(const width of [390,320]){await user.setViewportSize({width,height:844});await noOverflow(user);await snapshot(user,`history-${width}`)}
 await user.locator('.registration-file-history .registration-file').first().getByText('查看',{exact:true}).click();await user.getByText('请在微信小程序中查看材料。',{exact:true}).waitFor();assert.equal(historyLinkCalls.includes('f_'+(1).toString(16).padStart(32,'0')),true)
 await admin.getByLabel('报名状态',{exact:true}).selectOption('');await admin.getByRole('button',{name:'刷新报名',exact:true}).click();await admin.locator('.registration-inbox-item').click()
 await admin.getByRole('button',{name:'查看历史材料',exact:true}).click();await admin.getByRole('button',{name:'加载更多历史材料',exact:true}).click();await admin.waitForFunction(()=>document.querySelectorAll('.history-file-row').length===22)
 for(const width of [1440,390,320]){await admin.setViewportSize({width,height:width===1440?1000:844});await noOverflow(admin);await snapshot(admin,`history-admin-${width}`)}
 await context.route('https://example.test/material.pdf',route=>route.fulfill({status:200,contentType:'text/html',body:'Authorized test-only historical attachment destination.'}))
 const popupPromise=admin.waitForEvent('popup');await admin.locator('.history-file-row').first().getByRole('button',{name:'下载',exact:true}).click();const popup=await popupPromise;await popup.waitForURL('https://example.test/material.pdf');await popup.close()
 assert.ok(historyLinkCalls.length>=2)
 check('actual replace-and-resubmit creates a private historical file; leader and admin list 22 files over bounded pages, retry reads, sign old downloads and render at desktop/390/320 without inferring old submission dates')
 // A new review invalidates the version attached to a previously loaded history page.
 await click('收起历史材料');await click('重新读取');await click('查看历史材料');await user.getByText('加载更多历史材料',{exact:true}).waitFor()
 const staleVersion=saved().version
 await admin.getByLabel('核对后的参赛人数 *').fill('5');await admin.getByLabel('已核对报名材料与参赛要求').check();await admin.getByRole('button',{name:'审核通过',exact:true}).click();await admin.locator('.review-result').waitFor();assert.equal(saved().version,staleVersion+1)
 await click('加载更多历史材料');await user.getByText('报名记录已更新，请重新读取后查看历史材料。',{exact:true}).waitFor();assert.equal(await user.locator('.registration-file-history .registration-file').count(),0)
 await user.locator('.registration-file-history').getByText('重新读取报名',{exact:true}).click();assert.equal(await user.getByText('收起历史材料',{exact:true}).count(),0)
 check('history paging detects a registration version change, hides stale private files and requires an explicit registration reload')
 await user.locator('.registration-summary').getByText('撤销报名',{exact:true}).click();await user.locator('.uni-modal__btn').filter({hasText:'撤销报名'}).click();await user.locator('.registration-summary .application-status.cancelled').waitFor()
 await user.goto(userBase+'/#/pages/registration/mine',{waitUntil:'networkidle'});await user.locator('.registration-list-card').waitFor();await click('查看报名与材料 →');await user.locator('.registration-summary').waitFor()
 clock.value=Date.parse(memory.read('competitions',cid).registrationEndAt);await click('重新读取');await user.getByText('报名已截止，资料修改与撤销已锁定。',{exact:true}).waitFor();assert.equal(await user.getByText('重新报名',{exact:true}).count(),0)
 check('my registrations restores private records and deadline locks self-service actions')
 memory.failures.read=true;await click('重新读取');await user.getByText('暂时无法读取报名信息',{exact:true}).waitFor();assert.equal(await user.locator('.registration-summary').count(),0);memory.failures.read=false;await click('重新加载');await user.locator('.registration-summary').waitFor()
 check('read failures hide stale records and recover through explicit retry')
 // Use an isolated expired upload, keeping the submitted attachment as a control.
 const orphanId='f_'+'0'.repeat(32),orphanPath='registration-materials/'+'0'.repeat(48)+'.pdf'
 memory.seed('registrationFiles',orphanId,{ownerUserId:userId(APP_ID,'browser-leader'),competitionId:cid,status:'ready',name:'过期测试.pdf',size:pdf.length,extension:'pdf',chunks:[],fileID:orphanPath,expiresAt:now()-1,createdAt:now()-86400000})
 storageFiles.set(orphanPath,pdf)
 const retained=saved().attachments[0].fileID,beforeMaintenance=storageFiles.size
 await admin.locator('.material-maintenance summary').click()
 await admin.getByRole('button',{name:'检查本批临时材料',exact:true}).click()
 await admin.getByText('以上是检查结果，尚未删除文件。清理后不会影响球队报名和审核记录。',{exact:true}).waitFor()
 assert.equal(storageFiles.size,beforeMaintenance)
 for(const width of [1440,390,320]){await admin.setViewportSize({width,height:width===1440?1000:844});await noOverflow(admin);await snapshot(admin,`maintenance-${width}`)}
 await admin.getByRole('button',{name:'清理本批临时材料',exact:true}).click()
 await admin.locator('.material-maintenance [role="status"]').waitFor()
 assert.equal(storageFiles.has(orphanPath),false);assert.equal(storageFiles.has(retained),true)
 check('authenticated maintenance previews without deletion, removes expired temporary files, and retains submitted material at desktop/390/320 widths')
 // Seed a second event only after the single-event D05 flows have finished.
 seedOverview()
 await admin.setViewportSize({width:1440,height:1000})
 const nav=name=>admin.getByRole('button',{name,exact:true}).click()
 const applyQuery=()=>admin.getByRole('button',{name:'查询',exact:true}).click()
 const applyRegistration=()=>admin.getByRole('button',{name:'筛选',exact:true}).click()
 await nav('赛事管理')
 await admin.getByLabel('赛事名称',{exact:true}).fill('冬季杯')
 await admin.getByLabel('举办区间起始日期').fill('2026-12-13')
 await admin.getByLabel('举办区间结束日期').fill('2026-12-13')
 await applyQuery()
 await admin.locator('.competition-admin-card h2').getByText(eventName,{exact:true}).waitFor()
 assert.equal(await admin.locator('.competition-admin-card').count(),1)
 await admin.getByLabel('举办区间结束日期').fill('2026-12-14')
 await admin.getByLabel('举办区间起始日期').fill('2026-12-14')
 await applyQuery();await admin.getByText('没有符合条件的赛事',{exact:true}).waitFor()
 await nav('球队档案')
 await admin.getByLabel('球队名称',{exact:true}).fill('星河')
 await admin.getByLabel('所属地区',{exact:true}).selectOption('黄浦区')
 await applyQuery();await admin.getByText('没有符合条件的球队',{exact:true}).waitFor()
 await admin.getByLabel('所属地区',{exact:true}).selectOption('浦东新区')
 await applyQuery();await admin.locator('.admin-team-card h2').getByText('星河验收队',{exact:true}).waitFor()
 assert.equal(await admin.locator('.admin-team-card').count(),1)
 await nav('清除')
 await admin.waitForFunction(()=>document.querySelectorAll('.admin-team-card').length===2)
 await nav('报名审核')
 await admin.locator('.registration-inbox-item').first().waitFor()
 assert.equal(await admin.getByLabel('选择赛事',{exact:true}).inputValue(),'')
 await admin.getByLabel('球队名称',{exact:true}).fill('星河')
 await admin.getByLabel('提交起始日期').fill('2026-12-11')
 await admin.getByLabel('提交结束日期').fill('2026-12-11')
 await applyRegistration()
 await admin.getByText('当前已加载 20 条',{exact:true}).waitFor()
 await nav('加载更多报名')
 await admin.getByText('当前已加载 23 条',{exact:true}).waitFor()
 const overview=admin.locator('.registration-inbox')
 for(const label of ['待审核','已通过','已驳回','已撤销'])assert.ok(await overview.getByText(label,{exact:true}).count()>0)
 assert.ok(await overview.getByText(eventName,{exact:true}).count()>0)
 assert.ok(await overview.getByText('上海赛区社区足球邀请赛',{exact:true}).count()>0)
 await noOverflow(admin);await snapshot(admin,'overview-desktop')
 await admin.getByLabel('选择赛事',{exact:true}).selectOption(second)
 await admin.getByText('当前已加载 12 条',{exact:true}).waitFor()
 await nav('只看待审核')
 await admin.getByText('当前已加载 6 条',{exact:true}).waitFor()
 assert.equal(await overview.locator('.application-status:not(.pending)').count(),0)
 await overview.locator('.registration-inbox-item').first().click()
 await admin.locator('.registration-review-detail').getByText(eventName,{exact:true}).waitFor()
 for(const width of [390,320]){await admin.setViewportSize({width,height:844});await noOverflow(admin)}
 await nav('清除')
 await admin.getByText('当前已加载 20 条',{exact:true}).waitFor()
 assert.equal(await admin.getByLabel('报名状态',{exact:true}).inputValue(),'')
 assert.equal(await admin.getByLabel('选择赛事',{exact:true}).inputValue(),'')
 check('S2-08 combines competition dates and team districts, paginates cross-event registrations in all states, and preserves review navigation and responsive layout')
 assert.deepEqual(errors,[])
 await writeFile(`${out}/report.json`,JSON.stringify({checks,errors,validation:'Real Vue pages and actual registration, attachment, competition and admin handlers over an isolated transactional store. File chooser and WeChat transport are test-only adapters; not native/cloud validation.',generatedAt:new Date().toISOString()},null,2))
 console.log(`Verified ${checks.length} registration browser flows.`)
}catch(error){await snapshot(user,'failure-user').catch(()=>{});await snapshot(admin,'failure-admin').catch(()=>{});await writeFile(`${out}/failure.txt`,await user.locator('body').innerText()+'\nADMIN\n'+await admin.locator('body').innerText());await writeFile(`${out}/failure.json`,JSON.stringify({message:error.message,errors,previewLog},null,2));console.error(JSON.stringify({pageErrors:errors}));throw error}
finally{await browser.close();await vite.close();try{process.kill(-userServer.pid,'SIGTERM')}catch{}server.closeAllConnections();await new Promise(r=>server.close(r));await rm(testConfig,{force:true});await rm(certDir,{recursive:true,force:true})}
}
