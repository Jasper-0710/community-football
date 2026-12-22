<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { onLoad, onShow } from '@dcloudio/uni-app'
import AppShell from '@/components/AppShell.vue'
import AppIcon from '@/components/AppIcon.vue'
import { useUserProfile } from '@/composables/useUserProfile'
import { activityDate } from '@/domain/activity'
import { availabilityLabels, definiteRewardError, isRewardPurchase, orderLabels, rewardLabels, rewardPercent, rewardRequestId, type Reward, type RewardKind, type RewardOrder, type RewardPurchase } from '@/domain/rewards'
import { getMyRewardOrders, getRewardCatalog, spendMyPoints } from '@/services/rewards'
import { getMyPoints } from '@/services/points'

type Tab = RewardKind | 'orders'
const tabs:Tab[] = ['exchange','draw','orders']
const { profile, supported, login, loading, error:loginError } = useUserProfile()
const tab = ref<Tab>('exchange'), catalog = ref<Reward[]>([]), orders = ref<RewardOrder[]>([]), balance = ref<number|null>(null)
const busy = ref(false), sending = ref(false), error = ref(''), notice = ref(''), cursor = ref<string|null>(null), pending = ref<RewardPurchase|null>(null)
const imageFailures = ref(new Set<string>())
const key = computed(() => profile.value?.id ? `points-purchase:${import.meta.env.VITE_WECHAT_CLOUD_ENV_ID || 'default'}:${profile.value.id}` : '')
let generation = 0, epoch = -1
const explain = (e:unknown) => e instanceof Error ? e.message : '积分服务暂不可用，请重试。'
function readPending() {
  pending.value = null
  try { if (key.value) { const v=uni.getStorageSync(key.value); if (isRewardPurchase(v)) pending.value=v } } catch { /* Storage may be unavailable on this device. */ }
}
async function load(more=false) {
  if (!supported || !profile.value || more && (!cursor.value || busy.value)) return
  const request = ++generation, selected = tab.value, position = more ? cursor.value ?? undefined : undefined
  error.value=''; busy.value=true
  if (!more) { catalog.value=[]; orders.value=[]; cursor.value=null; epoch=-1 }
  try {
    const funds = more ? null : getMyPoints().then(p => p.balance, () => null)
    if (selected === 'orders') {
      const page=await getMyRewardOrders(position)
      if (request !== generation) return
      if (more && page.epoch !== epoch) { await load(); return }
      orders.value=more ? [...orders.value,...page.rows] : page.rows
      cursor.value=page.nextCursor; epoch=page.epoch
    } else {
      const page=await getRewardCatalog(selected,position)
      if (request !== generation) return
      if (more && page.epoch !== epoch) { await load(); return }
      catalog.value=more ? [...catalog.value,...page.rows] : page.rows
      cursor.value=page.nextCursor; epoch=page.epoch
    }
    if (funds) { const next=await funds; if (request === generation) balance.value=next }
  } catch (e) { if (request === generation) error.value=explain(e) }
  finally { if (request === generation) busy.value=false }
}
function select(value:Tab) { if (value !== tab.value && !sending.value) { tab.value=value; void load() } }
async function send(fields:RewardPurchase) {
  if (sending.value || !key.value) return
  const storageKey=key.value
  try { uni.setStorageSync(storageKey,fields) } catch { error.value='无法保存本次请求，请检查设备存储后重试。'; return }
  pending.value=fields; sending.value=true; error.value=''; notice.value=''
  try {
    const order=await spendMyPoints(fields)
    try { uni.removeStorageSync(storageKey) } catch { /* Replaying a saved request will return the same order. */ }
    if (storageKey !== key.value) return
    pending.value=null; tab.value='orders'; notice.value=order.status === 'lost' ? '本次未中奖。' : order.prizeName ? `恭喜获得「${order.prizeName}」。` : '兑换成功。'
    await load()
  } catch(e) {
    if (storageKey !== key.value) return
    if (definiteRewardError(e)) {
      try { uni.removeStorageSync(storageKey) } catch { /* A repeated request is safe. */ }
      pending.value=null
      await load()
    }
    error.value=explain(e)
  } finally { sending.value=false }
}
function purchase(reward:Reward) {
  if (busy.value || sending.value || pending.value || epoch < 0 || reward.availability !== 'available') return
  const fields={rewardId:reward.id,expectedVersion:reward.version,epoch,requestId:rewardRequestId()}
  uni.showModal({ title:rewardLabels[reward.kind], content:reward.kind === 'draw' ? `本次使用 ${reward.cost} 积分，未中奖也会扣分。确定参与？` : `使用 ${reward.cost} 积分兑换「${reward.title}」？`,
    success:res => { if (res.confirm && !pending.value) void send(fields) } })
}
function back() { uni.navigateBack({ fail:() => uni.reLaunch({ url:'/pages/index/index?tab=profile' }) }) }
function copyCode(code:string|null) { if (code) uni.setClipboardData({data:code}) }
function imageFailed(key:string) { const next=new Set(imageFailures.value); next.add(key); imageFailures.value=next }
function imageOk(url:string,key:string) { return Boolean(url && !imageFailures.value.has(key)) }
function visiblePrizes(reward:Reward) { return (reward.prizes ?? []).filter(prize => prize.showInFront) }
function validPrizes(reward:Reward) { return (reward.prizes ?? []).filter(prize => prize.odds > 0) }
function showNoPrize(reward:Reward) { const prizes=validPrizes(reward); return prizes.length > 0 && prizes.every(prize => prize.showInFront) }
function noPrize(reward:Reward) { return rewardPercent(10000-validPrizes(reward).reduce((total,p) => total+p.odds,0)) }
onLoad(query => { if (tabs.includes(query?.tab as Tab)) tab.value=query?.tab as Tab })
onShow(() => { if (!sending.value) { readPending(); void load() } })
watch(key, () => { generation++; balance.value=null; catalog.value=[]; orders.value=[]; notice.value=''; readPending(); void load() },{flush:'sync'})
</script>

<template>
  <AppShell detail>
    <view class="inner-page rewards-page">
      <button class="ui-button breadcrumb" @click="back"><AppIcon name="back" :size="15" />返回</button>
      <text class="page-title">积分礼品</text>
      <view v-if="!supported" class="empty-state">请在微信小程序使用积分。</view>
      <view v-else-if="!profile" class="empty-state">
        <button class="ui-button primary-button" :disabled="loading" @click="login">{{ loading ? '正在登录…' : '微信登录' }}</button>
        <text v-if="loginError" role="alert">{{ loginError }}</text>
      </view>
      <template v-else>
        <view class="reward-bar"><text>当前积分 <text class="reward-cost">{{ balance ?? '—' }}</text></text><button class="ui-button outline-button" :disabled="busy || sending" @click="load()">刷新</button></view>
        <view class="reward-tabs"><button v-for="option in tabs" :key="option" class="ui-button" :class="option === tab ? 'primary-button' : 'outline-button'" :disabled="sending" @click="select(option)">{{ option === 'orders' ? '领取记录' : rewardLabels[option] }}</button></view>
        <view v-if="pending" class="panel reward-item"><text role="status">上一次积分操作结果待确认。</text><button class="ui-button outline-button" :disabled="sending" @click="pending && send(pending)">查询上次结果</button></view>
        <text v-if="notice" role="status">{{ notice }}</text><text v-if="error" class="reward-error" role="alert">{{ error }}</text>
        <view v-if="tab !== 'orders'" class="reward-list">
          <view v-for="reward in catalog" :key="reward.id" class="panel reward-item">
            <image v-if="imageOk(reward.imageUrl, `reward-${reward.id}`)" :src="reward.imageUrl" class="reward-image" mode="aspectFill" @error="imageFailed(`reward-${reward.id}`)" /><view v-else-if="reward.imageUrl" class="reward-image reward-image-fallback">图片暂不可用</view>
            <view class="reward-bar"><text class="h3">{{ reward.title }}</text><text class="reward-cost">{{ reward.cost }} 分</text></view>
            <text v-if="reward.description">{{ reward.description }}</text>
            <text class="muted">{{ activityDate(reward.startAt) }} 至 {{ activityDate(reward.endAt) }}</text>
            <text v-if="reward.kind === 'exchange'" class="muted">剩余 {{ reward.stock }} 件</text>
            <template v-else><text class="muted">每人最多 {{ reward.limit }} 次</text><view v-for="prize in visiblePrizes(reward)" :key="prize.id" class="reward-prize"><image v-if="imageOk(prize.imageUrl, `reward-${reward.id}-prize-${prize.id}`)" :src="prize.imageUrl" class="reward-prize-image" mode="aspectFill" @error="imageFailed(`reward-${reward.id}-prize-${prize.id}`)" /><view v-else-if="prize.imageUrl" class="reward-prize-image reward-image-fallback">图片暂不可用</view><view class="reward-bar reward-prize-copy"><text>{{ prize.name }}</text><text>{{ rewardPercent(prize.odds) }}</text></view></view><view v-if="showNoPrize(reward)" class="reward-bar"><text>未中奖</text><text>{{ noPrize(reward) }}</text></view></template>
            <button class="ui-button primary-button" :disabled="reward.availability !== 'available' || !!pending || busy || sending || (balance !== null && balance < reward.cost)" @click="purchase(reward)">{{ reward.availability !== 'available' ? availabilityLabels[reward.availability] : balance !== null && balance < reward.cost ? '积分不足' : reward.kind === 'draw' ? '参与抽奖' : '确认兑换' }}</button>
          </view>
        </view>
        <view v-else class="reward-list">
          <view v-for="order in orders" :key="order.id" class="panel reward-item">
            <view class="reward-bar"><text class="h3">{{ order.prizeName || order.title }}</text><text>{{ orderLabels[order.status] }}</text></view>
            <text class="muted">{{ rewardLabels[order.kind] }} · {{ order.cost }} 分 · {{ activityDate(order.createdAt) }}</text>
            <text v-if="order.cancelReason">撤销原因：{{ order.cancelReason }}</text>
            <view v-if="order.claimCode" class="reward-code"><text selectable>领取凭证：{{ order.claimCode }}</text><button class="ui-button outline-button" @click="copyCode(order.claimCode)">复制</button></view>
          </view>
        </view>
        <text v-if="busy" class="muted" role="status">正在读取…</text>
        <button v-else-if="cursor && !error" class="ui-button outline-button" @click="load(true)">加载更多</button>
        <view v-else-if="!error && !(tab === 'orders' ? orders.length : catalog.length)" class="empty-state">{{ tab === 'orders' ? '暂无领取记录' : '暂无项目' }}</view>
      </template>
    </view>
  </AppShell>
</template>

<style scoped>
.rewards-page,.reward-list,.reward-item { display:grid; gap:12px; min-width:0; }
.rewards-page { max-width:760px; }
.reward-item { padding:16px; overflow-wrap:anywhere; }
.reward-bar,.reward-tabs,.reward-code { display:flex; gap:8px; align-items:center; flex-wrap:wrap; justify-content:space-between; }
.reward-tabs { justify-content:flex-start; }
.reward-cost { color:var(--green);font-weight:700;white-space:nowrap; }
.reward-image { display:block; width:100%; height:168px; border-radius:8px; }
.reward-image-fallback { display:flex; align-items:center; justify-content:center; background:#f0f3ef; color:#708078; }
.reward-prize { display:flex; gap:10px; align-items:center; min-width:0; }
.reward-prize-image { flex:0 0 72px; display:block; width:72px; height:56px; border-radius:6px; }
.reward-prize-copy { flex:1; min-width:0; }
.reward-code text { overflow-wrap:anywhere; min-width:0; }
.reward-error { color:var(--danger,#a43f32); }
</style>
