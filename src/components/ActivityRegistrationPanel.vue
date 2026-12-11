<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'
import { activityDate, type Activity } from '@/domain/activity'
import { registrationLabels, type ActivityRegistrationState } from '@/domain/activity-registration'
import { useUserProfile } from '@/composables/useUserProfile'
import { changeActivityRegistration, getActivityRegistration, openActivityProfile } from '@/services/activity-registrations'
import ActivityCode from './ActivityCode.vue'

const props = defineProps<{ activity: Activity }>()
const { profile, supported, login, loading, error: loginError } = useUserProfile()
const state = ref<ActivityRegistrationState | null>(null)
const busy = ref(false), error = ref(''), expanded = ref(false), groupFailed = ref(false)
let generation = 0
const explain = (e: unknown) => e instanceof Error ? e.message : '暂时无法办理报名，请重试。'

async function read() {
  const request = ++generation
  state.value = null; error.value = ''; expanded.value = false; groupFailed.value = false
  busy.value = Boolean(profile.value && supported)
  if (!busy.value) return
  try {
    const result = await getActivityRegistration(props.activity.id)
    if (request === generation) state.value = result
  } catch (e) { if (request === generation) error.value = explain(e) }
  finally { if (request === generation) busy.value = false }
}

async function change(action: 'join' | 'cancel') {
  if (busy.value || !state.value || !profile.value) return
  const request = generation, version = state.value.registration?.version || 0
  const confirmed = await new Promise<boolean>(resolve => uni.showModal({
    title: action === 'join' ? '确认报名' : '取消报名',
    content: action === 'join' ? '本次报名将向活动管理后台提供你的昵称和个人手机号，用于报名核对与活动联络。' : '取消后本次活动码失效。',
    confirmText: action === 'join' ? '确认报名' : '取消报名',
    cancelText: '返回',
    success: r => resolve(Boolean(r.confirm)), fail: () => resolve(false),
  }))
  if (!confirmed || request !== generation || busy.value) return
  busy.value = true; error.value = ''
  try {
    const next = await changeActivityRegistration(action, props.activity.id, version)
    if (request === generation) {
      state.value = next
      expanded.value = action === 'join' && !!next.code
      groupFailed.value = false
    }
  } catch (e) {
    if (request === generation) { state.value = null; error.value = explain(e) }
  } finally { if (request === generation) busy.value = false }
}
watch(() => [profile.value?.id, props.activity.id], read, { immediate: true })
onUnmounted(() => { generation++ })
</script>

<template>
  <view class="registration-panel">
    <text class="h3">活动报名</text>
    <text v-if="!supported" class="muted">{{activity.registrationStartAt ? '请在微信小程序中报名。' : '本活动未开放线上报名。'}}</text>
    <template v-else-if="!profile">
      <button v-if="activity.registrationStartAt" class="ui-button primary-button" :disabled="loading" @click="login">{{loading?'正在登录…':'微信登录报名'}}</button>
      <text v-else class="muted">本活动未开放线上报名。</text>
      <text v-if="loginError" role="alert">{{loginError}}</text>
    </template>
    <text v-else-if="busy && !state" class="muted" role="status">正在读取报名状态…</text>
    <template v-else-if="state">
      <text v-if="state.registration" class="registration-status">{{registrationLabels[state.registration.status]}}</text>
      <text v-if="state.registration?.checkedInAt" class="muted">{{activityDate(state.registration.checkedInAt)}} 签到</text>
      <template v-if="state.code">
        <button class="ui-button primary-button" @click="expanded=!expanded">{{expanded?'收起活动码':'出示活动码'}}</button>
        <ActivityCode v-if="expanded" :value="state.code" />
      </template>
      <view v-if="state.groupUrl && !groupFailed" class="registration-group">
        <text class="activity-group-label">活动群二维码</text>
        <image :src="state.groupUrl" mode="aspectFit" show-menu-by-longpress class="group-code" @error="groupFailed=true" />
      </view>
      <button v-if="state.canCancel" class="ui-button outline-button" :disabled="busy" @click="change('cancel')">取消报名</button>
      <template v-if="!state.registration || state.registration.status === 'cancelled'">
        <text v-if="!state.registrationOpen" class="muted">{{activity.registrationStartAt?'当前不在报名时间内。':'本活动未开放线上报名。'}}</text>
        <template v-else-if="!state.profileComplete">
          <text class="muted">报名需填写昵称和个人手机号。</text>
          <button class="ui-button outline-button" @click="openActivityProfile">完善个人资料</button>
        </template>
        <button v-else class="ui-button primary-button" :disabled="busy" @click="change('join')">{{state.registration?'重新报名':'立即报名'}}</button>
      </template>
    </template>
    <template v-if="error"><text class="registration-error" role="alert">{{error}}</text><button class="ui-button outline-button" :disabled="busy" @click="read">刷新报名状态</button></template>
  </view>
</template>

<style scoped>
.registration-panel { padding-top:18px; border-top:1px solid var(--line); display:grid; gap:10px; }
.registration-panel .ui-button { width:100%; white-space:normal; }
.registration-status { font-weight:700; color:var(--green); }
.registration-error { color:#a42b28; }
.registration-group { display:grid; justify-items:center; gap:6px; padding:10px 0; }
.group-code { width:160px; max-width:100%; height:160px; }
</style>
