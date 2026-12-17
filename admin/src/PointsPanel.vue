<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { createAdminAuth } from './auth'
import { MAX_POINTS_ADJUSTMENT, type AdminPointsEntry, type PointsAdjustment, type PointsTarget } from '../../src/domain/points'
import { activityDate } from '../../src/domain/activity'

const props = defineProps<{ auth: ReturnType<typeof createAdminAuth>; target: PointsTarget; name: string }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>(), rows = ref<AdminPointsEntry[]>([]), cursor = ref<string | null>(null)
const balance = ref<number | null>(null), busy = ref(false), error = ref(''), notice = ref('')
const direction = ref<'grant' | 'deduct'>('grant'), amount = ref(''), reason = ref('')
const pending = ref<PointsAdjustment | null>(null)
let sequence = 0, epoch = 0, resolvedUser = ''
const targetKey = 'userId' in props.target ? props.target.userId : `${props.target.activityId}.${props.target.registrationId}`
const storageKey = `community-football.points.pending.v1:${props.auth.account.value?.admin.username}:${targetKey}`
const requestId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, '0')).join('')
const message = (failure: unknown) => failure instanceof Error ? failure.message : '积分服务暂不可用。'

function remember(adjustment: PointsAdjustment | null) {
  pending.value = adjustment
  try {
    if (adjustment) sessionStorage.setItem(storageKey, JSON.stringify(adjustment))
    else sessionStorage.removeItem(storageKey)
  } catch { /* Current dialog can still retry if tab storage is unavailable. */ }
}
async function load(more = false) {
  if (busy.value) return
  busy.value = true; error.value = ''
  if (!more) { balance.value = null; rows.value = []; cursor.value = null }
  try {
    const page = await props.auth.authorized((api, token) => api.points(token, props.target, more ? cursor.value || undefined : undefined))
    if (more && (sequence !== page.sequence || epoch !== page.epoch || resolvedUser !== page.userId)) {
      balance.value = null; rows.value = []; cursor.value = null
      error.value = '积分记录已变化，请刷新后继续。'
      return
    }
    balance.value = page.balance; sequence = page.sequence; epoch = page.epoch; resolvedUser = page.userId
    rows.value = more ? [...rows.value, ...page.entries] : page.entries
    cursor.value = page.nextCursor
  } catch (failure) {
    balance.value = null; cursor.value = null; error.value = message(failure)
  } finally { busy.value = false }
}
async function send(adjustment: PointsAdjustment) {
  if (busy.value) return
  remember(adjustment)
  busy.value = true; error.value = ''; notice.value = ''
  let refresh = false
  try {
    const { entry } = await props.auth.authorized((api, token) => api.adjustPoints(token, adjustment))
    remember(null); amount.value = ''; reason.value = ''
    notice.value = `调整已入账：${entry.delta > 0 ? '+' : ''}${entry.delta} 分。`
    refresh = true
  } catch (failure) {
    error.value = message(failure)
    const code = failure && typeof failure === 'object' && 'code' in failure ? String(failure.code) : ''
    if (['INVALID_ARGUMENT', 'CONFIRMATION_REQUIRED', 'INSUFFICIENT_POINTS', 'POINTS_LIMIT', 'NOT_FOUND', 'CONFLICT'].includes(code)) {
      remember(null); balance.value = null; cursor.value = null
    } else error.value += ' 请重试本次请求以核对结果。'
  } finally { busy.value = false }
  if (refresh) await load()
}
function confirmAdjustment() {
  if (busy.value || balance.value === null || pending.value) return
  error.value = ''; notice.value = ''
  const points = Number(amount.value)
  const explanation = reason.value.trim()
  if (!/^\d+$/.test(amount.value) || !Number.isSafeInteger(points) || points < 1 || points > MAX_POINTS_ADJUSTMENT || !explanation) {
    error.value = '请输入 1 到 1,000,000 之间的整数，并填写调整原因。'; return
  }
  const delta = direction.value === 'grant' ? points : -points
  if (balance.value + delta < 0) { error.value = '积分余额不足，无法扣减。'; return }
  if (!window.confirm(`确认给「${props.name}」${delta > 0 ? '发放' : '扣减'} ${points} 分？\n原因：${explanation}\n调整后余额：${balance.value + delta} 分`)) return
  void send({ ...props.target, delta, reason: explanation, expectedSequence: sequence, epoch, confirmed: true, requestId: requestId() })
}
function close() { if (!busy.value) dialog.value?.close() }
onMounted(() => {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey) || 'null') as PointsAdjustment | null
    if (saved && /^[a-f0-9]{32}$/.test(saved.requestId) && saved.confirmed === true
      && ('userId' in props.target ? 'userId' in saved && saved.userId === props.target.userId
        : 'registrationId' in saved && saved.registrationId === props.target.registrationId && saved.activityId === props.target.activityId)) pending.value = saved
  } catch { /* A malformed saved request is ignored. */ }
  dialog.value?.showModal()
  void load()
})
</script>

<template>
  <dialog ref="dialog" class="points-dialog" aria-labelledby="points-heading" @cancel.prevent="close" @close="emit('close')">
    <div class="points-heading">
      <div><h2 id="points-heading">积分管理</h2><p>{{ name }}</p></div>
      <button class="secondary-button" :disabled="busy" autofocus @click="close">关闭</button>
    </div>
    <div class="points-balance"><span>当前余额</span><strong>{{ balance ?? '—' }} 分</strong></div>
    <p v-if="notice" class="notice success" role="status">{{ notice }}</p>
    <p v-if="error" class="notice" role="alert">{{ error }}</p>
    <div v-if="pending" class="points-pending">
      <span>待确认入账结果：{{ pending.delta > 0 ? '+' : '' }}{{ pending.delta }} 分 · {{ pending.reason }}</span>
      <button class="primary-button" :disabled="busy" @click="send(pending)">重试同一请求</button>
    </div>
    <form v-else class="points-form" @submit.prevent="confirmAdjustment">
      <label>调整方式<select v-model="direction" :disabled="busy" aria-label="调整方式"><option value="grant">发放积分</option><option value="deduct">扣减积分</option></select></label>
      <label>积分数<input v-model="amount" inputmode="numeric" maxlength="7" :disabled="busy" required /></label>
      <label class="points-reason">调整原因<textarea v-model="reason" rows="2" maxlength="200" :disabled="busy" required /></label>
      <button class="primary-button" :disabled="busy || balance === null" type="submit">确认调整</button>
    </form>
    <div class="points-heading points-history"><h3>积分流水</h3><button class="secondary-button" :disabled="busy" @click="load()">刷新积分</button></div>
    <p v-if="busy" class="muted" role="status">正在处理积分…</p>
    <p v-else-if="balance !== null && !rows.length" class="muted">暂无积分流水。</p>
    <div v-if="rows.length" class="points-table-wrap">
      <table>
        <thead><tr><th>变动时间</th><th>变动</th><th>余额</th><th>原因 / 活动</th><th>操作人</th></tr></thead>
        <tbody><tr v-for="row in rows" :key="row.id">
          <td>{{ activityDate(row.createdAt) }}</td><td :class="row.delta > 0 ? 'points-grant' : 'points-deduct'">{{ row.delta > 0 ? '+' : '' }}{{ row.delta }}</td>
          <td>{{ row.balance }}</td><td><span>{{ row.reason }}</span><small v-if="row.activityTitle">{{ row.activityTitle }}</small><details><summary>请求标识</summary><code>{{ row.requestId }}</code></details></td><td>{{ row.operator }}</td>
        </tr></tbody>
      </table>
    </div>
    <button v-if="cursor" class="secondary-button" :disabled="busy" @click="load(true)">加载更多流水</button>
  </dialog>
</template>

<style scoped>
.points-dialog { width:min(calc(100% - 28px), 760px); max-height:calc(100dvh - 28px); padding:20px; border:1px solid #cbd6c8; border-radius:8px; color:#223b2b; overflow:auto; }
.points-dialog::backdrop { background:rgb(22 35 25 / 42%); }
.points-dialog[open] { display:grid; gap:14px; }
.points-heading, .points-balance { display:flex; align-items:center; justify-content:space-between; gap:12px; }
.points-heading :is(h2,h3,p), .points-dialog > p { margin:0; overflow-wrap:anywhere; }
.points-heading p { margin-top:4px; color:#566859; }
.points-heading button { flex:none; }
.points-balance { padding:10px 0; border-block:1px solid #e1e8de; }
.points-balance strong { font-size:21px; overflow-wrap:anywhere; }
.points-form { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); align-items:start; gap:10px 12px; }
.points-form label { display:grid; gap:8px; min-width:0; margin:0; }
.points-form input { width:100%; min-width:0; padding:8px 14px; border:1px solid #b8cabc; border-radius:10px; font:inherit; }
.points-reason, .points-form button { grid-column:1 / -1; }
.points-dialog > button, .points-form button { justify-self:start; }
.points-pending { display:flex; align-items:center; flex-wrap:wrap; gap:8px; overflow-wrap:anywhere; }
.points-table-wrap { max-width:100%; overflow:auto; }
.points-dialog table { width:100%; min-width:520px; border-collapse:collapse; text-align:left; font-size:14px; }
.points-dialog :is(th,td) { padding:8px; border-bottom:1px solid #e1e8de; vertical-align:top; overflow-wrap:anywhere; }
.points-dialog th { background:#f4f6f1; white-space:nowrap; }
.points-dialog td:first-child { white-space:nowrap; }
.points-dialog td small, .points-dialog details { display:block; margin-top:3px; color:#566859; }
.points-grant { color:#1c633d; font-weight:600; }
.points-deduct { color:#9a3725; font-weight:600; }
@media(max-width:440px) { .points-dialog { padding:14px; }.points-form { grid-template-columns:minmax(0,1fr); } }
</style>
