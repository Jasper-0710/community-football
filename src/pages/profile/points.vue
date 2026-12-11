<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import AppShell from '@/components/AppShell.vue'
import AppIcon from '@/components/AppIcon.vue'
import { useUserProfile } from '@/composables/useUserProfile'
import { getMyPoints } from '@/services/points'
import { activityDate } from '@/domain/activity'
import { pointsKindLabel, type PointsEntry } from '@/domain/points'

const { profile, supported, login, loading, error: loginError } = useUserProfile()
const rows = ref<PointsEntry[]>([]), balance = ref<number | null>(null), cursor = ref<string | null>(null)
const busy = ref(false), error = ref('')
let generation = 0, sequence = 0
async function load(more = false) {
  if (more && (busy.value || !cursor.value)) return
  const request = ++generation
  if (!more) { rows.value = []; balance.value = null; cursor.value = null }
  busy.value = Boolean(supported && profile.value)
  error.value = ''
  if (!busy.value) return
  try {
    const page = await getMyPoints(more ? cursor.value || undefined : undefined)
    if (request !== generation) return
    if (more && page.sequence !== sequence) { await load(); return }
    balance.value = page.balance; sequence = page.sequence
    rows.value = more ? [...rows.value, ...page.entries] : page.entries
    cursor.value = page.nextCursor
  } catch (failure) {
    if (request !== generation) return
    cursor.value = null
    error.value = failure instanceof Error ? failure.message : '暂时无法读取积分。'
  } finally { if (request === generation) busy.value = false }
}
function back() { uni.navigateBack({ fail: () => uni.reLaunch({ url: '/pages/index/index?tab=profile' }) }) }
function rewards(tab: 'exchange' | 'draw' | 'orders') { uni.navigateTo({ url: `/pages/profile/rewards?tab=${tab}` }) }
watch(() => profile.value?.id, () => { void load() }, { flush: 'sync' })
onShow(() => { if (!busy.value) void load() })
onUnmounted(() => { generation++ })
</script>

<template>
  <AppShell detail live>
    <view class="inner-page">
      <button class="ui-button breadcrumb" @click="back"><AppIcon name="back" :size="15" />返回个人中心</button>
      <text class="page-title">我的积分</text>
      <view v-if="!supported" class="empty-state">请在微信小程序查看积分。</view>
      <view v-else-if="!profile" class="empty-state">
        <button class="ui-button primary-button" :disabled="loading" @click="login">{{ loading ? '正在登录…' : '微信登录' }}</button>
        <text v-if="loginError" role="alert">{{ loginError }}</text>
      </view>
      <view v-else class="points-content">
        <view class="panel points-total"><text>当前积分</text><text class="points-total-value">{{ balance ?? '—' }} <text class="muted points-unit">分</text></text></view>
        <view class="points-heading">
          <button class="ui-button outline-button" @click="rewards('exchange')">礼品兑换</button>
          <button class="ui-button outline-button" @click="rewards('draw')">积分抽奖</button>
          <button class="ui-button outline-button" @click="rewards('orders')">领取记录</button>
        </view>
        <view class="points-heading"><text class="section-title">积分流水</text><button class="ui-button outline-button" :disabled="busy" @click="load()">刷新</button></view>
        <view v-for="row in rows" :key="row.id" class="panel points-entry">
          <view class="points-entry-top"><text class="h3">{{ pointsKindLabel[row.kind] }}</text><text :class="row.delta > 0 ? 'points-plus' : 'points-minus'">{{ row.delta > 0 ? '+' : '' }}{{ row.delta }} 分</text></view>
          <text>{{ row.reason }}</text>
          <text v-if="row.activityTitle" class="muted">{{ row.activityTitle }}</text>
          <view class="points-entry-meta"><text>{{ activityDate(row.createdAt) }}</text><text>变动后 {{ row.balance }} 分</text></view>
        </view>
        <text v-if="busy" class="muted" role="status">正在读取积分…</text>
        <text v-else-if="error" role="alert">{{ error }}</text>
        <button v-else-if="cursor" class="ui-button outline-button" @click="load(true)">加载更多流水</button>
        <view v-else-if="!rows.length" class="empty-state">暂无积分流水</view>
      </view>
    </view>
  </AppShell>
</template>

<style scoped>
.points-content { display:grid; gap:12px; max-width:760px; }
.points-total,.points-entry { display:grid; gap:8px; min-width:0; padding:16px; overflow-wrap:anywhere; }
.points-total-value { font-size:28px; font-weight:700; font-variant-numeric:tabular-nums; }
.points-unit { font-size:14px; font-weight:400; }
.points-heading,.points-entry-top,.points-entry-meta { display:flex; justify-content:space-between; align-items:baseline; gap:8px; flex-wrap:wrap; }
.points-entry-meta { color:var(--muted); font-size:13px; }
.points-plus,.points-minus { font-weight:700; white-space:nowrap; }
.points-plus { color:var(--green); }
.points-minus { color:var(--danger, #a43f32); }
</style>
