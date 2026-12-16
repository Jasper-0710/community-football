<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { createAdminAuth } from './auth'
import { AdminApiError } from './api'
import type { LifecycleOperation, RecordReference } from '../../src/domain/record-lifecycle'

const props = defineProps<{
  auth: ReturnType<typeof createAdminAuth>
  entity: 'competitions' | 'matches'
  record: { id: string; version: number; label: string; archivedAt?: number | null }
}>()
const emit = defineEmits<{ close: []; changed: [message: string] }>()
const dialog = ref<HTMLDialogElement>()
const busy = ref(true), error = ref('')
const references = ref<RecordReference[] | null>(null)
const confirmation = ref<LifecycleOperation | null>(null)
const labels: Record<string, string> = {
  registrations: '球队报名', registrationFiles: '报名材料', matches: '所属赛程', advancementMatches: '后续晋级赛程',
  recordedResult: '本场赛果或进行中状态', resultRevisions: '赛果修订', newsArticles: '赛事资讯', matchLiveEntries: '直播记录',
  evaluationConfigs: '评价配置', players: '球员档案', playerRatings: '球员评分', playerComments: '球员评论', playerAwards: '球员评选',
}
const actions = { archive: '归档', restore: '恢复归档', softDelete: '软删除' }
const instructions = {
  archive: '归档后从公开端隐藏，并保留历史关联。',
  restore: '恢复后按原展示与报名设置生效。',
  softDelete: '软删除后将从公开端和日常列表隐藏，删除记录仍保留在后台。',
}
async function inspect() {
  busy.value = true
  error.value = ''
  try {
    const result = await props.auth.authorized((api, token) => api.recordReferences(token, props.entity, props.record.id, props.record.version))
    references.value = result
  } catch (e) {
    error.value = e instanceof Error ? e.message : '关联检查失败，请重试。'
  } finally { busy.value = false }
}
async function apply() {
  const operation = confirmation.value
  if (busy.value || !operation) return
  busy.value = true
  error.value = ''
  try {
    await props.auth.authorized((api, token) => api.changeRecordLifecycle(token, props.entity, operation, props.record.id, props.record.version))
    emit('changed', `已${actions[operation]}。`)
  } catch (e) {
    if (e instanceof AdminApiError && e.references) references.value = e.references
    confirmation.value = null
    error.value = e instanceof Error ? e.message : '操作失败，请重试。'
  } finally { busy.value = false }
}
onMounted(() => { dialog.value?.showModal(); void inspect() })
</script>

<template>
  <dialog ref="dialog" class="account-card lifecycle-dialog" aria-labelledby="lifecycle-heading" @cancel.prevent="!busy && emit('close')">
    <h2 id="lifecycle-heading">{{ record.label }}</h2>
    <p v-if="busy && references === null" role="status">正在检查关联记录…</p>
    <p v-if="error" role="alert" class="notice">{{ error }}</p>
    <template v-if="references?.length">
      <p>已找到关联记录，可使用归档保留历史资料。</p>
      <ul><li v-for="item in references" :key="item.type">{{ labels[item.type] || item.type }}（{{ item.count }}）</li></ul>
    </template>
    <p v-else-if="references">未发现关联记录。</p>
    <template v-if="confirmation">
      <p>{{ instructions[confirmation] }}</p>
      <div class="competition-actions">
        <button class="secondary-button" :disabled="busy" @click="confirmation = null">返回</button>
        <button class="primary-button" :disabled="busy" @click="apply">确认{{ actions[confirmation] }}</button>
      </div>
    </template>
    <div v-else class="competition-actions">
      <button class="secondary-button" :disabled="busy" @click="emit('close')">关闭</button>
      <button v-if="references === null && error" class="secondary-button" :disabled="busy" @click="inspect">重新检查</button>
      <button v-if="references !== null && record.archivedAt == null" class="secondary-button" :disabled="busy" @click="confirmation = 'archive'">归档</button>
      <button v-if="references !== null && record.archivedAt != null" class="secondary-button" :disabled="busy" @click="confirmation = 'restore'">恢复归档</button>
      <button v-if="references?.length === 0" class="secondary-button" :disabled="busy" @click="confirmation = 'softDelete'">软删除</button>
    </div>
  </dialog>
</template>

<style scoped>
.lifecycle-dialog { width: min(30rem, calc(100% - 2rem)); max-height: calc(100% - 2rem); margin: auto; color: inherit; }
.lifecycle-dialog::backdrop { background: rgb(12 21 28 / 55%); }
</style>
