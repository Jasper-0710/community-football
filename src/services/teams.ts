import {callWechatCloudFunction,WechatCloudError} from './wechat-cloud'
import {parseOwnedTeam,TeamClientError,type TeamOwnerForm,type PlayerForm} from '@/domain/team'
function teamFailure(action:string, code:string):TeamClientError {
 const stage=action==='savePlayer'?'保存球员资料':action==='create'?'创建球队':action==='update'?'保存球队资料':action==='removePlayer'?'移除球员':action==='dissolve'?'解散球队':action==='checkDissolution'?'检查解散条件':'读取球队资料'
 if(code==='TIMEOUT')return new TeamClientError('TIMEOUT',`${stage}超时，请检查网络后重试。若刚刚保存，请重新读取球队确认结果。`)
 if(code==='INIT_FAILED'||code==='NOT_CONFIGURED')return new TeamClientError('SERVICE_UNAVAILABLE','球队服务尚未配置完成，请稍后再试。')
 if(code==='INVALID_RESPONSE')return new TeamClientError('INVALID_RESPONSE',`${stage}返回异常，请重试。`)
 return new TeamClientError('SERVICE_UNAVAILABLE',`${stage}连接失败，请检查网络后重试。若刚刚保存，请重新读取球队确认结果。`)
}
async function request(data:Record<string,unknown>):Promise<any>{
 let value:any
 const attempts=data.action==='savePlayer'?3:1
 for(let attempt=1;attempt<=attempts;attempt++){
  try{value=await callWechatCloudFunction<unknown>('teamManagement',data,data.action==='savePlayer'?30_000:20_000);break}catch(e){
   if(e instanceof WechatCloudError && e.code==='UNSUPPORTED')throw new TeamClientError('UNSUPPORTED','请在微信小程序中管理球队。')
   const retryable=e instanceof WechatCloudError&&['CALL_FAILED','TIMEOUT'].includes(e.code)
   if(retryable&&attempt<attempts){await new Promise(resolve=>setTimeout(resolve,350*attempt));continue}
   if(e instanceof WechatCloudError)throw teamFailure(String(data.action||''),e.code)
   throw new TeamClientError('SERVICE_UNAVAILABLE','暂时无法连接球队服务。若刚刚保存，请重新读取确认结果后再重试。')
  }
 }
 if(value?.ok!==true)throw new TeamClientError(value?.error?.code||'INVALID_RESPONSE',value?.error?.message||'球队服务返回异常，请重试。')
 return value
}
export async function getMyTeam(){const r=await request({action:'mine'});return r.team===null?null:parseOwnedTeam(r.team)}
export async function createMyTeam(requestId:string,form:TeamOwnerForm){return parseOwnedTeam((await request({action:'create',requestId,form})).team)}
export async function updateMyTeam(expectedVersion:number,form:TeamOwnerForm){return parseOwnedTeam((await request({action:'update',expectedVersion,form})).team)}
export async function saveTeamPlayer(expectedVersion:number,id:string,form:PlayerForm){return parseOwnedTeam((await request({action:'savePlayer',expectedVersion,id,form})).team)}
export async function removeTeamPlayer(expectedVersion:number,id:string){return parseOwnedTeam((await request({action:'removePlayer',expectedVersion,id})).team)}
export async function checkTeamDissolution(expectedVersion:number){
 const r=await request({action:'checkDissolution',expectedVersion})
 if(r.canDissolve!==true||r.version!==expectedVersion)throw new TeamClientError('INVALID_RESPONSE','解散条件返回异常，请重新读取。')
}
export async function dissolveMyTeam(expectedVersion:number,confirmName:string){
 const r=await request({action:'dissolve',expectedVersion,confirmName})
 if(r.dissolved!==true||r.team!==null)throw new TeamClientError('INVALID_RESPONSE','解散结果返回异常，请重新读取。')
}
