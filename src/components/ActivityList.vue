<script setup lang="ts">
defineOptions({ options:{virtualHost:true,styleIsolation:'apply-shared'} })
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { listPublicActivities } from '@/services/activities'
import { activityDate, activityDetailUrl, activityPhaseLabels, type Activity, type ActivityFilters } from '@/domain/activity'
import { useRecoveryRefresh } from '@/services/public-data'
import AppIcon from './AppIcon.vue'
const props=defineProps<{compact?:boolean}>()
const rows=ref<Activity[]>([]),busy=ref(false),error=ref(''),cursor=ref<string|null>(null),total=ref(0),failed=ref<string[]>([])
const filters=reactive({query:'',dateFrom:'',dateTo:''}),applied=ref<ActivityFilters>({})
const displayed=computed(()=>props.compact?rows.value.slice(0,3):rows.value)
let generation=0
async function load(more=false) {
  if(busy.value)return
  const serial=++generation;busy.value=true;error.value=''
  if(!more){rows.value=[];cursor.value=null;total.value=0;failed.value=[]}
  try{const page=await listPublicActivities(applied.value,more?cursor.value||undefined:undefined);if(serial===generation){rows.value=more?[...rows.value,...page.activities]:page.activities;cursor.value=page.nextCursor;total.value=page.total}}
  catch(e){if(serial===generation){error.value=e instanceof Error?e.message:'活动暂不可用。';cursor.value=null}}
  finally{if(serial===generation)busy.value=false}
}
function search(){if(busy.value)return;if(filters.dateFrom&&filters.dateTo&&filters.dateFrom>filters.dateTo){error.value='开始日期不能晚于结束日期。';return}applied.value={...(filters.query.trim()?{query:filters.query.trim()}:{}),...(filters.dateFrom?{dateFrom:filters.dateFrom}:{}),...(filters.dateTo?{dateTo:filters.dateTo}:{})};void load()}
function clear(){if(busy.value)return;Object.assign(filters,{query:'',dateFrom:'',dateTo:''});search()}
function open(id:string){uni.navigateTo({url:activityDetailUrl(id)})}
function all(){uni.navigateTo({url:'/pages/activity/index'})}
function chooseDate(field:'dateFrom'|'dateTo',event:{detail:{value:string}}){filters[field]=event.detail.value}
onMounted(()=>{void load()});onUnmounted(()=>{generation++});useRecoveryRefresh(()=>load())
defineExpose({load})
</script>
<template>
  <view class="activity-list" :class="{'activity-list-compact':compact}">
    <view class="section-heading section-heading-box"><view><text class="section-title">社区活动</text><text class="section-subtitle">球场之外，也有值得相聚的时刻</text></view><button v-if="compact" role="button" tabindex="0" hover-class="none" class="ui-button text-button" @click="all">全部活动<AppIcon name="arrow" :size="17"/></button><button v-else role="button" tabindex="0" hover-class="none" class="ui-button text-button" :disabled="busy" @click="load()">刷新活动</button></view>
    <view v-if="!compact" class="panel activity-search">
      <view class="activity-search-name"><text class="activity-filter-label">活动名称</text><input v-model="filters.query" class="activity-search-input" aria-label="活动名称" maxlength="80" placeholder="搜索你感兴趣的活动" confirm-type="search" :disabled="busy" @confirm="search" /></view>
      <view class="activity-date-filters">
        <view class="activity-date-control"><text class="activity-filter-label">活动日期从</text>
          <!-- #ifdef H5 -->
          <input v-model="filters.dateFrom" type="date" class="activity-search-input" aria-label="活动日期从" :disabled="busy" />
          <!-- #endif -->
          <!-- #ifndef H5 -->
          <picker mode="date" :value="filters.dateFrom" :disabled="busy" @change="chooseDate('dateFrom',$event)"><view class="activity-picker">{{filters.dateFrom||'选择开始日期'}}</view></picker>
          <!-- #endif -->
        </view><view class="activity-date-control"><text class="activity-filter-label">活动日期至</text>
          <!-- #ifdef H5 -->
          <input v-model="filters.dateTo" type="date" class="activity-search-input" aria-label="活动日期至" :disabled="busy" />
          <!-- #endif -->
          <!-- #ifndef H5 -->
          <picker mode="date" :value="filters.dateTo" :start="filters.dateFrom||'2000-01-01'" :disabled="busy" @change="chooseDate('dateTo',$event)"><view class="activity-picker">{{filters.dateTo||'选择结束日期'}}</view></picker>
          <!-- #endif -->
        </view></view><view class="activity-search-actions"><button role="button" tabindex="0" class="ui-button primary-button" :disabled="busy" @click="search">查询活动</button><button role="button" tabindex="0" class="ui-button text-button" :disabled="busy" @click="clear">清空</button></view>
    </view>
    <view v-if="error" class="panel empty-state" role="alert"><text>{{error}}</text><button role="button" tabindex="0" class="ui-button outline-button" :disabled="busy" @click="load()">重新加载活动</button></view>
    <view v-if="busy&&!rows.length" class="panel empty-state" role="status"><text>正在加载活动…</text></view>
    <view v-else-if="!rows.length&&!error" class="panel empty-state"><text class="h3">暂无公开活动</text><text class="muted">{{applied.query||applied.dateFrom||applied.dateTo?'没有符合条件的活动，试试调整名称或日期。':'新的相聚正在准备中，活动发布后将在这里展示。'}}</text></view>
    <view v-if="rows.length" class="activity-grid"><button v-for="a in displayed" :key="a.id" hover-class="none" role="button" tabindex="0" class="ui-button panel activity-card" :data-activity-id="a.id" @click="open(a.id)">
      <view class="activity-card-visual"><image v-if="a.coverUrl&&!failed.includes(a.id)" class="activity-card-cover" :src="a.coverUrl" mode="aspectFill" @error="failed.push(a.id)"/><view v-else class="activity-card-fallback"><AppIcon name="ball" tone="green" :size="40"/><text>相聚，为了热爱</text></view><text class="activity-phase" :class="a.phase">{{activityPhaseLabels[a.phase]}}</text></view>
      <view class="activity-card-copy"><text v-if="a.category" class="activity-category">{{a.category}}</text><text class="activity-card-title">{{a.title}}</text><text v-if="a.summary" class="activity-card-summary">{{a.summary}}</text><view class="activity-card-fact"><AppIcon name="calendar" tone="muted" :size="15"/><text>{{activityDate(a.startAt)}} 起</text></view><view class="activity-card-fact"><AppIcon name="pin" tone="muted" :size="15"/><text>{{a.location}}</text></view><view class="activity-card-bottom"><text>了解活动</text><AppIcon name="arrow" tone="green" :size="17"/></view></view>
    </button></view>
    <view v-if="!compact&&rows.length" class="activity-list-footer"><text class="muted small-text">已显示 {{rows.length}} / {{total}} 个活动 · 日期均为北京时间</text><button v-if="cursor" role="button" tabindex="0" class="ui-button outline-button" :disabled="busy" @click="load(true)">{{busy?'正在加载…':'加载更多活动'}}</button></view>
  </view>
</template>
<style scoped>
.activity-list { min-width:0; }
.activity-list-compact { margin:32px 0; }
.section-heading { flex-wrap:wrap; gap:12px; }
.activity-grid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:20px; }
.activity-card { padding:0; overflow:hidden; text-align:left; min-width:0; display:flex; flex-direction:column; }
.activity-card-visual { width:100%; height:180px; position:relative; background:var(--surface-soft); }
.activity-card-cover { display:block; width:100%; height:100%; }
.activity-card-fallback { height:100%; display:flex; flex-direction:column; gap:12px; align-items:center; justify-content:center; color:var(--green); font-size:13px; }
.activity-phase { position:absolute; top:14px; right:14px; padding:5px 10px; background:var(--white); color:var(--green); border-radius:20px; font-size:11px; font-weight:600; }
.activity-phase.ongoing { background:var(--green); color:var(--on-accent,#fff); }
.activity-phase.ended { color:var(--muted); }
.activity-card-copy { padding:22px; display:flex; flex:1; flex-direction:column; gap:10px; min-width:0; }
.activity-category { color:var(--green); font-size:11px; letter-spacing:1px; }
.activity-card-title { font-size:21px; font-weight:600; line-height:1.5; overflow-wrap:anywhere; }
.activity-card-summary { font-size:13px; line-height:1.8; color:var(--muted); overflow:hidden; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; }
.activity-card-fact { display:flex; gap:8px; align-items:flex-start; font-size:12px; line-height:1.6; color:var(--muted); }
.activity-card-fact text { min-width:0; flex:1; overflow-wrap:anywhere; }
.activity-card-bottom { margin-top:auto; padding-top:16px; display:flex; justify-content:space-between; color:var(--green); font-size:12px; border-top:1px solid var(--line); }
.activity-search { padding:20px; margin-bottom:24px; display:flex; gap:16px; flex-wrap:wrap; align-items:flex-end; }
.activity-search-name { flex:1; min-width:180px; }
.activity-filter-label { display:block; margin-bottom:8px; font-size:12px; color:var(--muted); }
.activity-search-input,.activity-picker { display:block; width:100%; box-sizing:border-box; border:1px solid var(--line); border-radius:8px; height:44px; line-height:44px; padding:0 12px; font-size:13px; background:var(--white); color:var(--ink); }
.activity-date-filters { display:flex; gap:12px; min-width:0; }
.activity-date-control { min-width:0; width:158px; }
.activity-search-actions { display:flex; align-items:center; gap:12px; }
.activity-list-footer { margin-top:24px; display:flex; gap:20px; align-items:center; justify-content:space-between; flex-wrap:wrap; }
@media(max-width:900px) { .activity-grid { grid-template-columns:repeat(2,minmax(0,1fr)); } }
@media(max-width:600px) { .activity-grid { grid-template-columns:minmax(0,1fr); gap:16px; } .activity-card-visual { height:190px; } .activity-card-copy { padding:20px; } .activity-search { padding:16px; gap:16px; } .activity-search-name,.activity-date-filters { width:100%; flex:none; } .activity-date-control { width:0; flex:1; } .activity-search-actions { width:100%; } }
</style>
