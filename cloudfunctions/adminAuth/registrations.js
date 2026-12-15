'use strict'
const M=require('./registration-model')
const {historyFiles,findFile}=require('./registration-attachments')
const overview=require('./registration-overview')
const actions={'registrations.listAdmin':['competitionId','cursor','status'],'registrations.overviewAdmin':overview.fields,'registrations.getAdmin':['id'],'registrations.review':['id','expectedVersion','requestId','decision','reason','playerCount'],'registrations.fileLink':['id','fileId'],'registrations.historyFiles':['id','expectedVersion','cursor']}
function createAdminRegistrationService({store,authorize,storage,uploadsEnabled=false,now=Date.now,logger=console}){
 async function detailView(r,c){const pairs=await Promise.all((r.players||[]).filter(p=>p.photoFileId).map(async p=>[p.id,await storage.link(p.photoFileId)]));return M.detail(r,c,Object.fromEntries(pairs))}
 return async event=>{try{
  const auth=await authorize(event?.token);if(!auth.ok)return auth
  const action=event?.action
  if(!Object.hasOwn(actions,action))M.fail('INVALID_ARGUMENT','不支持的报名管理操作。')
  M.fields(event,['action','token','userInfo','tcbContext',...actions[action]])
  if(action==='registrations.overviewAdmin')return await overview.listOverview(store,event)
  if(action==='registrations.listAdmin'){
   if(!M.CID.test(event.competitionId)||(event.cursor!=null&&!M.RID.test(event.cursor))||(event.status!=null&&!['pending','approved','rejected','cancelled'].includes(event.status)))M.fail('INVALID_ARGUMENT','请重新选择赛事并刷新名单。')
   const c=await store.competition(event.competitionId);if(!c)M.fail('NOT_FOUND','赛事不存在。')
   const rows=await store.list({competitionId:c._id,cursor:event.cursor||null,status:event.status||null,limit:21})
   if(rows.some(r=>r.competitionId!==c._id||(event.status&&r.status!==event.status)))throw new Error('Mismatched list')
   return {ok:true,registrations:rows.slice(0,20).map(M.summary),nextCursor:rows.length>20?rows[19]._id:null,stats:M.stats(c)}
  }
  if(!M.RID.test(event.id))M.fail('NOT_FOUND','报名记录不存在。')
  if(action==='registrations.review'){
   if(!M.REQUEST.test(event.requestId)||!Number.isSafeInteger(event.expectedVersion)||event.expectedVersion<1||!['approved','rejected'].includes(event.decision))M.fail('INVALID_ARGUMENT','审核请求无效，请重新读取报名。')
   let reason='',count=null
   if(event.decision==='rejected')reason=M.text(event.reason,'驳回原因',500)
   else {if(typeof event.reason!=='string'||event.reason.trim()||!Number.isSafeInteger(event.playerCount))M.fail('INVALID_ARGUMENT','请核对材料并填写参赛人数。');count=event.playerCount}
   const hash=M.fingerprint({id:event.id,version:event.expectedVersion,decision:event.decision,reason,count})
   const reviewed=await store.transaction(async tx=>{
    const r=await tx.get('registrations',event.id);if(!r)M.fail('NOT_FOUND','报名记录不存在。')
    const c=await tx.get('competitions',r.competitionId);if(!c)throw new Error('Missing competition')
    if(r.lastReviewRequest?.id===event.requestId){if(r.lastReviewRequest.hash!==hash)M.fail('CONFLICT','该审核请求已处理，请刷新。');return {r,c}}
    if(r.version!==event.expectedVersion||r.status!=='pending')M.fail('CONFLICT','报名内容或审核状态已变化，请重新读取后审核。')
    const rules=M.playerRules(c)
    if(count!==null){
     if(!rules)M.fail('NOT_CONFIGURED','本赛事人数要求尚未配置，请先完善赛事设置。')
     if(count<rules.minPlayers||count>rules.maxPlayers)M.fail('INVALID_ARGUMENT',`赛事当前要求${rules.minPlayers}–${rules.maxPlayers}人。请按最新要求核对人数，或填写原因驳回。`)
     if(r.players?.length&&count!==r.players.length)M.fail('INVALID_ARGUMENT',`核对人数须与本次报名名单的${r.players.length}人一致。名单有误时请驳回，由领队修改后重新提交。`)
    }
    const time=new Date(now()).toISOString(),updated={...r,status:event.decision,version:r.version+1,updatedAt:time,review:{decision:event.decision,reason,playerCount:count,reviewedAt:time,reviewedBy:auth.admin?.username||'admin',rules:count!==null?rules:null},lastReviewRequest:{id:event.requestId,hash},history:M.history(r,event.decision,'admin',time,reason)}
    await tx.set('competitions',c._id,M.transition(c,r.status,updated.status));await tx.set('registrations',r._id,updated)
    return {r:updated,c}
   })
   return {ok:true,registration:await detailView(reviewed.r,reviewed.c)}
  }
  const r=await store.read(event.id);if(!r)M.fail('NOT_FOUND','报名记录不存在。')
  if(action==='registrations.historyFiles')return await historyFiles(store,r,event)
  if(action==='registrations.fileLink'){
   const f=await findFile(store,r,event.fileId)
   if(!uploadsEnabled)M.fail('UPLOAD_UNAVAILABLE','材料下载暂不可用，请联系平台维护人员。')
   return {ok:true,url:await storage.link(f.fileID),name:f.name,extension:f.extension}
  }
  const c=await store.competition(r.competitionId);if(!c)throw new Error('Missing competition')
  return {ok:true,registration:await detailView(r,c)}
 }catch(error){return M.errorResult(error,logger)}}
}
module.exports={createAdminRegistrationService}
