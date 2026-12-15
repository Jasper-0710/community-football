export const teamDistricts = ['黄浦区','徐汇区','长宁区','静安区','普陀区','虹口区','杨浦区','浦东新区','闵行区','宝山区','嘉定区','金山区','松江区','青浦区','奉贤区','崇明区']
export const playerPositions = [
  { value:'goalkeeper', label:'门将' }, { value:'defender', label:'后卫' },
  { value:'midfielder', label:'中场' }, { value:'forward', label:'前锋' },
] as const
export type PlayerPosition = typeof playerPositions[number]['value']
export interface TeamForm { name:string; district:string; description:string; contactPhone:string }
export type PlayerGender='male'|'female'|'unspecified'
export interface PlayerProfileForm { gender:PlayerGender; birthDate:string; idNumber:string; photoData?:string; photoMime?:'image/jpeg'|'image/png'; removePhoto?:boolean }
export interface PlayerForm extends PlayerProfileForm { name:string; number:number; position:PlayerPosition }
export interface TeamPlayer extends Omit<PlayerForm,'photoData'|'photoMime'|'removePhoto'> { id:string; photoUrl:string }
export interface TeamSummary extends TeamForm {
  status:'active'|'dissolved'; dissolvedAt:string|null
  id:string; version:number; playerCount:number; badgeId:string; hasBadge:boolean; badgeUploadEnabled:boolean; badgeUrl:string; createdAt:string; updatedAt:string
}
export interface ManagedTeam extends TeamSummary { leaderNickname:string; players:TeamPlayer[] }
export interface TeamOwnerForm extends TeamForm { leaderName:string }
export interface OwnedTeam extends ManagedTeam { leaderName:string }
export class TeamClientError extends Error { constructor(public readonly code:string,message:string) { super(message);this.name='TeamClientError' } }
const object=(v:any):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v)
export function safeBadgeUrl(url:unknown):url is string {
  if(typeof url!=='string'||url.length>2000||/[\u0000-\u0020\u007f\\#]/.test(url))return false
  if(typeof URL==='function'){try{const u=new URL(url);return u.protocol==='https:'&&!u.username&&!u.password&&!u.hash}catch{return false}}
  // Native runtimes need not expose the browser URL constructor. Cloud storage
  // signs ordinary HTTPS hostnames; validate those without a browser global.
  const match=/^https:\/\/([a-z0-9.-]+)(?::([0-9]{1,5}))?(?:[/?][^\s\\#]*)?$/i.exec(url)
  return !!match&&match[1].length<=253&&match[1].split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))&&(!match[2]||Number(match[2])<=65535)
}
const invalid=():never=>{throw new TeamClientError('INVALID_RESPONSE','球队资料返回异常，请重新读取。')}
export function positionLabel(value:string){return playerPositions.find(p=>p.value===value)?.label||'未设置'}
export function parseTeamSummary(v:unknown):TeamSummary {
  if(!object(v)||typeof v.id!=='string'||!/^t_[a-f0-9]{64}$/.test(v.id)
    ||typeof v.name!=='string'||!v.name.trim()||typeof v.district!=='string'||!teamDistricts.includes(v.district)
    ||typeof v.description!=='string'||typeof v.contactPhone!=='string'||!v.contactPhone
    ||!Number.isSafeInteger(v.version)||v.version<1||!Number.isInteger(v.playerCount)||v.playerCount<0||v.playerCount>99
    ||typeof v.badgeUploadEnabled!=='boolean'||(v.badgeId!==undefined && v.badgeId!=='' && (typeof v.badgeId!=='string'||!/^tb_[a-f0-9]{32}$/.test(v.badgeId)))
    ||(v.hasBadge!==undefined && typeof v.hasBadge!=='boolean')||typeof v.badgeUrl!=='string'||v.badgeUrl!==''&&!safeBadgeUrl(v.badgeUrl)
    ||(v.badgeUrl!=='' && v.hasBadge!==true)||(v.hasBadge===true && !v.badgeId)
    ||![undefined,'active','dissolved'].includes(v.status)
    ||(v.status==='dissolved'?(typeof v.dissolvedAt!=='string'||!Number.isFinite(Date.parse(v.dissolvedAt))):v.dissolvedAt!=null)
    ||typeof v.createdAt!=='string'||!Number.isFinite(Date.parse(v.createdAt))||typeof v.updatedAt!=='string'||!Number.isFinite(Date.parse(v.updatedAt))) return invalid()
  return {id:v.id,status:v.status||'active',dissolvedAt:v.dissolvedAt||null,name:v.name,district:v.district,description:v.description,contactPhone:v.contactPhone,version:v.version,playerCount:v.playerCount,badgeId:v.badgeId||'',hasBadge:v.hasBadge||false,badgeUploadEnabled:v.badgeUploadEnabled,badgeUrl:v.badgeUrl,createdAt:v.createdAt,updatedAt:v.updatedAt}
}
export function parseManagedTeam(v:unknown):ManagedTeam {
  const summary=parseTeamSummary(v)
  if(!object(v)||typeof v.leaderNickname!=='string'||!Array.isArray(v.players)||v.players.length!==summary.playerCount)return invalid()
  const ids=new Set<string>(),numbers=new Set<number>()
  const players=v.players.map((p:any):TeamPlayer=>{
    if(!object(p)||typeof p.id!=='string'||!/^p_[a-f0-9]{32}$/.test(p.id)||ids.has(p.id)||typeof p.name!=='string'||!p.name.trim()
      ||!Number.isInteger(p.number)||p.number<1||p.number>99||numbers.has(p.number)||!playerPositions.some(o=>o.value===p.position))return invalid()
    const gender=p.gender??'unspecified',birthDate=p.birthDate??'',idNumber=p.idNumber??'',photoUrl=p.photoUrl??''
    if(!['male','female','unspecified'].includes(gender)||typeof birthDate!=='string'||birthDate!==''&&!/^\d{4}-\d{2}-\d{2}$/.test(birthDate)||typeof idNumber!=='string'||idNumber.length>18||typeof photoUrl!=='string'||photoUrl!==''&&!safeBadgeUrl(photoUrl))return invalid()
    ids.add(p.id);numbers.add(p.number);return {id:p.id,name:p.name,number:p.number,position:p.position,gender,birthDate,idNumber,photoUrl}
  })
  return {...summary,leaderNickname:v.leaderNickname,players}
}
export function parseOwnedTeam(v:unknown):OwnedTeam {
  const team=parseManagedTeam(v)
  if(!object(v)||v.leaderName!==undefined&&typeof v.leaderName!=='string')return invalid()
  return {...team,leaderName:v.leaderName??''}
}
export function parseTeamPage(v:unknown):{teams:TeamSummary[];nextCursor:string|null}{
 if(!object(v)||v.ok!==true||!Array.isArray(v.teams)||v.teams.length>20||v.nextCursor!==null&&(typeof v.nextCursor!=='string'||!/^t_[a-f0-9]{64}$/.test(v.nextCursor)))return invalid()
 const teams=v.teams.map(parseTeamSummary)
 if(new Set(teams.map(t=>t.id)).size!==teams.length)return invalid()
 return {teams,nextCursor:v.nextCursor}
}
// Request identifiers are for retry deduplication, never for identity or authorization.
export function teamRequestId(){return Array.from({length:32},()=>Math.floor(Math.random()*16).toString(16)).join('')}
