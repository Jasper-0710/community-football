<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { activityDate, type ManagedActivity } from '../../src/domain/activity'
import { registrationLabels, type ActivityRegistrationStatus, type AdminActivityRegistration } from '../../src/domain/activity-registration'
import type { createAdminAuth } from './auth'
import PointsPanel from './PointsPanel.vue'

const props = defineProps<{ auth: ReturnType<typeof createAdminAuth>; activity: ManagedActivity }>()
defineEmits<{ close: [] }>()
const query = ref(''), status = ref<ActivityRegistrationStatus | ''>('')
const rows = ref<AdminActivityRegistration[]>([]), cursor = ref<string | null>(null), total = ref(0)
const busy = ref(false), error = ref('')
const pointsRegistration = ref<AdminActivityRegistration | null>(null)
let filters: { query: string; status?: ActivityRegistrationStatus } = { query: '' }, serial = 0

async function load(more = false) {
  if (busy.value) return
  const request = ++serial
  if (!more) { rows.value = []; total.value = 0; cursor.value = null }
  busy.value = true; error.value = ''
  try {
    const result = await props.auth.authorized((api, token) => api.activityRegistrations(token, props.activity.id, filters, more ? cursor.value || undefined : undefined))
    if (request !== serial) return
    rows.value = more ? [...rows.value, ...result.registrations] : result.registrations
    total.value = result.total
    cursor.value = result.nextCursor
  } catch (e) {
    if (request === serial) { error.value = e instanceof Error ? e.message : '报名名单暂不可用。'; cursor.value = null }
  } finally { if (request === serial) busy.value = false }
}
function search() {
  filters = { query: query.value.trim(), ...(status.value ? { status: status.value } : {}) }
  void load()
}
onMounted(() => { void load() })
onUnmounted(() => { serial++ })
</script>

<template>
  <section class="activity-roster">
    <div class="card-heading">
      <h2>{{activity.title}} · 报名名单</h2>
      <button class="secondary-button" @click="$emit('close')">返回活动列表</button>
    </div>
    <form class="account-card roster-filters" @submit.prevent="search">
      <label>昵称或手机号<input v-model="query" maxlength="80" autocomplete="off" :disabled="busy" /></label>
      <label>报名状态<select v-model="status" aria-label="报名状态" :disabled="busy"><option value="">全部状态</option><option v-for="(label, key) in registrationLabels" :key="key" :value="key">{{label}}</option></select></label>
      <button type="submit" class="primary-button" :disabled="busy">查询报名</button>
      <button type="button" class="secondary-button" :disabled="busy" @click="load()">刷新名单</button>
    </form>
    <p v-if="error" class="notice" role="alert">{{error}}</p>
    <p v-if="busy" class="muted" role="status">正在读取报名名单…</p>
    <p v-else-if="!error" class="muted">{{total ? `共 ${total} 条，已显示 ${rows.length} 条` : '暂无符合条件的报名记录。'}}</p>
    <div v-if="rows.length" class="roster-table-wrap">
      <table class="roster-table">
        <thead><tr><th>昵称</th><th>报名手机号</th><th>状态</th><th>报名时间</th><th>签到时间</th><th>核验员</th><th>操作</th></tr></thead>
        <tbody>
          <tr v-for="row in rows" :key="row.id">
            <td>{{row.nickname}}</td><td>{{row.phone}}</td><td>{{registrationLabels[row.status]}}</td>
            <td>{{activityDate(row.registeredAt)}}</td><td>{{row.checkedInAt ? activityDate(row.checkedInAt) : '—'}}</td><td>{{row.verifier || '—'}}</td>
            <td><button class="secondary-button points-action" :disabled="busy" @click="pointsRegistration = row">积分管理</button></td>
          </tr>
        </tbody>
      </table>
    </div>
    <button v-if="cursor" class="secondary-button" :disabled="busy" @click="load(true)">加载更多报名</button>
    <PointsPanel v-if="pointsRegistration" :auth="auth" :target="{ activityId: activity.id, registrationId: pointsRegistration.id }" :name="`${pointsRegistration.nickname} · ${activity.title}`" @close="pointsRegistration = null" />
  </section>
</template>

<style scoped>
.activity-roster { display:grid; gap:14px; min-width:0; }
.activity-roster h2 { overflow-wrap:anywhere; }
.activity-roster > button { justify-self:start; }
.roster-filters { display:grid; grid-template-columns:minmax(180px,1fr) minmax(120px,190px) auto auto; align-items:end; gap:12px; }
.roster-filters label { display:grid; gap:8px; min-width:0; margin:0; }
.roster-filters > button { width:auto; min-width:0; height:52px; margin:0; padding:10px 14px; justify-content:center; white-space:nowrap; }
.roster-table-wrap { max-width:100%; overflow:auto; border:1px solid #dce2d7; border-radius:8px; background:white; }
.roster-table { border-collapse:collapse; width:100%; min-width:690px; text-align:left; font-size:14px; }
.roster-table th,.roster-table td { padding:11px 12px; border-bottom:1px solid #e6ebe2; overflow-wrap:anywhere; }
.roster-table th { background:#f2f5ef; white-space:nowrap; }
.roster-table tbody tr:last-child td { border-bottom:0; }
.roster-table td:nth-child(2),.roster-table td:nth-child(4),.roster-table td:nth-child(5) { white-space:nowrap; font-variant-numeric:tabular-nums; }
.points-action { white-space:nowrap; }
@media(max-width:1100px) { .roster-filters { grid-template-columns:repeat(2,minmax(0,1fr)); } }
</style>
