<script setup lang="ts">
declare const wx:any
import {computed,getCurrentInstance,nextTick,ref,watch} from 'vue'
import {onLoad,onShow,onHide,onUnload} from '@dcloudio/uni-app'
import AppShell from '@/components/AppShell.vue'
import {useUserProfile} from '@/composables/useUserProfile'
import {getMyRegistration} from '@/services/registrations'
import type {RegistrationDetail} from '@/domain/registration'

const {profile}=useUserProfile()
const owner=getCurrentInstance()?.proxy
const record=ref<RegistrationDetail|null>(null),loading=ref(false),saving=ref(false),drawing=ref(false),renderReady=ref(false),error=ref(''),playerIndex=ref(0)
const canvasWidth=ref(300),canvasHeight=computed(()=>canvasWidth.value*1.4)
const supportsAlbum=ref(false)
// #ifdef MP-WEIXIN
supportsAlbum.value=true
// #endif
const player=computed(()=>record.value?.players[playerIndex.value]||null)
const working=computed(()=>loading.value||saving.value||drawing.value)
const position=(value:string)=>value==='goalkeeper'?'门将':value==='defender'?'后卫':value==='midfielder'?'中场':'前锋'
let id='',selectedPlayerId='',generation=0,visible=true
function reset(){generation++;record.value=null;loading.value=false;saving.value=false;drawing.value=false;renderReady.value=false;error.value=''}
function current(token:number){return token===generation&&!!profile.value}
function back(){uni.navigateBack({fail:()=>uni.reLaunch({url:'/pages/index/index?tab=tournament'})})}
onLoad(query=>{id=typeof query?.id==='string'?query.id:'';selectedPlayerId=typeof query?.playerId==='string'?query.playerId:''})
watch(()=>profile.value?.id,()=>{reset();if(profile.value&&visible)void load()},{flush:'sync'})
onShow(()=>{visible=true;if(profile.value&&!working.value)void load()})
onHide(()=>{visible=false;if(!saving.value)reset()})
onUnload(()=>{visible=false;reset()})
function approved(value:RegistrationDetail){if(value.status!=='approved'||!value.players.length)throw new Error('仅已通过且包含球员名单的报名可以生成参赛证。')}
async function load(){
 if(!profile.value||working.value)return
 if(!id){error.value='报名标识无效，请返回报名详情。';return}
 const token=++generation;loading.value=true;record.value=null;renderReady.value=false;error.value=''
 try{
  const result=await getMyRegistration(id);if(!current(token)||!visible)return
  approved(result.registration);record.value=result.registration
  const index=selectedPlayerId?record.value.players.findIndex(item=>item.id===selectedPlayerId):-1
  playerIndex.value=index>=0?index:0
  if(supportsAlbum.value)await draw(token)
 }catch(e){if(current(token)&&visible)error.value=e instanceof Error?e.message:'参赛证读取失败，请重试。'}finally{if(current(token))loading.value=false}
}
async function choosePlayer(event:{detail:{value:string|number}}){
 if(working.value)return
 const index=Number(event.detail.value)
 if(!Number.isSafeInteger(index)||!record.value?.players[index])return
 playerIndex.value=index;selectedPlayerId=player.value!.id;error.value=''
 if(!supportsAlbum.value)return
 const token=generation
 try{await draw(token)}catch(e){if(current(token))error.value=e instanceof Error?e.message:'参赛证生成失败，请重试。'}
}
function imagePath(photoUrl:string){
 // #ifdef MP-WEIXIN
 return new Promise<string>((resolve,reject)=>wx.downloadFile({url:photoUrl,success:(result:any)=>result.statusCode===200?resolve(result.tempFilePath):reject(new Error('球员照片读取失败，请重新读取后再试。')),fail:()=>reject(new Error('球员照片读取失败，请重新读取后再试。'))}))
 // #endif
 // #ifndef MP-WEIXIN
 return Promise.reject(new Error('请在微信小程序中生成参赛证。'))
 // #endif
}
function roundRect(ctx:any,x:number,y:number,w:number,h:number,r:number){ctx.beginPath();ctx.moveTo(x+r,y);ctx.lineTo(x+w-r,y);ctx.arcTo(x+w,y,x+w,y+r,r);ctx.lineTo(x+w,y+h-r);ctx.arcTo(x+w,y+h,x+w-r,y+h,r);ctx.lineTo(x+r,y+h);ctx.arcTo(x,y+h,x,y+h-r,r);ctx.lineTo(x,y+r);ctx.arcTo(x,y,x+r,y,r);ctx.closePath()}
function fit(ctx:any,value:string,maxWidth:number){
 const chars=Array.from(value);let text=chars.join('')
 while(chars.length&&ctx.measureText(text).width>maxWidth){chars.pop();text=chars.join('')+'…'}
 return text
}
async function draw(token:number){
 const data=player.value,pass=record.value
 if(!data||!pass||!owner)throw new Error('参赛证画布暂不可用，请重新读取。')
 drawing.value=true;renderReady.value=false
 try{
  await nextTick()
  const width=await new Promise<number>((resolve,reject)=>uni.createSelectorQuery().in(owner).select('.registration-card-canvas-container').boundingClientRect((rect:any)=>rect?.width>0?resolve(rect.width):reject(new Error('画布尺寸读取失败，请重新读取。'))).exec())
  if(!current(token))return
  canvasWidth.value=width;await nextTick()
  const photoPath=data.photoUrl?await imagePath(data.photoUrl):''
  if(!current(token)||player.value?.id!==data.id)return
  const ctx=uni.createCanvasContext('registration-player-card',owner)
  ctx.scale(width/750,width/750)
  ctx.setFillStyle('#f6f8f2');ctx.fillRect(0,0,750,1050)
  ctx.setFillStyle('#17674c');roundRect(ctx,28,28,694,994,32);ctx.fill()
  ctx.setFillStyle('#ffffff');roundRect(ctx,42,42,666,966,24);ctx.fill()
  ctx.setFillStyle('#17674c');ctx.setFontSize(26);ctx.fillText('NEIGHBORHOOD FOOTBALL',74,105)
  ctx.setFontSize(46);ctx.fillText('球员参赛证',74,174)
  ctx.setFillStyle('#607264');ctx.setFontSize(22);ctx.fillText(fit(ctx,pass.competitionName,600),74,222)
  if(photoPath)ctx.drawImage(photoPath,74,278,236,300)
  else{ctx.setFillStyle('#e8efe7');ctx.fillRect(74,278,236,300);ctx.setFillStyle('#17674c');ctx.setFontSize(72);ctx.fillText(String(data.number),160,446)}
  ctx.setFillStyle('#203d2d');ctx.setFontSize(40);ctx.fillText(fit(ctx,data.name,310),350,338)
  ctx.setFillStyle('#17674c');ctx.setFontSize(30);ctx.fillText(`${data.number} 号`,350,394)
  ctx.setFillStyle('#536357');ctx.setFontSize(24);ctx.fillText(`${position(data.position)} · ${data.age}岁`,350,448)
  ctx.setFontSize(22);ctx.fillText(`${data.gender==='male'?'男':data.gender==='female'?'女':'未填写性别'} · ${data.birthDate}`,350,496)
  ctx.setFillStyle('#203d2d');ctx.setFontSize(30);ctx.fillText(fit(ctx,pass.teamName,600),74,654)
  ctx.setFillStyle('#536357');ctx.setFontSize(23);ctx.fillText(fit(ctx,`参赛项目：${pass.project}`,600),74,710)
  ctx.fillText(`身份证：${data.idNumber?`${data.idNumber.slice(0,3)}***********${data.idNumber.slice(-4)}`:'未填写'}`,74,758)
  ctx.fillText('报名审核：已通过',74,806)
  ctx.setStrokeStyle('#dbe5dc');ctx.setLineWidth(2);ctx.beginPath();ctx.moveTo(74,872);ctx.lineTo(676,872);ctx.stroke()
  ctx.setFillStyle('#17674c');ctx.setFontSize(22);ctx.fillText('请凭此证件参加本赛事活动',74,924)
  ctx.setFillStyle('#859187');ctx.setFontSize(18);ctx.fillText('个人资料仅用于赛事身份核验',74,962)
  await new Promise<void>(resolve=>ctx.draw(false,resolve))
  if(current(token)&&player.value?.id===data.id)renderReady.value=true
 }finally{if(current(token))drawing.value=false}
}
async function save(){
 if(!supportsAlbum.value||!player.value||working.value||!renderReady.value||!owner)return
 const token=generation,playerId=player.value.id
 saving.value=true;error.value=''
 try{
  // Approval may have been revoked after the preview was opened.
  const fresh=await getMyRegistration(id);if(!current(token))return
  approved(fresh.registration)
  const index=fresh.registration.players.findIndex(p=>p.id===playerId)
  if(index<0)throw new Error('报名名单已变化，请重新读取后选择球员。')
  record.value=fresh.registration;playerIndex.value=index
  await draw(token);if(!current(token)||!renderReady.value)return
  const path=await new Promise<string>((resolve,reject)=>uni.canvasToTempFilePath({canvasId:'registration-player-card',x:0,y:0,width:canvasWidth.value,height:canvasHeight.value,destWidth:1125,destHeight:1575,success:r=>resolve(r.tempFilePath),fail:()=>reject(new Error('参赛证图片生成失败，请重试。'))},owner))
  if(!current(token))return
  await new Promise<void>((resolve,reject)=>uni.saveImageToPhotosAlbum({filePath:path,success:()=>resolve(),fail:(e:any)=>reject(new Error(/auth|deny|denied/i.test(String(e?.errMsg||''))?'请在微信小程序设置中允许保存图片到相册，再重试。':'保存到相册失败，请重试。'))}))
  if(current(token))uni.showToast({title:'参赛证已保存到相册',icon:'success'})
 }catch(e){if(current(token)){renderReady.value=false;error.value=e instanceof Error?e.message:'保存失败，请重试。';record.value=null}}
 finally{if(current(token))saving.value=false}
}
</script>

<template><AppShell active="tournament" detail live><view class="inner-page registration-page registration-card-page">
 <view class="section-heading"><button class="ui-button text-button" :disabled="saving" @click="back">← 返回报名</button><button class="ui-button text-button" :disabled="working" @click="load">重新读取</button></view>
 <view class="registration-heading"><text class="eyebrow">已通过报名</text><text class="page-title">球员参赛证</text><text class="page-description">领队本人可为已通过审核的参赛名单生成证件图片。</text></view>
 <view v-if="!profile" class="panel registration-empty">请先在微信小程序中登录领队账号，再从报名详情打开参赛证。</view>
 <view v-if="loading" class="panel registration-empty">正在读取参赛名单…</view><view v-if="error" class="team-message error" role="alert">{{ error }}</view>
 <template v-if="record&&player"><view class="panel registration-card-info"><text class="h3">{{ record.competitionName }} · {{ record.teamName }}</text><text class="muted">报名项目：{{ record.project }} · 共 {{ record.players.length }} 名球员</text><picker v-if="record.players.length>1" :disabled="working" :range="record.players.map(p=>`${p.name} · ${p.number}号`)" :value="playerIndex" @change="choosePlayer"><view class="team-picker-input"><text>{{ player.name }} · {{ player.number }}号</text><text>切换球员　⌄</text></view></picker></view>
  <view v-if="supportsAlbum" class="registration-card-canvas-container"><canvas canvas-id="registration-player-card" class="registration-player-card-canvas" :style="{width:canvasWidth+'px',height:canvasHeight+'px'}" aria-label="球员参赛证图片"/></view>
  <view v-else class="panel registration-card-preview"><text class="h2">{{ player.name }} · {{ player.number }}号</text><image v-if="player.photoUrl" class="registration-player-photo" :src="player.photoUrl" mode="aspectFill"/><text>{{ position(player.position) }} · {{ player.age }}岁</text><text class="info-note">请在微信小程序中保存图片，或由管理员在后台打印／另存参赛证 PDF。</text></view>
  <button v-if="supportsAlbum" class="ui-button primary-button" :disabled="working||!renderReady" :loading="saving||drawing" @click="save">保存参赛证图片</button>
 </template>
</view></AppShell></template>

<style scoped>
.registration-card-page{display:grid;gap:18px}.registration-card-info,.registration-card-preview{display:flex;flex-direction:column;gap:10px}.registration-card-canvas-container{width:100%;max-width:536px;margin:0 auto}.registration-player-card-canvas{display:block;background:#f6f8f2;border-radius:16px;box-shadow:0 10px 30px #163d271c}
</style>
