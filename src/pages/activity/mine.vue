<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import AppShell from '@/components/AppShell.vue'
import AppIcon from '@/components/AppIcon.vue'
import { useUserProfile } from '@/composables/useUserProfile'
import { getMyActivityRegistrations } from '@/services/activity-registrations'
import { activityDate, activityDetailUrl } from '@/domain/activity'
import { registrationLabels, type MyActivityRegistration } from '@/domain/activity-registration'

const { profile, supported, login, loading, error: loginError } = useUserProfile()
const rows = ref<MyActivityRegistration[]>([]), cursor = ref<string | null>(null)
const busy = ref(false), error = ref('')
let generation = 0
async function load(more = false) {
  const request = ++generation
  if (!more) { rows.value = []; cursor.value = null }
  busy.value = Boolean(supported && profile.value)
  error.value = ''
  if (!busy.value) return
  try {
    const page = await getMyActivityRegistrations(more ? cursor.value || undefined : undefined)
    if (request !== generation) return
    rows.value = more ? [...rows.value, ...page.registrations] : page.registrations
    cursor.value = page.nextCursor
  } catch (e) {
    if (request === generation) {
      error.value = e instanceof Error ? e.message : '暂时无法读取报名记录。'
      cursor.value = null
    }
  } finally { if (request === generation) busy.value = false }
}
function back() { uni.navigateBack({ fail: () => uni.reLaunch({ url: '/pages/index/index?tab=profile' }) }) }
function detail(activityId: string) { uni.navigateTo({ url: activityDetailUrl(activityId) }) }
function browse() { uni.navigateTo({ url: '/pages/activity/index' }) }
watch(() => profile.value?.id, () => { void load() })
onShow(() => { void load() })
onUnmounted(() => { generation++ })
</script>

<template>
  <AppShell detail live>
    <view class="inner-page">
      <button class="ui-button breadcrumb" @click="back"><AppIcon name="back" :size="15" />返回个人中心</button>
      <text class="page-title">我的活动</text>
      <view v-if="!supported" class="empty-state">请在微信小程序查看活动报名。</view>
      <view v-else-if="!profile" class="empty-state">
        <button class="ui-button primary-button" :disabled="loading" @click="login">{{loading?'正在登录…':'微信登录'}}</button>
        <text v-if="loginError" role="alert">{{loginError}}</text>
      </view>
      <view v-else class="my-activities">
        <view v-for="row in rows" :key="row.id" class="panel activity-entry">
          <view class="entry-heading"><text class="h3">{{row.title}}</text><text class="entry-status">{{registrationLabels[row.status]}}</text></view>
          <text v-if="row.startAt" class="muted">活动开始 {{activityDate(row.startAt)}}</text>
          <text class="muted">报名于 {{activityDate(row.registeredAt)}}</text>
          <text v-if="row.checkedInAt" class="muted">签到于 {{activityDate(row.checkedInAt)}}</text>
          <text v-if="row.cancelledAt" class="muted">取消于 {{activityDate(row.cancelledAt)}}</text>
          <button v-if="row.visible" class="ui-button outline-button" @click="detail(row.activityId)">{{row.status==='registered'?'查看报名和活动码':'查看活动详情'}}</button>
        </view>
        <text v-if="busy" class="muted" role="status">正在读取报名记录…</text>
        <template v-else-if="error"><text role="alert">{{error}}</text><button class="ui-button outline-button" @click="load()">刷新记录</button></template>
        <button v-else-if="cursor" class="ui-button outline-button" @click="load(true)">加载更多</button>
        <view v-else-if="!rows.length" class="empty-state"><text>暂无活动报名记录</text><button class="ui-button outline-button" @click="browse">浏览活动</button></view>
      </view>
    </view>
  </AppShell>
</template>

<style scoped>
.my-activities { display:grid; gap:14px; max-width:760px; }
.activity-entry { display:grid; gap:8px; padding:16px; min-width:0; }
.entry-heading { display:flex; justify-content:space-between; align-items:baseline; gap:10px; }
.entry-heading .h3 { min-width:0; overflow-wrap:anywhere; }
.entry-status { color:var(--green); font-size:13px; white-space:nowrap; }
.activity-entry .ui-button { justify-self:start; }
</style>
