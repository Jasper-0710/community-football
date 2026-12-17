<script setup lang="ts">
import { onMounted, onUnmounted, reactive, ref } from 'vue'
import type { createAdminAuth } from './auth'
import type { ManagedUser } from '../../src/domain/activity-verifier'
import PointsPanel from './PointsPanel.vue'

const props = defineProps<{ auth: ReturnType<typeof createAdminAuth> }>()
const rows = ref<ManagedUser[]>([]), cursor = ref<string | null>(null), total = ref(0)
const query = ref(''), appliedQuery = ref(''), busy = ref(false), error = ref(''), notice = ref('')
const filters = reactive({ query: '' })
const pointsUser = ref<ManagedUser | null>(null)
let generation = 0
const explain = (failure: unknown) => failure instanceof Error ? failure.message : '用户服务暂不可用，请重试。'
const requestId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, '0')).join('')

async function load(more = false) {
  if (busy.value) return
  const serial = ++generation
  busy.value = true; error.value = ''
  if (!more) { rows.value = []; cursor.value = null; total.value = 0 }
  try {
    const page = await props.auth.authorized((api, token) => api.users(token, appliedQuery.value, more ? cursor.value || undefined : undefined))
    if (serial !== generation) return
    rows.value = more ? [...rows.value, ...page.users] : page.users
    cursor.value = page.nextCursor; total.value = page.total
  } catch (failure) {
    if (serial === generation) { rows.value = []; cursor.value = null; error.value = explain(failure) }
  } finally { if (serial === generation) busy.value = false }
}

async function search() {
  if (busy.value) return
  appliedQuery.value = filters.query.trim()
  notice.value = ''
  await load()
}

async function setVerifier(user: ManagedUser, enabled: boolean) {
  if (busy.value) return
  const action = enabled ? '授权' : '撤销'
  if (!window.confirm(`确认${action}“${user.nickname || '未设置昵称'}”的活动核验员权限？${enabled ? '授权后，后续签到功能将允许此微信账号执行现场核验。' : '撤销后，该账号将无法执行后续现场核验。'}`)) return
  const serial = ++generation
  busy.value = true; error.value = ''; notice.value = ''
  try {
    const ack = await props.auth.authorized((api, token) => api.setActivityVerifier(token, {
      id: user.id, expectedUpdatedAt: user.updatedAt, requestId: requestId(), activityVerifier: enabled,
    }))
    if (serial !== generation) return
    notice.value = ack.changed ? `已${action}“${ack.user.nickname || '该用户'}”的活动核验员权限。` : `“${ack.user.nickname || '该用户'}”的权限状态未变化。`
    rows.value = rows.value.map(row => row.id === ack.user.id ? ack.user : row)
    // A write changes the search snapshot, so discard its cursor before loading
    // another page. Keep the successful receipt visible if this refresh fails.
    cursor.value = null
    try {
      const page = await props.auth.authorized((api, token) => api.users(token, appliedQuery.value))
      if (serial !== generation) return
      rows.value = page.users; cursor.value = page.nextCursor; total.value = page.total
    } catch {
      if (serial === generation) error.value = '权限操作已保存，但列表刷新失败；请点击“刷新用户”核对最新状态。'
    }
  } catch (failure) {
    if (serial !== generation) return
    error.value = explain(failure)
    // A network timeout may occur after the server commits; reread before allowing another toggle.
    if (failure && typeof failure === 'object' && 'code' in failure && ['TIMEOUT', 'NETWORK_ERROR', 'INVALID_RESPONSE', 'SERVICE_UNAVAILABLE'].includes(String(failure.code))) {
      error.value += ' 请刷新列表核对当前授权状态后再操作。'
    }
  } finally { if (serial === generation) busy.value = false }
}

onMounted(() => { void load() })
onUnmounted(() => { generation++ })
</script>

<template>
  <section class="users-admin">
    <div class="workspace-heading">
      <div><span class="eyebrow">用户资料与现场权限</span><h1>用户与核验员</h1><p class="muted">按昵称或手机号查找已登录用户，并管理活动现场核验权限。</p></div>
      <button class="secondary-button" :disabled="busy" @click="load()">刷新用户</button>
    </div>
    <p class="section-guide privacy-note">手机号仅用于活动联络和报名管理，仅本用户与授权后台可查看。核验员权限由平台管理员管理，不会授予后台登录权限。</p>
    <form class="account-card user-filters" @submit.prevent="search">
      <label>昵称或手机号<input v-model="filters.query" maxlength="80" autocomplete="off" placeholder="输入昵称或手机号片段" :disabled="busy" /></label>
      <div class="content-actions"><button class="primary-button" type="submit" :disabled="busy">查询用户</button><button class="secondary-button" type="button" :disabled="busy" @click="filters.query=''; appliedQuery=''; notice=''; void load()">清空</button></div>
    </form>
    <p v-if="notice" class="notice success" role="status">{{ notice }}</p>
    <p v-if="error" class="notice" role="alert">{{ error }}</p>
    <p v-if="busy" class="account-card competition-empty" role="status">正在读取用户资料…</p>
    <p v-else-if="!error && !rows.length" class="account-card competition-empty">{{ appliedQuery ? '没有找到匹配用户。' : '暂无已登录用户。' }}</p>
    <template v-else-if="rows.length">
      <div class="user-list-heading"><h2>用户列表</h2><span class="muted">{{ total }} 位</span></div>
      <article v-for="user in rows" :key="user.id" class="account-card user-row">
        <div class="user-info"><div class="record-tags"><span class="status-badge neutral">{{ user.role === 'leader' ? '球队领队' : user.role === 'admin' ? '平台管理员' : '普通用户' }}</span><span class="status-badge" :class="user.activityVerifier ? 'verifier-enabled' : 'neutral'">{{ user.activityVerifier ? '活动核验员' : '未授权核验' }}</span></div><h2>{{ user.nickname || '未设置昵称' }}</h2><p class="user-phone">{{ user.phone || '未填写手机号' }}</p><small class="muted">用户创建于 {{ new Date(user.createdAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) }}</small></div>
        <div class="user-actions">
          <button class="secondary-button user-action" :disabled="busy" @click="pointsUser = user">积分管理</button>
          <button v-if="!user.activityVerifier" class="primary-button user-action" :disabled="busy" @click="setVerifier(user, true)">授权为核验员</button>
          <button v-else class="secondary-button user-action revoke-action" :disabled="busy" @click="setVerifier(user, false)">撤销核验员</button>
        </div>
      </article>
      <div v-if="cursor" class="user-load-more"><button class="secondary-button" :disabled="busy" @click="load(true)">加载更多用户</button></div>
    </template>
    <PointsPanel v-if="pointsUser" :auth="auth" :target="{ userId: pointsUser.id }" :name="pointsUser.nickname || '未设置昵称'" @close="pointsUser = null" />
  </section>
</template>

<style scoped>
.privacy-note { margin: 0 0 18px; line-height: 1.75; }
.user-filters { display: flex; align-items: flex-end; justify-content: space-between; gap: 18px; margin-bottom: 20px; }
.user-filters label { display: grid; gap: 8px; flex: 1; min-width: 0; margin:0; font-weight: 600; }
.user-filters input { width: 100%; min-height: 42px; padding: 8px 12px; border: 1px solid #cbd6c8; border-radius: 8px; background: #fff; color: #223b2b; }
.user-list-heading { display: flex; align-items: baseline; gap: 12px; margin: 20px 0 12px; }
.user-list-heading h2 { margin: 0; font-size: 20px; }
.user-row { display: flex; align-items: center; justify-content: space-between; gap: 18px; margin-bottom: 12px; }
.user-info { min-width: 0; overflow-wrap: anywhere; }
.user-info h2 { margin: 10px 0 4px; font-size: 18px; }
.user-info p { margin: 0 0 4px; }
.user-phone { color: #344a38; }
.user-action { flex: none; min-width: 138px; }
.user-actions { display:flex; flex-wrap:wrap; gap:8px; justify-content:flex-end; }
.verifier-enabled { background: #e2f1e4; color: #1e6637; }
.revoke-action { color: #8c3a28; border-color: #ddc7bf; }
.user-load-more { display: flex; justify-content: center; padding: 12px; }
@media (max-width: 620px) {
  .user-filters { align-items: stretch; flex-direction: column; }
  .user-filters .content-actions { width: 100%; }
  .user-row { align-items: stretch; flex-direction: column; }
  .user-action { width: 100%; }
}
</style>
