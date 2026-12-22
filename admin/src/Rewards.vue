<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import type { createAdminAuth } from './auth'
import { activityDate, activityIsoTime, activityLocalTime } from '../../src/domain/activity'
import { availabilityLabels, definiteRewardError, orderLabels, rewardLabels, rewardPercent, rewardRequestId, type Reward, type RewardForm, type RewardKind, type RewardOrder, type RewardStatus, type SaveReward, type SettleReward } from '../../src/domain/rewards'

const props=defineProps<{auth:ReturnType<typeof createAdminAuth>}>()
const tabs=['exchange','draw','orders'] as const
const tab=ref<typeof tabs[number]>('exchange'), rewards=ref<Reward[]>([]), orders=ref<RewardOrder[]>([])
const cursor=ref<string|null>(null), epoch=ref(-1), message=ref(''), error=ref(''), busy=ref(false), editing=ref(false)
const selected=ref<Reward|null>(null), status=ref<RewardStatus|''>(''), kind=ref<RewardKind|''>(''), code=ref(''), cancelReason=ref(''), cancelling=ref<string|null>(null)
const imageFailures=ref(new Set<string>())
const query=ref<{kind?:RewardKind;status?:RewardStatus;code?:string}>({})
const empty=() => ({ title:'',description:'',imageUrl:'',activityCode:'',active:false,cost:10,start:'',end:'',stockChange:0,limit:1,prizes:[] as {name:string;percent:number;stockChange:number;stock:number;imageUrl:string;showInFront:boolean}[] })
const form=reactive(empty())
type Pending = {save:SaveReward} | {settle:SettleReward}
const pending=ref<Pending|null>(null), odds=computed(() => form.prizes.reduce((n,p) => n+Math.round(Number(p.percent)*100),0))
const explain=(e:unknown) => e instanceof Error ? e.message : '积分奖品服务暂不可用。'
function imageFailed(key:string) { const next=new Set(imageFailures.value); next.add(key); imageFailures.value=next }
function imageChanged(key:string) { const next=new Set(imageFailures.value); next.delete(key); imageFailures.value=next }
function imageOk(url:string,key:string) { return Boolean(url && !imageFailures.value.has(key)) }
async function load(more=false) {
  if (busy.value || more && !cursor.value) return
  busy.value=true; error.value=''
  const position=more ? cursor.value ?? undefined : undefined, view=tab.value
  if (!more) { cursor.value=null; rewards.value=[]; orders.value=[]; epoch.value=-1 }
  let reset=false
  try {
    if (view === 'orders') {
      const p=await props.auth.authorized((api,token) => api.rewardOrders(token,query.value,position))
      if (more && p.epoch !== epoch.value) { reset=true; return }
      orders.value=more ? [...orders.value,...p.rows] : p.rows; cursor.value=p.nextCursor; epoch.value=p.epoch
    } else {
      const p=await props.auth.authorized((api,token) => api.rewardCatalog(token,view,position))
      if (more && p.epoch !== epoch.value) { reset=true; return }
      rewards.value=more ? [...rewards.value,...p.rows] : p.rows; cursor.value=p.nextCursor; epoch.value=p.epoch
    }
  } catch(e) { error.value=explain(e) }
  finally { busy.value=false; if (reset) void load() }
}
function select(view:typeof tabs[number]) {
  if (busy.value || pending.value || tab.value === view) return
  tab.value=view; editing.value=false; cancelling.value=null; message.value=''; void load()
}
function open(reward:Reward|null) {
  if (busy.value || pending.value) return
  selected.value=reward; editing.value=true; error.value=''; message.value=''; Object.assign(form,empty())
  if (reward) Object.assign(form,{title:reward.title,description:reward.description,imageUrl:reward.imageUrl,activityCode:reward.activityCode,cost:reward.cost,active:reward.active,
    start:activityLocalTime(reward.startAt),end:activityLocalTime(reward.endAt),limit:reward.limit,prizes:(reward.prizes ?? []).map(p => ({name:p.name,percent:p.odds/100,stockChange:0,stock:p.stock,imageUrl:p.imageUrl,showInFront:p.showInFront}))})
  else if (tab.value === 'draw') addPrize()
}
function addPrize() { if (form.prizes.length < 8) form.prizes.push({name:'',percent:0,stockChange:0,stock:0,imageUrl:'',showInFront:false}) }
async function run(task:Pending) {
  if (busy.value) return
  busy.value=true; error.value=''; message.value=''; pending.value=task
  let refresh=false
  try {
    if ('save' in task) {
      await props.auth.authorized((api,token) => api.saveReward(token,task.save))
      editing.value=false; message.value='积分项目已保存。'
    } else {
      await props.auth.authorized((api,token) => api.settleReward(token,task.settle))
      cancelling.value=null; message.value=task.settle.reason ? '已撤销，积分和库存已退回。' : '领取凭证已核销。'
    }
    pending.value=null; refresh=true
  } catch(e) {
    error.value=explain(e)
    if (definiteRewardError(e)) pending.value=null
  } finally { busy.value=false }
  if (refresh) await load()
}
function save() {
  const mode=tab.value
  if (mode === 'orders' || epoch.value < 0 || pending.value) return
  try {
    const startAt=activityIsoTime(form.start), endAt=activityIsoTime(form.end)
    if (!startAt || !endAt || startAt >= endAt) throw new Error('结束时间必须晚于开始时间。')
    const base={title:form.title.trim(),description:form.description.trim(),imageUrl:form.imageUrl.trim(),activityCode:form.activityCode.trim().toUpperCase(),cost:Number(form.cost),active:form.active,startAt,endAt}
    const data:RewardForm=mode === 'exchange' ? {...base,kind:mode,stockChange:Number(form.stockChange)}
      : {...base,kind:mode,limit:Number(form.limit),prizes:form.prizes.map(p => ({name:p.name.trim(),odds:Math.round(Number(p.percent)*100),stockChange:Number(p.stockChange),imageUrl:p.imageUrl.trim(),showInFront:p.showInFront === true}))}
    const id=rewardRequestId()
    void run({save:{id:selected.value?.id ?? `pw_${id}`,expectedVersion:selected.value?.version ?? 0,epoch:epoch.value,requestId:id,form:data}})
  } catch(e) { error.value=explain(e) }
}
function find() { cancelling.value=null; query.value={...(kind.value ? {kind:kind.value} : {}),...(status.value ? {status:status.value} : {}),...(code.value.trim() ? {code:code.value.trim()} : {})}; void load() }
function settle(row:RewardOrder, cancel=false) {
  if (busy.value || pending.value || epoch.value < 0 || !row.claimCode) return
  const reason=cancelReason.value.trim()
  if (cancel && !reason) { error.value='请填写撤销原因。'; return }
  if (!window.confirm(cancel ? '确定撤销，并退回积分和库存？' : '确认礼品已交付，核销此凭证？')) return
  void run({settle:{code:row.claimCode,epoch:epoch.value,requestId:rewardRequestId(),confirmed:true,...(cancel ? {reason} : {})}})
}
onMounted(() => void load())
</script>

<template>
  <section class="rewards-admin">
    <div class="workspace-heading"><h1>积分奖品</h1><button class="secondary-button" :disabled="busy || !!pending" @click="load()">刷新列表</button></div>
    <nav class="reward-controls" aria-label="积分奖品管理"><button v-for="view in tabs" :key="view" class="secondary-button" :aria-pressed="tab === view" :disabled="busy || !!pending" @click="select(view)">{{ view === 'orders' ? '订单与核销' : rewardLabels[view] }}</button></nav>
    <p v-if="message" class="notice success" role="status">{{ message }}</p><p v-if="error" class="notice" role="alert">{{ error }}</p>
    <div v-if="pending" class="reward-controls"><span>上次操作结果待确认。</span><button class="secondary-button" :disabled="busy" @click="pending && run(pending)">查询上次结果</button></div>
    <template v-if="tab !== 'orders'">
      <button v-if="!editing" class="primary-button" :disabled="busy || !!pending || epoch < 0" @click="open(null)">{{ tab === 'exchange' ? '新增兑换礼品' : '新增抽奖活动' }}</button>
      <form v-else class="reward-editor" @submit.prevent="save">
        <fieldset :disabled="busy || !!pending">
          <legend>{{ selected ? '编辑' : '新增' }}{{ rewardLabels[tab] }}</legend>
          <div class="reward-grid">
            <label>名称<input v-model="form.title" maxlength="100" required /></label><label>所需积分<input v-model.number="form.cost" type="number" min="1" max="1000000" required /></label>
            <label>开始时间（北京时间）<input v-model="form.start" type="datetime-local" required /></label><label>结束时间（北京时间）<input v-model="form.end" type="datetime-local" required /></label>
            <label>图片 HTTPS 地址（选填）<input v-model="form.imageUrl" type="url" maxlength="500" @input="imageChanged('form-image')" /><img v-if="imageOk(form.imageUrl, 'form-image')" class="reward-image-preview" :src="form.imageUrl" alt="奖品图片预览" @error="imageFailed('form-image')" /><span v-if="form.imageUrl && !imageOk(form.imageUrl, 'form-image')" class="field-note error-text">图片加载失败，请检查 HTTPS 地址。</span></label>
            <label>活动编码（字母数字，选填）<input v-model="form.activityCode" maxlength="20" pattern="[A-Za-z0-9]{2,20}" placeholder="例如：WINTER2026" /><span class="field-note">未填写时使用活动 ID 的稳定兜底编码。</span></label>
            <label v-if="tab === 'exchange'">{{ selected ? `库存增减（当前 ${selected.stock} 件）` : '初始库存' }}<input v-model.number="form.stockChange" type="number" :min="selected ? -1000000 : 0" max="1000000" required /></label>
            <label v-else>每人参与上限<input v-model.number="form.limit" type="number" min="1" max="1000" required /></label>
            <label class="reward-check"><input v-model="form.active" type="checkbox" />启用</label>
            <label class="reward-description">说明（选填）<textarea v-model="form.description" maxlength="600" rows="3" /></label>
          </div>
          <template v-if="tab === 'draw'">
            <div v-for="(prize,i) in form.prizes" :key="i" class="reward-grid prize-grid">
              <label>奖项 {{ i+1 }} 名称<input v-model="prize.name" maxlength="80" :readonly="i < (selected?.prizes?.length ?? 0)" required /></label>
              <label>中奖概率（%）<input v-model.number="prize.percent" type="number" min="0" max="100" step="0.01" required /></label>
              <label>库存增减（当前 {{ prize.stock }} 件）<input v-model.number="prize.stockChange" type="number" min="-1000000" max="1000000" required /></label>
              <label>奖项图片 HTTPS 地址（选填）<input v-model="prize.imageUrl" type="url" maxlength="500" @input="imageChanged(`prize-${i}`)" /><img v-if="imageOk(prize.imageUrl, `prize-${i}`)" class="prize-image-preview" :src="prize.imageUrl" :alt="prize.name || `奖项 ${i+1}`" @error="imageFailed(`prize-${i}`)" /><span v-if="prize.imageUrl && !imageOk(prize.imageUrl, `prize-${i}`)" class="field-note error-text">奖项图片加载失败，请检查 HTTPS 地址。</span></label>
              <label class="reward-check"><input v-model="prize.showInFront" type="checkbox" />前端展示奖项概览</label>
              <button v-if="i >= (selected?.prizes?.length ?? 0) && form.prizes.length > 1" type="button" class="secondary-button" @click="form.prizes.splice(i,1)">移除奖项</button>
            </div>
            <div class="reward-controls"><button type="button" class="secondary-button" :disabled="form.prizes.length >= 8" @click="addPrize">添加奖项</button><span :role="odds > 10000 ? 'alert' : undefined">{{ odds > 10000 ? '中奖概率之和超过 100%' : `未中奖：${rewardPercent(10000-odds)}` }}</span></div>
          </template>
          <div class="reward-controls"><button type="submit" class="primary-button" :disabled="tab === 'draw' && odds > 10000">保存项目</button><button type="button" class="secondary-button" @click="editing=false">取消</button></div>
        </fieldset>
      </form>
      <div class="reward-grid reward-list">
        <article v-for="row in rewards" :key="row.id" class="reward-item"><img v-if="imageOk(row.imageUrl, `row-${row.id}`)" class="reward-list-image" :src="row.imageUrl" :alt="row.title" @error="imageFailed(`row-${row.id}`)" /><p v-if="row.imageUrl && !imageOk(row.imageUrl, `row-${row.id}`)" class="field-note error-text">主图加载失败，请检查 HTTPS 地址。</p><h2>{{ row.title }}</h2><p>{{ availabilityLabels[row.availability] }} · {{ row.cost }} 分 · 活动编码 {{ row.activityCode }}</p><p v-if="row.kind === 'exchange'">剩余 {{ row.stock }} 件</p><template v-else><p v-for="p in row.prizes" :key="p.id"><img v-if="imageOk(p.imageUrl, `row-${row.id}-prize-${p.id}`)" class="prize-list-image" :src="p.imageUrl" :alt="p.name" @error="imageFailed(`row-${row.id}-prize-${p.id}`)" />{{ p.name }} · {{ rewardPercent(p.odds) }} · 剩余 {{ p.stock }} 件 · {{ p.showInFront ? '前端展示' : '不展示' }}</p></template><button class="secondary-button" :disabled="busy || !!pending" @click="open(row)">编辑项目</button></article>
      </div>
      <p v-if="!busy && !error && !rewards.length" class="muted">暂无积分项目。</p>
    </template>
    <template v-else>
      <form class="reward-order-filters" aria-label="订单筛选" @submit.prevent="find">
        <label for="reward-order-code" class="reward-order-code">领取凭证<input id="reward-order-code" v-model="code" placeholder="DH_YYYYMMDD_CODE_12345678 或 po_…" maxlength="64" /></label>
        <label for="reward-order-kind">来源<select id="reward-order-kind" v-model="kind"><option value="">全部</option><option value="exchange">礼品兑换</option><option value="draw">积分抽奖</option></select></label>
        <label for="reward-order-status">状态<select id="reward-order-status" v-model="status"><option value="">全部</option><option v-for="(text,key) in orderLabels" :key="key" :value="key">{{ text }}</option></select></label>
        <button type="submit" class="primary-button" :disabled="busy || !!pending">查询订单</button>
      </form>
      <div class="reward-grid reward-list"><article v-for="row in orders" :key="row.id" class="reward-item">
        <h2>{{ row.prizeName || row.title }}</h2><p>{{ orderLabels[row.status] }} · {{ rewardLabels[row.kind] }} · {{ row.cost }} 分</p><p>{{ activityDate(row.createdAt) }}<span v-if="row.settledAt"> · 处理于 {{ activityDate(row.settledAt) }}</span></p>
        <p class="muted">用户 {{ row.userId?.slice(0,12) }}<span v-if="row.operator"> · {{ row.operator }}</span></p><code>{{ row.claimCode || row.id }}</code><p v-if="row.cancelReason">{{ row.cancelReason }}</p>
        <div v-if="row.claimCode" class="reward-controls"><button class="primary-button" :disabled="busy || !!pending" @click="settle(row)">核销领取</button><button class="secondary-button" :disabled="busy || !!pending" @click="cancelling=row.id;cancelReason=''">撤销订单</button></div>
        <form v-if="cancelling === row.id" class="reward-controls" @submit.prevent="settle(row,true)"><label>撤销原因<input v-model="cancelReason" maxlength="200" required /></label><button class="secondary-button" :disabled="busy || !!pending">确认撤销</button></form>
      </article></div>
      <p v-if="!busy && !error && !orders.length" class="muted">未找到订单。</p>
    </template>
    <p v-if="busy" class="muted" role="status">正在处理…</p><button v-else-if="cursor" class="secondary-button" :disabled="!!pending" @click="load(true)">加载更多</button>
  </section>
</template>

<style scoped>
.rewards-admin,.reward-editor fieldset { display:grid; gap:14px; min-width:0; }
.rewards-admin > button { justify-self:start; }
.reward-controls { display:flex;align-items:center;flex-wrap:wrap;gap:8px; }
.reward-order-filters { display:grid;grid-template-columns:minmax(0,2fr) repeat(2,minmax(0,1fr)) auto;align-items:end;gap:16px;min-width:0;padding:20px;border:1px solid var(--line);border-radius:12px;background:#fff; }
.reward-order-filters label { display:grid;gap:8px;min-width:0;margin:0;color:#365b45;font-size:14px;line-height:1.5; }
.reward-order-filters input { font-size:16px;font-weight:400;line-height:1.5; }
.reward-order-filters input:hover { border-color:#7fa88c; }
.reward-order-filters input:focus-visible { border-color:var(--green);outline:3px solid #daeae0;outline-offset:2px; }
.reward-order-filters > .primary-button { width:auto;min-width:104px;height:52px;margin:0;justify-content:center; }
@media(max-width:1100px) { .reward-order-filters { grid-template-columns:repeat(2,minmax(0,1fr)); }.reward-order-code,.reward-order-filters > .primary-button { grid-column:1/-1; } }
@media(max-width:480px) { .reward-order-filters { padding:16px;gap:14px 12px; } }
.reward-grid { display:grid;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));gap:12px; }
.reward-grid label,.reward-controls label { display:grid;gap:5px;min-width:0; }
.reward-grid input,.reward-grid textarea { width:100%; min-width:0; }
.reward-editor .reward-grid { align-items:start; }
.reward-description { grid-column:1/-1; }
.reward-editor fieldset { padding:12px;border:1px solid var(--border,#e0e6df);border-radius:8px; }
.reward-grid .reward-check { align-self:end;display:flex;align-items:center;gap:8px;min-height:40px; }
.reward-check input { width:auto; }
.prize-grid { align-items:end; }
.reward-item { display:grid;gap:6px;min-width:0;padding:12px;border:1px solid var(--border,#e0e6df);border-radius:8px;overflow-wrap:anywhere; }
.reward-item h2,.reward-item p { margin:0; }
.reward-item h2 { font-size:16px; }
.reward-item > button { justify-self:start; }
.reward-image-preview,.reward-list-image { display:block; width:100%; max-width:240px; height:120px; object-fit:cover; border-radius:8px; border:1px solid var(--border,#e0e6df); }
.prize-image-preview,.prize-list-image { display:inline-block; width:72px; height:48px; object-fit:cover; border-radius:6px; vertical-align:middle; margin-top:4px; }
.error-text { color:#a43f32; }
</style>
