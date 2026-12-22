<script setup lang="ts">
declare const wx:any
import { computed, ref, reactive, watch, nextTick } from 'vue'
import { onShow, onUnload } from '@dcloudio/uni-app'
import AppShell from '@/components/AppShell.vue'
import AppIcon from '@/components/AppIcon.vue'
import TeamBadgeEditor from '@/components/TeamBadgeEditor.vue'
import { useUserProfile } from '@/composables/useUserProfile'
import { teamDistricts,playerPositions,positionLabel,teamRequestId,type OwnedTeam,type TeamPlayer,type PlayerPosition } from '@/domain/team'
import {getMyTeam,createMyTeam,updateMyTeam,saveTeamPlayer,removeTeamPlayer,checkTeamDissolution,dissolveMyTeam} from '@/services/teams'
const {profile,supported,loading:profileLoading,error:profileError,login}=useUserProfile()
const team=ref<OwnedTeam|null>(null),ready=ref(false),loading=ref(false),saving=ref(false),error=ref(''),notice=ref('')
const editingTeam=ref(false),editingPlayer=ref(false),playerId=ref(''),createRequest=ref(''),writeUncertain=ref(false)
const badgeLocked=ref(false),badgeFailed=ref(false)
const working=computed(()=>saving.value||badgeLocked.value)
const dissolving=ref(false),confirmName=ref('')
const playerValidationAttempted=ref(false)
let generation=0,visible=true
const emptyTeamForm=()=>({name:'',district:'',description:'',contactPhone:'',leaderName:''})
const form=reactive(emptyTeamForm())
const player=reactive({name:'',number:'',position:'' as PlayerPosition|'',gender:'unspecified' as 'male'|'female'|'unspecified',birthDate:'',idNumber:'',photoUrl:'',photoPath:'',photoData:'',photoMime:'' as 'image/jpeg'|'image/png'|'',removePhoto:false})
const districtIndex=computed(()=>Math.max(0,teamDistricts.indexOf(form.district)))
const positionIndex=computed(()=>Math.max(0,playerPositions.findIndex(p=>p.value===player.position)))
const isNew=computed(()=>!team.value)
const playerErrors=computed(()=>{
 if(!playerValidationAttempted.value)return {name:'',number:'',position:''}
 const number=Number(player.number)
 const duplicate=team.value?.players.find(p=>p.id!==playerId.value&&p.number===number)
 return {
  name:player.name.trim()?'':'请填写球员姓名。',
  number:!/^\d{1,2}$/.test(player.number)||number<1||number>99?'球衣号码须为1–99的整数。':duplicate?`${number}号球衣号码已被${duplicate.name}使用，请换一个号码。`:'',
  position:player.position?'':'请选择球员位置。',
 }
})
const confirmationMatches=computed(()=>!!team.value&&confirmName.value.trim()===team.value.name)
const dissolutionHint=computed(()=>writeUncertain.value?'请先重新读取球队，核对最新状态。':saving.value?'正在处理，请稍候。':!confirmName.value.trim()?'请输入上方完整队名，包含中间的空格和标点。':confirmationMatches.value?'队名已核对一致，可以确认解散。':'队名尚未匹配，请核对中间的空格和标点；也可以复制上方队名后粘贴。')
function feedback(title:string){uni.showToast({title,icon:'none',duration:2500})}
function success(text:string,title=text){notice.value=text;feedback(title)}
function inputConfirmation(event:unknown){
 const input=event as {detail?:{value?:unknown};target?:{value?:unknown}}
 const value=input.detail?.value??input.target?.value
 if(typeof value==='string')confirmName.value=value
}
function copyTeamName(){if(team.value)uni.setClipboardData({data:team.value.name,fail:()=>feedback('复制失败，请手动输入队名')})}
const message=(e:unknown)=>e instanceof Error?e.message:'操作失败，请重试。'
async function reloadBadge(){badgeLocked.value=false;await load();if(ready.value)success('球队队徽已重新读取。')}
async function load(){
 if(!profile.value||saving.value||badgeLocked.value||loading.value)return
 const current=++generation;loading.value=true;error.value='';notice.value='';ready.value=false;team.value=null;editingTeam.value=false;editingPlayer.value=false
 dissolving.value=false;confirmName.value=''
 try{const value=await getMyTeam();if(current!==generation||!visible)return;team.value=value;badgeFailed.value=false;ready.value=true;writeUncertain.value=false}
 catch(e){if(current===generation&&visible)error.value=message(e)}finally{if(current===generation)loading.value=false}
}
function clearPrivateState(){
 generation++;loading.value=false;saving.value=false;team.value=null;ready.value=false;error.value='';notice.value=''
 editingTeam.value=false;editingPlayer.value=false;playerId.value='';createRequest.value='';writeUncertain.value=false
 badgeLocked.value=false;badgeFailed.value=false;dissolving.value=false;confirmName.value='';playerValidationAttempted.value=false
 Object.assign(form,emptyTeamForm());Object.assign(player,{name:'',number:'',position:'',gender:'unspecified',birthDate:'',idNumber:'',photoUrl:'',photoPath:'',photoData:'',photoMime:'',removePhoto:false})
}
watch(()=>profile.value?.id,id=>{clearPrivateState();if(id&&visible)void load()},{flush:'sync'})
onShow(()=>{visible=true;if(profile.value&&!editingTeam.value&&!editingPlayer.value&&!dissolving.value&&!working.value)void load()})
onUnload(()=>{visible=false;clearPrivateState()})
function back(){uni.navigateBack({fail:()=>uni.reLaunch({url:'/pages/index/index?tab=profile'})})}
function profilePage(){uni.reLaunch({url:'/pages/index/index?tab=profile'})}
function startTeam(){
 if(working.value||writeUncertain.value||dissolving.value)return
 if(!profile.value?.nickname.trim()){notice.value='请先在个人中心填写昵称，再创建球队。';return}
 Object.assign(form,team.value?{name:team.value.name,district:team.value.district,description:team.value.description,contactPhone:team.value.contactPhone,leaderName:team.value.leaderName}:emptyTeamForm())
 if(!team.value)createRequest.value=teamRequestId()
 editingTeam.value=true;editingPlayer.value=false;playerValidationAttempted.value=false;error.value='';notice.value=''
}
function startPlayer(p?:TeamPlayer){
 if(working.value||writeUncertain.value||dissolving.value)return
 playerId.value=p?.id||'p_'+teamRequestId();Object.assign(player,{name:p?.name||'',number:p?String(p.number):'',position:p?.position||'',gender:p?.gender||'unspecified',birthDate:p?.birthDate||'',idNumber:p?.idNumber||'',photoUrl:p?.photoUrl||'',photoPath:'',photoData:'',photoMime:'',removePhoto:false})
 editingPlayer.value=true;editingTeam.value=false;playerValidationAttempted.value=false;error.value='';notice.value=''
}
function failure(e:unknown){error.value=message(e);writeUncertain.value=['SERVICE_UNAVAILABLE','INVALID_RESPONSE','CONFLICT','ALREADY_EXISTS','NOT_FOUND'].includes((e as {code?:string})?.code||'');feedback('操作未完成，请查看页面提示')}
async function saveTeam(){
 if(working.value||writeUncertain.value)return
 if(!form.name.trim()||!form.district||!form.contactPhone.trim()){error.value='请填写队名、所属区和领队联系电话。';feedback('请填写球队必填资料');return}
 const current=generation;saving.value=true;error.value='';notice.value=''
 try{const created=!team.value;const value=team.value?await updateMyTeam(team.value.version,{...form}):await createMyTeam(createRequest.value,{...form});if(current!==generation||!visible)return;team.value=value;editingTeam.value=false;success(created?'球队创建成功，你已成为领队。接下来添加球员名单。':'球队资料已保存。',created?'球队创建成功':'球队资料已保存')}catch(e){if(current===generation&&visible)failure(e)}finally{if(current===generation)saving.value=false}
}
async function choosePlayerPhoto(){
 if(working.value||writeUncertain.value)return
 const current=generation,editingId=playerId.value
 // #ifdef MP-WEIXIN
 try{
  const chosen=await new Promise<any>((resolve,reject)=>wx.chooseImage({count:1,sizeType:['compressed'],sourceType:['album','camera'],success:resolve,fail:reject}))
  const path=chosen.tempFilePaths?.[0]||chosen.tempFiles?.[0]?.path
  if(!path)throw new Error('未选择照片。')
  const info=await new Promise<any>((resolve,reject)=>wx.getImageInfo({src:path,success:resolve,fail:reject}))
  const sizeOf=async(filePath:string)=>await new Promise<number>((resolve,reject)=>wx.getFileSystemManager().getFileInfo({filePath,success:(r:any)=>resolve(r.size),fail:reject}))
  let previewPath=path,size=await sizeOf(path),edge=Math.max(Number(info.width)||0,Number(info.height)||0)
  for(const [target,quality] of [[512,80],[384,65],[256,45]]){
   if(size<=64*1024&&edge<=512)break
   const ratio=Math.min(1,target/edge)
   previewPath=await new Promise<string>((resolve,reject)=>wx.compressImage({src:path,compressedWidth:Math.max(1,Math.round(info.width*ratio)),compressedHeight:Math.max(1,Math.round(info.height*ratio)),quality,success:(r:any)=>resolve(r.tempFilePath),fail:reject}))
   size=await sizeOf(previewPath);edge=Math.min(edge,target)
  }
  if(size>64*1024)throw new Error('照片压缩后超过64KB，请换一张较小的照片。')
  const data=await new Promise<string>((resolve,reject)=>wx.getFileSystemManager().readFile({filePath:previewPath,encoding:'base64',success:(r:any)=>resolve(r.data),fail:()=>reject(new Error('照片读取失败，请重试。'))}))
  const type=String(info.type||'').toLowerCase()
  const mime=data.startsWith('/9j/')?'image/jpeg':data.startsWith('iVBORw0KGgo')?'image/png':type==='png'?'image/png':type==='jpg'||type==='jpeg'?'image/jpeg':''
  if(!mime)throw new Error('照片格式不支持，仅支持JPG或PNG图片。')
  if(current!==generation||!visible||!editingPlayer.value||editingId!==playerId.value)return
  player.photoPath=previewPath;player.photoData=data;player.photoMime=mime;player.removePhoto=false
 }catch(e){if(current===generation&&visible&&!String((e as any)?.errMsg||'').includes('cancel'))error.value=message(e)}
 // #endif
 // #ifndef MP-WEIXIN
 error.value='请在微信小程序中选择球员照片。'
 // #endif
}
function clearPlayerPhoto(){if(working.value||writeUncertain.value)return;player.photoPath='';player.photoData='';player.photoMime='';player.photoUrl='';player.removePhoto=true}
function revealPlayerValidationError(){
 // #ifdef H5
 void nextTick(()=>{
  const firstError=document.querySelector('.team-player-editor .team-field-error')
  if(firstError)firstError.scrollIntoView({block:'start',inline:'nearest'})
 })
 // #endif
}
async function savePlayer(){
 if(!team.value||working.value||writeUncertain.value)return
 playerValidationAttempted.value=true;error.value='';revealPlayerValidationError()
 if(Object.values(playerErrors.value).some(Boolean)||!player.position){feedback('请检查球员姓名、号码和位置');return}
 const current=generation;saving.value=true;error.value='';notice.value=''
 try{const value=await saveTeamPlayer(team.value.version,playerId.value,{name:player.name,number:Number(player.number),position:player.position,gender:player.gender,birthDate:player.birthDate,idNumber:player.idNumber,...(player.photoData?{photoData:player.photoData,photoMime:player.photoMime as 'image/jpeg'|'image/png'}:{}),removePhoto:player.removePhoto});if(current!==generation||!visible)return;team.value=value;editingPlayer.value=false;playerValidationAttempted.value=false;success('球员名单已保存。')}catch(e){if(current===generation&&visible)failure(e)}finally{if(current===generation)saving.value=false}
}
async function remove(p:TeamPlayer){
 if(!team.value||working.value||writeUncertain.value||dissolving.value)return
 const current=generation
 const choice=await new Promise<boolean>(resolve=>uni.showModal({title:'移出当前名单',content:`确定将 ${p.name}（${p.number}号）移出球队名单吗？`,confirmText:'移出名单',confirmColor:'#963a29',success:r=>resolve(r.confirm),fail:()=>resolve(false)}))
 if(current!==generation||!visible)return
 if(!choice){feedback('已取消移出');return}
 if(!team.value||saving.value||!visible)return
 saving.value=true;error.value='';notice.value=''
 try{const value=await removeTeamPlayer(team.value.version,p.id);if(current!==generation||!visible)return;team.value=value;success('球员已移出当前名单。')}catch(e){if(current===generation&&visible)failure(e)}finally{if(current===generation)saving.value=false}
}
async function startDissolution(){
 if(!team.value||working.value||writeUncertain.value)return
 const current=generation;saving.value=true;error.value='';notice.value=''
 try{await checkTeamDissolution(team.value.version);if(current!==generation||!visible)return;confirmName.value='';dissolving.value=true}
 catch(e){if(current===generation&&visible)failure(e)}finally{if(current===generation)saving.value=false}
}
async function dissolve(){
 if(!team.value||working.value||writeUncertain.value||!confirmationMatches.value)return
 const current=generation;saving.value=true;error.value='';notice.value=''
 try{await dissolveMyTeam(team.value.version,confirmName.value.trim());if(current!==generation||!visible)return;team.value=null;dissolving.value=false;confirmName.value='';editingTeam.value=false;editingPlayer.value=false;createRequest.value='';success('球队已解散，历史档案已保留。你现在可以重新创建球队。','球队已解散，可以重新建队')}
 catch(e){if(current===generation&&visible)failure(e)}finally{if(current===generation)saving.value=false}
}
</script>
<template>
<AppShell active="profile" detail live><view class="inner-page manage-team-page">
 <view class="section-heading"><button class="ui-button text-button" @click="back">← 返回个人中心</button><button v-if="profile" class="ui-button text-button" :disabled="working||loading" @click="load">重新读取</button></view>
 <view class="team-page-heading"><text class="eyebrow">MY TEAM</text><text class="page-title">我的球队</text><text class="page-description">管理球队资料与球员名单，让每次上场都有准备。</text></view>
 <view v-if="!profile" class="panel team-login-state"><AppIcon name="users" :size="42" tone="green"/><text class="h2">登录后，管理你的球队</text><text class="muted">建队成功后自动成为领队，每人可管理一支球队。</text><text v-if="!supported" class="info-note">请在微信小程序中登录并管理球队。</text><text v-if="profileError" class="team-message error" role="alert">{{ profileError }}</text><button v-if="supported" class="ui-button primary-button" :disabled="profileLoading" :loading="profileLoading" @click="login">{{ profileLoading?'正在登录…':'微信登录' }}</button></view>
 <template v-else>
 <text v-if="error&&!editingTeam&&!editingPlayer&&!dissolving" class="team-message error" role="alert">{{ error }}</text><text v-if="notice" class="team-message success" role="status">{{ notice }}</text>
 <view v-if="writeUncertain" class="info-note"><text>请先重新读取云端资料，确认最新结果后再继续操作。重新读取将收起当前未保存的表单。</text><button class="ui-button outline-button" :disabled="working" @click="load">重新读取球队</button></view>
 <view v-if="loading" class="panel competition-empty"><text>正在读取球队资料…</text></view>
 <view v-else-if="!ready" class="panel competition-empty"><text class="h3">暂时无法读取球队</text><button class="ui-button outline-button" @click="load">重新加载球队</button></view>
 <template v-else>
 <view v-if="!team&&!editingTeam" class="panel team-create-card"><view class="team-default-crest"><AppIcon name="ball" :size="36" tone="green"/></view><text class="h2">从一支球队开始</text><text class="muted">填写球队资料，成为领队，邀请你的队友一起上场。</text><view class="team-start-steps"><text>01 填写球队资料</text><text>02 添加球员名单</text><text>03 准备赛事报名</text></view><button v-if="profile.nickname" class="ui-button primary-button" @click="startTeam">创建我的球队</button><button v-else class="ui-button primary-button" @click="profilePage">先完善个人昵称</button><text class="small-text muted">每人管理一支球队，创建后可继续修改资料。</text></view>
 <view v-if="team&&!editingTeam" class="panel owned-team-card">
  <view class="owned-team-heading"><view class="team-default-crest"><image v-if="team.badgeUrl&&!badgeFailed" :src="team.badgeUrl" mode="aspectFit" aria-label="球队队徽" @error="badgeFailed=true"/><text v-else>{{ team.name.slice(0,1) }}</text></view><view class="owned-team-copy"><text class="team-district-tag">{{ team.district }} · 我的球队</text><text class="team-title">{{ team.name }}</text><text class="muted">你是球队领队 · {{ team.playerCount }} 名球员</text></view></view>
  <view class="team-contact"><text class="fact-label">领队真实姓名</text><text>{{ team.leaderName || '未填写' }}</text></view>
  <view class="team-contact"><text class="fact-label">领队联系电话</text><text>{{ team.contactPhone }}</text></view><view class="team-introduction"><text class="h3">球队介绍</text><text>{{ team.description||'暂未填写球队介绍，可在编辑资料中补充。' }}</text></view>
  <view class="team-card-footer"><text class="muted small-text">{{ team.hasBadge?'已保存球队队徽，可在下方更换。':'当前使用默认队徽，可在下方设置。' }}</text><button class="ui-button outline-button" :disabled="working||writeUncertain||dissolving" @click="startTeam">编辑球队资料</button></view>
 </view>
 <TeamBadgeEditor v-if="team&&!editingTeam&&!editingPlayer&&!dissolving" :key="`${team.id}:${team.version}`" :team="team" :disabled="saving||writeUncertain||loading" @locked="badgeLocked=$event" @saved="reloadBadge"/>
 <view v-if="editingTeam" class="panel team-edit-panel">
  <view class="section-heading"><view><text class="h2">{{ isNew?'创建球队':'编辑球队资料' }}</text><text class="section-subtitle">带 * 的内容为必填项</text></view><button class="ui-button text-button" :disabled="working" @click="editingTeam=false">取消</button></view>
  <view class="team-form-section"><text class="h3">球队资料</text><text class="team-form-description">队名与所属区用于识别球队，介绍可稍后补充。</text>
   <label class="team-field-label" for="team-name">球队名称 *</label><input id="team-name" class="team-input" v-model="form.name" :disabled="working" maxlength="40" placeholder="请输入队名，最多40个字" aria-label="球队名称"/>
   <text class="team-field-label">所属区 *</text><picker :range="teamDistricts" :value="districtIndex" :disabled="working" @change="form.district=teamDistricts[Number($event.detail.value)]"><view class="team-picker-input" :class="{placeholder:!form.district}" role="button" aria-label="选择球队所属区"><text>{{ form.district||'请选择上海所属区' }}</text><AppIcon name="down" :size="18"/></view></picker>
   <label class="team-field-label" for="team-description">球队介绍 <text class="muted">选填</text></label><textarea id="team-description" class="team-textarea" v-model="form.description" :disabled="working" maxlength="500" placeholder="介绍球队故事、特点或训练安排" aria-label="球队介绍"/><text class="team-field-count">{{ Array.from(form.description).length }}/500</text>
  </view>
  <view class="team-form-section"><text class="h3">领队资料</text><text class="team-form-description">姓名用于填写赛事报名，不在公开球队主页展示。</text><label class="team-field-label" for="team-leader-name">真实姓名（选填）</label><input id="team-leader-name" class="team-input" v-model="form.leaderName" :disabled="working" type="text" maxlength="30" placeholder="请输入领队真实姓名" aria-label="领队真实姓名"/><label class="team-field-label" for="team-phone">联系电话 *</label><input id="team-phone" class="team-input" v-model="form.contactPhone" :disabled="working" type="text" maxlength="30" placeholder="手机号或含区号的联系电话" aria-label="领队联系电话"/></view>
  <view class="info-note"><text>球队创建后，可在“球队队徽”中选择图片并保存。{{ isNew?'创建成功后，你将自动成为球队领队。':'' }}</text></view>
  <text v-if="error" class="team-message error team-inline-message" role="alert">{{ error }}</text>
  <button class="ui-button primary-button team-save-button" :disabled="working||writeUncertain" :loading="saving" @click="saveTeam">{{ saving?'正在保存…':isNew?'创建球队并成为领队':'保存球队资料' }}</button>
 </view>
 <view v-if="team" class="panel team-roster-panel">
  <view class="section-heading"><view><text class="h2">球员名单 <text class="roster-count">{{ team.playerCount }}</text></text><text class="section-subtitle">维护姓名、号码和场上位置</text></view><button v-if="!editingPlayer" class="ui-button outline-button" :disabled="working||editingTeam||dissolving||writeUncertain" @click="startPlayer()">添加球员</button></view>
  <view v-if="editingPlayer" class="team-player-editor">
   <view class="section-heading"><text class="h3">{{ team.players.some(p=>p.id===playerId)?'编辑球员':'添加球员' }}</text><button class="ui-button text-button" :disabled="working" @click="editingPlayer=false">取消</button></view>
   <label class="team-field-label" for="player-name">球员姓名 *</label><input id="player-name" class="team-input" :class="{'has-error':playerErrors.name}" v-model="player.name" :disabled="working" maxlength="30" placeholder="请输入球员姓名" aria-label="球员姓名" :aria-invalid="!!playerErrors.name"/><text v-if="playerErrors.name" class="team-field-error" role="alert">{{ playerErrors.name }}</text>
   <view class="player-form-grid"><view><label class="team-field-label" for="player-number">球衣号码 *</label><input id="player-number" class="team-input" :class="{'has-error':playerErrors.number}" v-model="player.number" :disabled="working" type="number" maxlength="2" placeholder="1–99" aria-label="球衣号码" :aria-invalid="!!playerErrors.number"/><text v-if="playerErrors.number" class="team-field-error" role="alert">{{ playerErrors.number }}</text></view><view><text class="team-field-label">位置 *</text><picker :range="playerPositions.map(p=>p.label)" :value="positionIndex" :disabled="working" @change="player.position=playerPositions[Number($event.detail.value)].value"><view class="team-picker-input" :class="{'has-error':playerErrors.position}" role="button" aria-label="选择球员位置"><text>{{ player.position?positionLabel(player.position):'请选择' }}</text><AppIcon name="down" :size="16"/></view></picker><text v-if="playerErrors.position" class="team-field-error" role="alert">{{ playerErrors.position }}</text></view></view>
   <view class="player-form-grid"><view><text class="team-field-label">性别</text><picker :range="['未填写','男','女']" :value="player.gender==='male'?1:player.gender==='female'?2:0" :disabled="working" @change="player.gender=['unspecified','male','female'][Number($event.detail.value)] as 'unspecified'|'male'|'female'"><view class="team-picker-input"><text>{{ player.gender==='male'?'男':player.gender==='female'?'女':'未填写' }}</text><AppIcon name="down" :size="16"/></view></picker></view><view><text class="team-field-label">出生日期</text><picker mode="date" :value="player.birthDate||'2000-01-01'" :disabled="working" @change="player.birthDate=$event.detail.value"><view class="team-picker-input"><text>{{ player.birthDate||'请选择日期' }}</text><AppIcon name="calendar" :size="16"/></view></picker></view></view>
   <label class="team-field-label" for="player-id-number">身份证号码 <text class="muted">选填，仅领队和后台授权人员可查看</text></label><input id="player-id-number" class="team-input" v-model="player.idNumber" :disabled="working" maxlength="18" placeholder="请输入18位身份证号码" aria-label="身份证号码"/>
   <text class="team-field-label">个人照片 <text class="muted">JPG/PNG，压缩后不超过64KB</text></text><view class="player-photo-editor"><image v-if="player.photoPath||player.photoUrl&&!player.removePhoto" class="player-photo-preview" :src="player.photoPath||player.photoUrl" mode="aspectFill"/><view v-else class="player-photo-placeholder">暂无照片</view><button class="ui-button outline-button" :disabled="working" @click="choosePlayerPhoto">选择照片</button><button v-if="player.photoUrl||player.photoPath" class="ui-button text-button remove-player" :disabled="working" @click="clearPlayerPhoto">移除照片</button></view>
   <text class="team-form-description">同一支球队的球衣号码不能重复。身份证与照片只用于报名和参赛证，不会显示在公开球队档案。</text><button class="ui-button primary-button team-save-button" :disabled="working||writeUncertain" :loading="saving" @click="savePlayer">{{ saving?'正在保存…':'保存球员' }}</button><text v-if="error" class="team-message error team-inline-message" role="alert">{{ error }}</text>
  </view>
  <view v-if="!team.players.length&&!editingPlayer" class="team-roster-empty"><AppIcon name="users" :size="36" tone="muted"/><text class="h3">先添加第一名球员</text><text class="muted">名单和球员资料将用于赛事报名与参赛证。</text></view>
  <view v-for="p in team.players" :key="p.id" class="managed-player-row"><view class="managed-player-avatar"><image v-if="p.photoUrl" :src="p.photoUrl" mode="aspectFill" :alt="p.name+'的个人照片'"/><text v-else class="managed-player-number">{{ p.number }}</text></view><view class="managed-player-copy"><text class="h3">{{ p.name }}</text><text class="muted">{{ positionLabel(p.position) }}<text v-if="p.birthDate"> · {{ p.birthDate }}</text></text></view><view class="managed-player-actions"><button class="ui-button text-button" :disabled="working||editingTeam||editingPlayer||dissolving||writeUncertain" :aria-label="'编辑球员'+p.name" @click="startPlayer(p)">编辑</button><button class="ui-button text-button remove-player" :disabled="working||editingTeam||editingPlayer||dissolving||writeUncertain" :aria-label="'移出球员'+p.name" @click="remove(p)">移出</button></view></view>
 </view>
 <view v-if="team" class="info-note">球队资料与名单已保存到当前微信账号。身份证和个人照片仅限本人领队及后台授权人员查看。</view>
 <view v-if="team&&!editingTeam&&!editingPlayer" class="panel team-dissolve-panel">
  <text class="h3">球队管理</text>
  <text class="team-form-description">解散后可重新建队，原球队资料与球员名单保留在后台档案中。有关联报名、赛程或成绩的球队暂不能解散。</text>
  <template v-if="dissolving">
   <view class="team-dissolve-confirm"><text class="h3">确认解散这支球队？</text><text>解散后不能继续编辑或恢复原球队，请输入完整队名确认：</text><view class="team-confirm-name-row"><text class="team-confirm-name" selectable>{{ team.name }}</text><button class="ui-button text-button" @click="copyTeamName">复制队名</button></view>
   <label class="team-field-label" for="dissolve-team-name">确认球队名称</label><input id="dissolve-team-name" class="team-input" :value="confirmName" @input="inputConfirmation" @blur="inputConfirmation" @confirm="inputConfirmation" :disabled="working" maxlength="100" confirm-type="done" placeholder="请输入或粘贴上方完整队名" aria-label="确认球队名称"/>
   <text class="team-confirm-hint" :class="{matched:confirmationMatches}" role="status">{{ dissolutionHint }}</text><text class="team-form-description">首尾空格会忽略，中间文字、空格和标点需一致。</text><text v-if="error" class="team-message error team-inline-message" role="alert">{{ error }}</text>
   <view class="team-dissolve-actions"><button class="ui-button outline-button" :disabled="working" @click="dissolving=false;confirmName=''">暂不解散</button><button class="ui-button team-danger-button" :disabled="working||writeUncertain||!confirmationMatches" :loading="saving" @click="dissolve">确认解散球队</button></view></view>
  </template>
  <button v-else class="ui-button outline-button team-dissolve-start" :disabled="working||writeUncertain" :loading="saving" @click="startDissolution">解散球队</button>
 </view>
 </template></template>
</view></AppShell>
</template>
