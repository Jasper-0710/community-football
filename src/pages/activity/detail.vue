<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import { onLoad, onShow, onShareAppMessage } from '@dcloudio/uni-app'
import { getPublicActivity } from '@/services/activities'
import { useRecoveryRefresh } from '@/services/public-data'
import { activityDate, activityDetailUrl, activityPhaseLabels, type Activity } from '@/domain/activity'
import AppShell from '@/components/AppShell.vue'
import AppIcon from '@/components/AppIcon.vue'
const id=ref(''),activity=ref<Activity|null>(null),busy=ref(false),error=ref(''),failed=ref<number[]>([])
let generation=0
async function load(){const serial=++generation;activity.value=null;busy.value=true;error.value='';failed.value=[];try{const a=await getPublicActivity(id.value);if(serial===generation)activity.value=a}catch(e){if(serial===generation)error.value=e instanceof Error?e.message:'活动暂不可用。'}finally{if(serial===generation)busy.value=false}}
function back(){uni.navigateBack({fail:()=>uni.redirectTo({url:'/pages/activity/index'})})}
onLoad(query=>{id.value=query?.id||''});onShow(()=>{void load()});onUnmounted(()=>{generation++});useRecoveryRefresh(()=>load())
onShareAppMessage(()=>({title:activity.value?.title||'社区活动',path:activityDetailUrl(id.value),...(activity.value?.coverUrl?{imageUrl:activity.value.coverUrl}:{})}))
</script>
<template><AppShell detail live>
  <view v-if="activity" class="activity-detail"><button role="button" tabindex="0" hover-class="none" class="ui-button breadcrumb" @click="back"><AppIcon name="back" :size="15"/>返回活动</button>
    <view class="activity-detail-hero"><image v-if="activity.coverUrl&&!failed.includes(-1)" :src="activity.coverUrl" mode="aspectFill" class="activity-detail-cover" @error="failed.push(-1)"/><view class="activity-detail-heading"><view class="activity-detail-tags"><text v-if="activity.category">{{activity.category}}</text><text>{{activityPhaseLabels[activity.phase]}}</text></view><text class="activity-detail-title">{{activity.title}}</text><text v-if="activity.summary" class="activity-detail-summary">{{activity.summary}}</text></view></view>
    <view class="activity-detail-layout"><view class="panel activity-detail-main"><view class="activity-detail-section-title"><text class="h2">活动介绍</text><view/></view><view v-for="(b,i) in activity.body" :key="i" class="activity-body-block"><text v-if="b.type==='text'" class="activity-body-text">{{b.text}}</text><template v-else><image v-if="!failed.includes(i)" :src="b.url" mode="widthFix" class="activity-body-image" @error="failed.push(i)"/><text v-else class="muted">图片暂时无法加载</text><text v-if="b.caption" class="activity-image-caption">{{b.caption}}</text></template></view></view>
      <view class="panel activity-detail-info"><text class="h3">相聚信息</text><view><text class="activity-info-label">活动时间 · 北京时间</text><text>{{activityDate(activity.startAt)}}<text class="activity-date-separator">至</text>{{activityDate(activity.endAt)}}</text></view><view><text class="activity-info-label">活动地点</text><text>{{activity.location}}</text></view><view><text class="activity-info-label">主理人／主办方</text><text>{{activity.organizer}}</text></view><view v-if="activity.registrationStartAt&&activity.registrationEndAt"><text class="activity-info-label">报名时间 · 北京时间</text><text>{{activityDate(activity.registrationStartAt)}}<text class="activity-date-separator">至</text>{{activityDate(activity.registrationEndAt)}}</text></view><view class="activity-registration-note"><AppIcon name="info" tone="green" :size="17"/><text>本页提供活动介绍，线上报名暂未开放。</text></view></view>
    </view>
    <view v-if="failed.length" class="panel empty-state"><text>部分图片暂时无法显示</text><button role="button" tabindex="0" class="ui-button outline-button" :disabled="busy" @click="load">重新加载活动图片</button></view>
  </view>
  <view v-else class="empty-state"><text>{{busy?'正在读取活动…':error||'活动暂不可用'}}</text><button v-if="error" role="button" tabindex="0" class="ui-button outline-button" :disabled="busy" @click="load">重新加载活动</button><button role="button" tabindex="0" class="ui-button text-button" @click="back">返回活动列表</button></view>
</AppShell></template>
<style scoped>
.activity-detail { padding:24px 0 48px; }
.activity-detail-hero { margin:24px 0 32px; border-radius:14px; overflow:hidden; background:var(--white); border:1px solid var(--line); }
.activity-detail-cover { display:block; width:100%; height:380px; }
.activity-detail-heading { padding:32px 40px; }
.activity-detail-tags { display:flex; gap:12px; flex-wrap:wrap; color:var(--green); font-size:12px; margin-bottom:16px; }
.activity-detail-tags text { background:var(--surface-soft); border-radius:4px; padding:5px 9px; }
.activity-detail-title { display:block; font-size:34px; line-height:1.5; font-weight:600; overflow-wrap:anywhere; }
.activity-detail-summary { display:block; margin-top:16px; color:var(--muted); line-height:1.9; font-size:15px; white-space:pre-wrap; overflow-wrap:anywhere; }
.activity-detail-layout { display:grid; grid-template-columns:minmax(0,1fr) 300px; gap:24px; align-items:start; }
.activity-detail-main { min-width:0; padding:32px 40px; }
.activity-detail-section-title { display:flex; align-items:center; gap:18px; margin-bottom:28px; }.activity-detail-section-title > view { height:1px; background:var(--line); flex:1; }
.activity-body-block { margin:0 0 24px; overflow-wrap:anywhere; }.activity-body-block:last-child { margin-bottom:0; }
.activity-body-text { font-size:15px; line-height:2; white-space:pre-wrap; }.activity-body-image { display:block; width:100%; border-radius:8px; }.activity-image-caption { display:block; margin-top:10px; color:var(--muted); font-size:12px; line-height:1.8; }
.activity-detail-info { padding:26px; display:flex; flex-direction:column; gap:24px; min-width:0; font-size:13px; line-height:1.8; overflow-wrap:anywhere; }.activity-info-label { display:block; color:var(--muted); font-size:11px; margin-bottom:6px; }.activity-date-separator { display:block; color:var(--muted); font-size:11px; }
.activity-registration-note { padding-top:20px; border-top:1px solid var(--line); display:flex; align-items:flex-start; gap:8px; color:var(--muted); font-size:12px; }.activity-registration-note text { flex:1; min-width:0; }
@media(max-width:800px) { .activity-detail-layout { grid-template-columns:minmax(0,1fr); } .activity-detail-cover { height:260px; } .activity-detail-heading,.activity-detail-main { padding:24px; }.activity-detail-title { font-size:26px; } .activity-detail-info { order:-1; } }
@media(max-width:480px) { .activity-detail-cover { height:200px; }.activity-detail-heading,.activity-detail-main { padding:22px 20px; }.activity-detail-title { font-size:24px; } }
</style>
