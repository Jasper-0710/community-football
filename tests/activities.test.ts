import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { parseActivity, parseActivityPage, parseActivityImage, activityIsoTime, activityLocalTime, type ActivityForm } from '../src/domain/activity'
import { parseBackup, parseRestorePlan } from '../src/domain/recovery'
const require=createRequire(import.meta.url)
const {createActivityService,PUBLIC_ACTIONS}=require('../cloudfunctions/adminAuth/activities.js')
const {createActivityImageService,model}=require('../cloudfunctions/adminAuth/activity-images.js')
const {createContentMemoryStore}=require('./helpers/content-store.cjs')
const {createNewsImageStorage}=require('./helpers/news-image-storage.cjs')
const {createHttpHandler}=require('../cloudfunctions/adminAuth/http.js')
const {createPublicCache,query}=require('../cloudfunctions/adminAuth/public-cache.js')
const {createPublicReadService}=require('../cloudfunctions/publicRead/service.js')
const {createRecoveryService}=require('../cloudfunctions/adminAuth/recovery.js')
const {createRecoveryMemory}=require('./helpers/recovery-store.cjs')
const M=require('../cloudfunctions/adminAuth/recovery-model.js')
const {PNG}=createRequire(new URL('../cloudfunctions/adminAuth/package.json',import.meta.url))('pngjs')
const token='a'.repeat(64),request='1'.repeat(32),id=`a_${request}`
const form:ActivityForm={title:'周末亲子嘉年华',category:'亲子活动',summary:'来球场相聚',organizer:'社区服务中心',contact:'private-phone',remark:'private-remark',coverUrl:'https://images.example.test/cover.png',coverImageId:null,groupUrl:'https://images.example.test/private-group.png',groupImageId:null,startAt:'2026-12-19T01:00:00.000Z',endAt:'2026-12-20T09:00:00.000Z',registrationStartAt:'2026-12-01T00:00:00.000Z',registrationEndAt:'2026-12-18T09:00:00.000Z',location:'社区运动场',body:[{type:'text',text:'活动须知\n<script>window.injected=true</script>'}],status:'draft',displayEnabled:true,sortOrder:0}
function fixture(){
  const memory=createContentMemoryStore(),files=createNewsImageStorage(),clock={value:Date.parse('2026-12-10T02:00:00.000Z')}
  const authorize=async(t:string)=>t===token?{ok:true}:{ok:false,error:{code:'UNAUTHORIZED',message:'请登录'}}
  const options={...memory,storage:files.storage,authorize,now:()=>clock.value,logger:{error(){}}}
  const service=createActivityService(options),images=createActivityImageService({...options,enabled:true})
  const call=(action:string,fields:Record<string,any>={},auth=token)=>service({action,token:auth,...fields})
  const create=(patch:Partial<ActivityForm>={},requestId=request)=>call('activities.create',{requestId,form:{...form,...patch}})
  const update=(version:number,patch:Partial<ActivityForm>={},requestId='2'.repeat(32))=>call('activities.update',{id,expectedVersion:version,requestId,form:{...form,...patch}})
  return{...memory,...files,clock,options,service,images,call,create,update}
}
function png(){const image=new PNG({width:8,height:8});image.data.fill(255);return PNG.sync.write(image)}
async function upload(f:ReturnType<typeof fixture>,owner=id,requestId='3'.repeat(32)){
  const bytes=png(),start=await f.images({action:'activities.images.start',token,activityId:owner,requestId,name:'activity.png',size:bytes.length,mime:'image/png',sha256:createHash('sha256').update(bytes).digest('hex')})
  assert.equal(start.ok,true,JSON.stringify(start))
  assert.equal((await f.images({action:'activities.images.chunk',token,id:start.id,index:0,data:bytes.toString('base64')})).ok,true)
  const finish=await f.images({action:'activities.images.finish',token,id:start.id});assert.equal(finish.ok,true,JSON.stringify(finish));return parseActivityImage(finish.image)
}
test('activity management requires admin while anonymous browsing uses an explicit public projection',async()=>{
  const f=fixture()
  for(const action of ['activities.listAdmin','activities.getAdmin','activities.create','activities.update'])assert.equal((await f.call(action,{},'bad')).error.code,'UNAUTHORIZED')
  assert.equal((await f.create()).ok,true)
  assert.equal((await f.call('activities.getPublic',{id})).error.code,'NOT_FOUND')
  assert.equal((await f.call('activities.listPublic')).total,0)
  assert.equal((await f.update(1,{status:'published'})).ok,true)
  const raw=await f.service({action:'activities.getPublic',id}),publicActivity=parseActivity(raw.activity,false,true)
  assert.equal(publicActivity.title,form.title)
  for(const field of ['contact','remark','groupUrl','groupImageId','coverImageId','requests','version','displayEnabled','status'])assert.equal(field in raw.activity,false,field)
  assert.equal(JSON.stringify(raw).includes('private-'),false)
  assert.equal(publicActivity.body?.[0].type,'text')
  assert.equal(parseActivityPage(await f.service({action:'activities.listPublic'})).total,1)
  const admin=parseActivity((await f.call('activities.getAdmin',{id})).activity,true,true);assert.equal(admin.contact,form.contact);assert.equal(admin.groupUrl,form.groupUrl)
  const stripped=parseActivity({...raw.activity,contact:'injected-secret',groupUrl:'https://private.test/qr'},false,true);assert.equal('contact'in stripped,false);assert.equal('groupUrl'in stripped,false)
})
test('activity create/update retries are idempotent, and concurrent/stale edits cannot overwrite another editor',async()=>{
  const f=fixture(),r=await Promise.all([f.create(),f.create()]);assert.deepEqual(r.map(x=>x.version),[1,1]);assert.equal(f.collections.activities.size,1)
  assert.equal((await f.create({title:'changed'})).error.code,'CONFLICT')
  const race=await Promise.all([f.update(1,{title:'甲'},'2'.repeat(32)),f.update(1,{title:'乙'},'3'.repeat(32))]);assert.deepEqual(race.map(x=>x.ok),[true,false])
  assert.equal(race[1].error.code,'CONFLICT');assert.equal((await f.update(1,{title:'甲'})).version,2)
  assert.equal((await f.update(1,{title:'乙'})).error.code,'CONFLICT')
  const before=structuredClone(f.collections.activities.get(id));f.failures.write=true
  assert.equal((await f.update(2,{},'4'.repeat(32))).error.code,'SERVICE_UNAVAILABLE');assert.deepEqual(f.collections.activities.get(id),before)
})
test('draft, hidden, disabled and archived activities are absent from list and direct reads; ended public activities remain available',async()=>{
  const f=fixture();await f.create({status:'published'});const publishedAt=(await f.call('activities.getPublic',{id})).activity.publishedAt
  for(const [i,patch]of [{status:'published',displayEnabled:false},{status:'disabled'},{status:'archived'},{status:'draft'}].entries()){
    assert.equal((await f.update(i+1,patch as Partial<ActivityForm>,String(i+2).repeat(32))).ok,true)
    assert.equal((await f.call('activities.listPublic')).total,0);assert.equal((await f.call('activities.getPublic',{id})).error.code,'NOT_FOUND')
  }
  await f.update(5,{status:'published'},'6'.repeat(32));f.clock.value=Date.parse('2027-01-01T00:00:00Z')
  const ended=(await f.call('activities.getPublic',{id})).activity;assert.equal(ended.phase,'ended');assert.equal(ended.publishedAt,publishedAt);assert.equal((await f.call('activities.listPublic')).total,1)
})
test('activity validation rejects invalid times, private field injection, unsupported HTML and incomplete publication',async()=>{
  const f=fixture()
  for(const patch of [{status:'published',coverUrl:''},{status:'published',organizer:''},{status:'published',location:''},{startAt:'2026-02-30T01:00:00.000Z'},{endAt:'2026-12-18T01:00:00.000Z'},{registrationEndAt:null},{registrationEndAt:'2026-12-21T09:00:00.000Z'},{sortOrder:1.5},{body:[]},{body:[{type:'html',html:'<b>test</b>'}]},{coverUrl:'javascript:evil()'},{groupUrl:'http://unsafe.test/qr'},{groupUrl:form.coverUrl},{body:[{type:'image',url:'',caption:''}]},{version:99},{title:'x'.repeat(81)}]){
    assert.equal((await f.create(patch as any)).error.code,'INVALID_ARGUMENT',JSON.stringify(patch))
  }
  assert.equal(f.collections.activities.size,0)
  assert.equal((await f.call('activities.listPublic',{status:'draft'})).error.code,'INVALID_ARGUMENT')
  assert.equal((await f.call('activities.listPublic',{dateFrom:'2026-02-30'})).error.code,'INVALID_ARGUMENT')
})
test('activity name and Beijing date overlap filters, deterministic ordering and changing cursors work past 20 records',async()=>{
  const f=fixture()
  for(let i=0;i<25;i++)assert.equal((await f.create({status:'published',title:i===24?'训练营 ABC':'嘉年华',sortOrder:i===24?99:0},i.toString(16).padStart(32,'0'))).ok,true)
  const first=parseActivityPage(await f.call('activities.listPublic'));assert.equal(first.activities.length,20);assert.equal(first.total,25);assert.equal(first.activities[0].title,'训练营 ABC')
  const second=parseActivityPage(await f.call('activities.listPublic',{cursor:first.nextCursor}));assert.equal(second.activities.length,5);assert.equal(second.nextCursor,null)
  assert.equal((await f.call('activities.listPublic',{query:'ａｂｃ',dateFrom:'2026-12-20',dateTo:'2026-12-20'})).total,1)
  assert.equal((await f.call('activities.listPublic',{dateFrom:'2026-12-21'})).total,0)
  assert.equal((await f.call('activities.listPublic',{dateTo:'2026-12-18'})).total,0)
  assert.equal((await f.call('activities.listPublic',{query:'训练营',cursor:first.nextCursor})).error.code,'CONFLICT')
  await f.call('activities.update',{id:first.activities[0].id,expectedVersion:1,requestId:'f'.repeat(32),form:{...form,status:'published',title:'改名'}});assert.equal((await f.call('activities.listPublic',{cursor:first.nextCursor})).error.code,'CONFLICT')
})
test('uploaded activity images validate bytes and owner, protect private QR and survive archive cleanup',async()=>{
  const f=fixture(),cover=await upload(f),group=await upload(f,id,'4'.repeat(32)),body=await upload(f,id,'5'.repeat(32))
  const patch={status:'published' as const,coverImageId:cover.id,groupImageId:group.id,body:[{type:'image' as const,imageId:body.id,url:'',caption:'现场'}]}
  assert.equal((await f.create(patch)).ok,true)
  assert.equal((await f.update(1,{...patch,groupImageId:cover.id},'8'.repeat(32))).error.code,'INVALID_ARGUMENT')
  const raw=(await f.call('activities.getPublic',{id})).activity;assert.match(raw.coverUrl,/https:/);assert.equal(raw.body[0].imageId,undefined);assert.equal(JSON.stringify(raw).includes(group.id),false)
  assert.equal((await f.create({coverImageId:cover.id},'7'.repeat(32))).error.code,'INVALID_ARGUMENT')
  assert.equal((await f.images({action:'activities.images.get',token,id:cover.id,activityId:'a_'+'8'.repeat(32)})).error.code,'NOT_FOUND')
  await f.update(1,{...patch,status:'archived'},'6'.repeat(32));f.clock.value+=25*3600000
  const clean=await f.images({action:'activities.images.cleanup',token,dryRun:false});assert.equal(clean.protectedImages,3)
  for(const image of [cover,group,body])assert.equal(f.objects.has(f.collections.activityImages.get(image.id).fileID),true)
  assert.equal((await f.update(2,{...patch,status:'draft',coverImageId:null,groupImageId:null,body:form.body},'9'.repeat(32))).ok,true)
  f.clock.value+=25*3600000;const removed=await f.images({action:'activities.images.cleanup',token,dryRun:false});assert.ok(removed.removedObjects>=3)
})
test('unreferenced uploads expire, feature flags fail honestly and HTTP accepts activity image chunks only with admin auth',async()=>{
  const f=fixture(),image=await upload(f)
  const disabled=createActivityImageService({...f.options,enabled:false});assert.equal((await disabled({action:'activities.images.start',token})).error.code,'UPLOAD_UNAVAILABLE')
  const http=createHttpHandler(e=>e.action.startsWith('activities.images.')?f.images(e):f.service(e),[],PUBLIC_ACTIONS)
  const request={httpMethod:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'activities.images.chunk',id:image.id,index:0,data:'a'.repeat(88000)})}
  assert.equal((await http(request)).statusCode,401)
  const authorized=await http({...request,headers:{...request.headers,authorization:`Bearer ${token}`}});assert.equal(authorized.statusCode,400);assert.match(JSON.parse(authorized.body).error.message,/分片/)
  f.clock.value+=25*3600000;assert.equal((await f.create({coverImageId:image.id})).error.code,'INVALID_ARGUMENT')
})
test('public fallback snapshots support activity filters and details while refusing management/private parameters',async()=>{
  const f=fixture();await f.create({status:'published'})
  const snapshots=new Map<string,Buffer>(),storage={async upload(path:string,bytes:Buffer){snapshots.set(path,bytes)},async download(path:string){if(!snapshots.has(path))throw new Error();return snapshots.get(path)}}
  const publish=createPublicCache({storage,environment:'test',enabled:true,now:()=>f.clock.value}),fallback=createPublicReadService({storage,environment:'test',now:()=>f.clock.value,logger:{error(){}}})
  const data={action:'activities.getPublic',id};await publish(data,f.service)
  const result=await fallback(data);assert.equal(result.ok,true);assert.equal(JSON.stringify(result).includes('private-'),false)
  const filter={action:'activities.listPublic',query:'嘉年华',dateFrom:'2026-12-19'};await publish(filter,f.service);assert.equal((await fallback(filter)).activities.length,1)
  assert.equal(query({action:'activities.listAdmin'}),null);assert.equal(query({...data,token}),null);assert.equal(query({...filter,status:'draft'}),null)
  f.clock.value+=120001;assert.equal((await fallback(data)).ok,false)
})
test('activity backups include owned images, preserve legacy archives and restore changed content without old write receipts',async()=>{
  const f=fixture(),cover=await upload(f);await f.create({status:'published',coverImageId:cover.id})
  const recovery=createRecoveryMemory()
  for(const name of ['activities','activityImages'])for(const row of f.collections[name].values())recovery.collections[name].set(row._id,structuredClone(row))
  // Use the same isolated image environment for storage paths and recovery copies.
  const storage={...f.storage,async download(fileID:string){if(!f.objects.has(fileID)){const error=new Error('Missing') as Error&{code:string};error.code='missing';throw error}return f.storage.download(fileID)},isMissing:(e:any)=>e?.code==='missing'}
  const service=createRecoveryService({...recovery,storage,authorize:async()=>({ok:true,admin:{username:'admin'}}),enabled:true,probe:async()=>true,now:()=>f.clock.value,logger:{error(){}}})
  const backup=(await service({action:'backup.create',token,requestId:request})).backup;assert.equal(parseBackup(backup).assetCount,1)
  recovery.collections.activities.get(id).title='Changed'
  const fileID=f.collections.activityImages.get(cover.id).fileID,original=f.objects.get(fileID);f.objects.delete(fileID)
  const result=await service({action:'backup.preview',token,id:backup.id,digest:backup.digest});assert.equal(result.ok,true);assert.equal(parseRestorePlan(result.plan).summary.length,28)
  assert.equal((await service({action:'backup.apply',token,planId:result.plan.id,confirmation:result.plan.confirmation})).ok,true)
  const restored=recovery.collections.activities.get(id);assert.equal(restored.title,form.title);assert.ok(restored.version>1);assert.equal(restored.requests,undefined)
  assert.deepEqual(f.objects.get(fileID),original)
  const data=await recovery.store.snapshot(),legacy=structuredClone(data);delete legacy.activities;delete legacy.activityImages;delete legacy.activityRegistrations;delete legacy.pointsAccounts;delete legacy.pointsLedger
  for(const name of M.REWARD_COLLECTIONS)delete legacy[name]
  const normalized=M.validateData(legacy);assert.deepEqual(normalized.activities,[]);assert.deepEqual(normalized.activityImages,[])
  const preF=structuredClone(legacy);delete preF.platformImages;assert.equal(Object.keys(M.validateData(preF)).length,28)
  const corrupt=structuredClone(data);corrupt.activityImages=[];assert.throws(()=>M.validateData(corrupt),/图片|关联/)
  const partial=structuredClone(data);delete partial.activityImages;assert.throws(()=>M.validateData(partial),/格式不完整/)
})
test('backup asset count expands for activities while total bytes and atomic changes stay bounded',()=>{
  const data=Object.fromEntries(M.COLLECTIONS.map((name:string)=>[name,[]]))
  data.activityImages=Array.from({length:64},(_,i)=>({_id:`ai_${i.toString(16).padStart(32,'0')}`,status:'ready',fileID:`cloud://test/activities/${i}.png`}))
  assert.equal(M.assetIds(data).length,64)
  data.activityImages.push({status:'ready',fileID:'cloud://test/activities/65.png'});assert.throws(()=>M.assetIds(data),/64/)
  assert.equal(M.MAX_ASSET_BYTES,32*1024*1024);assert.equal(M.MAX_CHANGES,80)
})
test('activity times consistently render and submit in Beijing time',()=>{
  assert.equal(activityLocalTime('2026-12-19T01:00:00.000Z'),'2026-12-19T09:00');assert.equal(activityIsoTime('2026-12-19T09:00'),'2026-12-19T01:00:00.000Z');assert.equal(activityIsoTime(''),null)
  assert.throws(()=>activityIsoTime('2026-02-30T09:00'));assert.throws(()=>activityIsoTime('not-a-date'))
})
