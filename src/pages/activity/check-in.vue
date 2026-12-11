<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import AppShell from '@/components/AppShell.vue'
import AppIcon from '@/components/AppIcon.vue'
import { useUserProfile } from '@/composables/useUserProfile'
import { checkInActivity, getActivityVerifierStatus, inspectActivityCode } from '@/services/activity-registrations'
import { activityCodePattern, type ActivityInspection } from '@/domain/activity-registration'
import { activityDate } from '@/domain/activity'

const { profile, supported, loading, login, error: loginError } = useUserProfile()
const allowed = ref(false), busy = ref(false), error = ref(''), inspection = ref<ActivityInspection | null>(null)
let code = '', generation = 0
const explain = (e: unknown) => e instanceof Error ? e.message : '核验服务暂不可用。'

async function readPermission() {
  const request = ++generation
  allowed.value = false; inspection.value = null; code = ''; error.value = ''
  busy.value = Boolean(profile.value && supported)
  if (!busy.value) return
  try {
    const result = await getActivityVerifierStatus()
    if (request === generation) allowed.value = result
  } catch (e) { if (request === generation) error.value = explain(e) }
  finally { if (request === generation) busy.value = false }
}
function readCode() {
  return new Promise<string>(resolve => {
    // #ifdef MP-WEIXIN
    uni.scanCode({
      onlyFromCamera: true, scanType: ['qrCode'],
      success: r => resolve(r.result),
      fail: e => { if (!e.errMsg.includes('cancel')) error.value = '无法打开扫码，请检查微信的相机权限。'; resolve('') },
    })
    // #endif
    // #ifndef MP-WEIXIN
    resolve('')
    // #endif
  })
}
async function scan() {
  if (busy.value || !allowed.value) return
  const request = ++generation
  inspection.value = null; code = ''; error.value = ''; busy.value = true
  try {
    const scanned = await readCode()
    if (!scanned || request !== generation) return
    if (!activityCodePattern.test(scanned)) { error.value = '请扫描个人活动报名码。'; return }
    const result = await inspectActivityCode(scanned)
    if (request === generation) { code = scanned; inspection.value = result }
  } catch (e) { if (request === generation) handleFailure(e) }
  finally { if (request === generation) busy.value = false }
}
function handleFailure(e: unknown) {
  error.value = explain(e)
  if (e && typeof e === 'object' && 'code' in e && ['FORBIDDEN','AUTH_REQUIRED'].includes(String(e.code))) {
    allowed.value = false; inspection.value = null; code = ''
  }
}
async function confirm() {
  if (busy.value || !allowed.value || inspection.value?.registration.status !== 'registered') return
  const request = generation
  busy.value = true; error.value = ''
  try {
    const result = await checkInActivity(code, inspection.value.registration.version)
    if (request === generation) { inspection.value = result; code = '' }
  } catch (e) { if (request === generation) { inspection.value = null; code = ''; handleFailure(e) } }
  finally { if (request === generation) busy.value = false }
}
function back() { uni.navigateBack({ fail: () => uni.reLaunch({ url: '/pages/index/index?tab=profile' }) }) }
watch(() => profile.value?.id, () => { void readPermission() })
onShow(() => { if (!busy.value) void readPermission() })
onUnmounted(() => { generation++; code = '' })
</script>

<template>
  <AppShell detail live>
    <view class="inner-page">
      <button class="ui-button breadcrumb" @click="back"><AppIcon name="back" :size="15" />返回个人中心</button>
      <text class="page-title">活动签到</text>
      <view class="check-in">
        <text v-if="!supported" class="muted">请在微信小程序扫码签到。</text>
        <template v-else-if="!profile">
          <button class="ui-button primary-button" :disabled="loading" @click="login">{{loading?'正在登录…':'微信登录'}}</button>
          <text v-if="loginError" role="alert">{{loginError}}</text>
        </template>
        <template v-else-if="allowed">
          <view v-if="inspection" class="panel check-in-receipt">
            <text class="h2">{{inspection.title}}</text>
            <text>参与者：{{inspection.participant}}</text>
            <text class="muted">活动开始 {{activityDate(inspection.startAt)}}</text>
            <text class="muted">报名于 {{activityDate(inspection.registration.registeredAt)}}</text>
            <text v-if="inspection.registration.checkedInAt" class="check-in-success" role="status">已签到 · {{activityDate(inspection.registration.checkedInAt)}}</text>
            <button v-else class="ui-button primary-button" :disabled="busy" @click="confirm">{{busy?'正在签到…':'确认签到'}}</button>
          </view>
          <button class="ui-button" :class="inspection?'outline-button':'primary-button'" :disabled="busy" @click="scan">{{inspection?'扫描下一张活动码':'扫描活动码'}}</button>
        </template>
        <template v-else>
          <text v-if="busy" class="muted" role="status">正在核验微信账号权限…</text>
          <text v-else-if="!error" class="muted">当前账号没有活动核验权限。</text>
          <button class="ui-button outline-button" :disabled="busy" @click="readPermission">刷新权限</button>
        </template>
        <text v-if="error" class="check-in-error" role="alert">{{error}}</text>
      </view>
    </view>
  </AppShell>
</template>

<style scoped>
.check-in { display:grid; gap:14px; max-width:480px; }
.check-in-receipt { padding:20px; display:grid; gap:12px; min-width:0; overflow-wrap:anywhere; }
.check-in-success { color:var(--green); font-weight:700; }
.check-in-error { color:#a42b28; }
</style>
