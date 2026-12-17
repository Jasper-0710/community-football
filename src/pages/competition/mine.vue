<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { onHide, onShow } from '@dcloudio/uni-app'
import AppShell from '@/components/AppShell.vue'
import AppIcon from '@/components/AppIcon.vue'
import PublicMatchCard from '@/components/PublicMatchCard.vue'
import { useUserProfile } from '@/composables/useUserProfile'
import { useMyCompetitions } from '@/composables/useMyCompetitions'
import { getMyCompetitionTeam } from '@/services/my-competitions'
import { getTeamProfile } from '@/services/directory'

const { profile, supported, login, loading: loginLoading, error: loginError } = useUserProfile()
const owner = computed(() => profile.value?.id || null)
const { team, record, selected, loading, ready, error, notice, stale, load, select, suspend, resume } = useMyCompetitions(owner, { team: getMyCompetitionTeam, record: getTeamProfile })
const section = ref<'matches' | 'competitions'>('matches'), competitionLimit = ref(20)
const competitions = computed(() => record.value?.competitions || [])
const listedCompetitions = computed(() => competitions.value.filter(c => !selected.value || c.id === selected.value).slice(0, competitionLimit.value))
const selectedName = computed(() => competitions.value.find(c => c.id === selected.value)?.name || '全部参赛赛事')
let visible = true
onShow(() => { visible = true; void resume() })
onHide(() => { visible = false; suspend() })
// The composable clears the previous identity synchronously. Queue the new read
// after that invalidation rather than racing two synchronous identity watchers.
watch(owner, () => { section.value = 'matches'; competitionLimit.value = 20; if (visible) void resume() })
function back() {
  const home = () => uni.reLaunch({ url: '/pages/index/index?tab=profile' })
  if (getCurrentPages().length < 2) home()
  else uni.navigateBack({ fail: home })
}
function myTeam() { uni.navigateTo({ url: '/pages/team/manage' }) }
function registrations() { uni.navigateTo({ url: '/pages/registration/mine' }) }
function browse() { uni.reLaunch({ url: '/pages/index/index?tab=tournament&view=competitions' }) }
function detail(id: string) { uni.navigateTo({ url: `/pages/competition/detail?id=${id}` }) }
function choose(event: { detail: { value: string | number } }) { void select(competitions.value[Number(event.detail.value) - 1]?.id || '') }
function chooseNative(event: Event) { void select((event.target as HTMLSelectElement).value) }
function teamSchedule(id: string) { section.value = 'matches'; void select(id) }
</script>

<template>
  <AppShell active="profile" detail live>
    <view class="inner-page my-competitions-page">
      <view class="section-heading my-events-nav"><button role="button" tabindex="0" hover-class="none" class="ui-button breadcrumb" @click="back"><AppIcon name="back" :size="15" />返回个人中心</button><button role="button" tabindex="0" hover-class="none" v-if="supported && profile" class="ui-button text-button" :disabled="loading" @click="load()">刷新赛事</button></view>
      <view class="my-events-heading"><text class="eyebrow">我的球队 · 我的赛场</text><text class="page-title">我的赛事</text><text class="page-description">查看所属球队已确认参赛的公开赛事、比赛安排和赛果。</text></view>
      <view v-if="!supported" class="panel empty-state"><AppIcon name="user" tone="green" :size="30" /><text>请在微信小程序中查看我的赛事</text><text class="muted small-text">使用微信登录后，自动读取当前账号关联的球队。</text></view>
      <view v-else-if="!profile" class="panel empty-state"><AppIcon name="user" tone="green" :size="30" /><text>登录后查看所属球队的赛事</text><button role="button" tabindex="0" hover-class="none" class="ui-button primary-button" :disabled="loginLoading" @click="login">{{ loginLoading ? '正在登录…' : '微信登录' }}</button><text v-if="loginError" role="alert">{{ loginError }}</text></view>
      <template v-else>
        <view v-if="team" class="panel my-events-team"><view class="my-events-crest"><AppIcon name="users" tone="green" :size="26" /></view><view class="my-events-team-copy"><text class="h3">{{ team.name }}</text><text class="muted small-text">{{ team.district }} · 当前账号关联球队</text></view><button role="button" tabindex="0" hover-class="none" class="ui-button text-button" @click="myTeam">我的球队<AppIcon name="arrow" :size="15" /></button></view>
        <view v-if="notice" class="my-events-notice" role="status">{{ notice }}</view>
        <view v-if="error" class="panel empty-state my-events-error" role="alert"><text>{{ error }}</text><button role="button" tabindex="0" hover-class="none" class="ui-button outline-button" :disabled="loading" @click="load()">重新读取赛事</button></view>
        <view v-if="loading && !record" class="panel empty-state" role="status"><text>正在读取我的赛事…</text></view>
        <view v-else-if="ready && !team && !error" class="panel empty-state"><AppIcon name="users" tone="green" :size="32" /><text>暂未关联球队</text><text class="muted small-text">进入“我的球队”查看或创建球队，参赛后即可在这里查看赛程。</text><button role="button" tabindex="0" hover-class="none" class="ui-button primary-button" @click="myTeam">进入我的球队</button><button role="button" tabindex="0" hover-class="none" class="ui-button text-button" @click="browse">浏览公开赛事</button></view>
        <view v-else-if="ready && team && !record && !error" class="panel empty-state"><AppIcon name="calendar" tone="green" :size="32" /><text>暂无公开参赛赛事</text><text class="muted small-text">球队报名审核通过，且赛事公开后会自动显示。待审核、驳回或撤销的记录可在“我的报名”查看。</text><button role="button" tabindex="0" hover-class="none" class="ui-button outline-button" @click="registrations">查看我的报名</button><button role="button" tabindex="0" hover-class="none" class="ui-button text-button" @click="browse">浏览公开赛事</button></view>
        <template v-if="record">
          <view class="my-events-metrics"><view class="panel"><text class="my-events-number">{{ competitions.length }}</text><text>参赛赛事</text></view><view class="panel"><text class="my-events-number">{{ record.total }}</text><text>{{ selected ? '本赛事比赛' : '公开比赛' }}</text></view><view class="panel"><text class="my-events-number">{{ record.summary.played }}</text><text>{{ selected ? '本赛事已完赛' : '已完赛' }}</text></view></view>
          <view class="my-events-filter"><text class="schedule-filter-label">选择赛事</text>
            <!-- #ifdef H5 -->
            <view class="schedule-picker my-events-select-wrap"><select class="my-events-select" aria-label="选择我的赛事" :value="selected" :disabled="loading" @change="chooseNative"><option value="">全部参赛赛事</option><option v-for="c in competitions" :key="c.id" :value="c.id">{{ c.name }}</option></select><view class="schedule-picker-icon"><AppIcon name="down" :size="14" /></view></view>
            <!-- #endif -->
            <!-- #ifndef H5 -->
            <picker :range="['全部参赛赛事', ...competitions.map(c => c.name)]" :value="selected ? competitions.findIndex(c => c.id === selected) + 1 : 0" :disabled="loading" @change="choose"><view class="schedule-picker"><text class="schedule-picker-value">{{ selectedName }}</text><view class="schedule-picker-icon"><AppIcon name="down" :size="14" /></view></view></picker>
            <!-- #endif -->
            <button role="button" tabindex="0" hover-class="none" v-if="selected" class="ui-button text-button my-events-detail-link" @click="detail(selected)">查看本赛事详情<AppIcon name="arrow" :size="15" /></button>
          </view>
          <view class="my-events-tabs" role="tablist" aria-label="我的赛事内容"><button class="ui-button" :class="{ 'is-active': section === 'matches' }" role="tab" :aria-selected="section === 'matches'" @click="section = 'matches'">比赛安排</button><button class="ui-button" :class="{ 'is-active': section === 'competitions' }" role="tab" :aria-selected="section === 'competitions'" @click="section = 'competitions'">参赛赛事</button></view>
          <template v-if="section === 'matches'">
            <view class="section-heading my-events-list-title"><text class="h3">{{ selectedName }}</text><text class="muted small-text">按开赛时间倒序 · 北京时间</text></view>
            <view class="my-events-match-grid"><PublicMatchCard v-for="row in record.matches" :key="row.match.id" :entry="row" /></view>
            <view v-if="!record.matches.length && !error" class="panel empty-state"><AppIcon name="calendar" tone="muted" :size="28" /><text>当前范围尚未排赛</text><text class="muted small-text">本队公开比赛排定后会自动显示。</text></view>
            <button role="button" tabindex="0" hover-class="none" v-if="record.nextCursor && !stale" class="ui-button outline-button my-events-more" :disabled="loading" @click="load(true)">{{ loading ? '正在读取…' : error ? '重试加载更多比赛' : '加载更多比赛' }}</button>
          </template>
          <template v-else>
            <view class="my-events-competition-grid"><view v-for="c in listedCompetitions" :key="c.id" class="panel my-events-competition"><view class="my-events-competition-title"><AppIcon name="trophy" tone="green" :size="24" /><text class="h3">{{ c.name }}</text></view><text class="muted small-text">所属球队已确认参赛</text><view class="my-events-card-actions"><button role="button" tabindex="0" hover-class="none" class="ui-button outline-button" @click="detail(c.id)">赛事详情<AppIcon name="arrow" :size="14" /></button><button role="button" tabindex="0" hover-class="none" class="ui-button primary-button" :disabled="loading" @click="teamSchedule(c.id)">本队赛程</button></view></view></view>
            <button role="button" tabindex="0" hover-class="none" v-if="!selected && competitionLimit < competitions.length" class="ui-button outline-button my-events-more" @click="competitionLimit += 20">展开更多赛事</button>
          </template>
          <view class="my-events-footnote"><text>仅展示当前所属球队已审核参赛的公开内容，隐藏、归档或删除的赛事及比赛不在这里展示。</text><button role="button" tabindex="0" hover-class="none" class="ui-button text-button" @click="registrations">查看报名进度<AppIcon name="arrow" :size="14" /></button></view>
        </template>
      </template>
    </view>
  </AppShell>
</template>

<style scoped>
.my-competitions-page { max-width:1040px; }
.my-events-nav { flex-wrap:wrap; gap:8px; }
.my-events-heading { display:flex; flex-direction:column; gap:10px; margin:18px 0 24px; }
.my-events-team { display:flex; align-items:center; gap:14px; padding:18px; margin-bottom:20px; }
.my-events-crest { flex:none; display:flex; align-items:center; justify-content:center; width:48px; height:48px; border-radius:14px; background:var(--surface-soft,#eef3e9); }
.my-events-team-copy { flex:1; min-width:0; display:flex; flex-direction:column; gap:5px; overflow-wrap:anywhere; }
.my-events-team .text-button { flex:none; }
.my-events-metrics { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; margin-bottom:24px; }
.my-events-metrics > view { display:flex; flex-direction:column; align-items:center; padding:18px 8px; gap:6px; font-size:13px; color:var(--muted); }
.my-events-number { font-size:30px; line-height:1.2; font-weight:650; color:var(--green); font-variant-numeric:tabular-nums; }
.my-events-filter { display:flex; flex-direction:column; gap:9px; margin-bottom:20px; max-width:580px; }
.my-events-select { flex:1; min-width:0; width:100%; appearance:none; border:0; outline:0; background:transparent; color:var(--ink); font:inherit; }
.my-events-select option { background:var(--surface); color:var(--ink); }
.my-events-select-wrap:focus-within { outline:2px solid var(--green); outline-offset:2px; }
.my-events-select-wrap .schedule-picker-icon { pointer-events:none; }
.my-events-detail-link { align-self:flex-start; }
.my-events-tabs { display:flex; gap:10px; border-bottom:1px solid var(--line); margin-bottom:20px; }
.my-events-tabs .ui-button { padding:12px 16px; border-radius:8px 8px 0 0; color:var(--muted); background:transparent; border-bottom:3px solid transparent; }
.my-events-tabs .is-active { color:var(--green); border-bottom-color:var(--green); font-weight:600; }
.my-events-list-title { gap:10px; align-items:flex-start; flex-wrap:wrap; }
.my-events-list-title .h3 { overflow-wrap:anywhere; }
.my-events-match-grid,.my-events-competition-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:16px; }
.my-events-competition { min-width:0; display:flex; flex-direction:column; gap:12px; padding:20px; }
.my-events-competition-title { display:flex; align-items:flex-start; gap:10px; overflow-wrap:anywhere; }
.my-events-competition-title .h3 { min-width:0; flex:1; }
.my-events-card-actions { display:flex; gap:10px; flex-wrap:wrap; margin-top:auto; }
.my-events-more { margin:22px auto; }
.my-events-footnote { display:flex; flex-direction:column; align-items:flex-start; gap:8px; margin-top:26px; color:var(--muted); font-size:13px; line-height:1.8; }
.my-events-notice { color:var(--green); margin-bottom:16px; font-size:14px; }
.my-events-error { margin-bottom:16px; }
.empty-state .small-text { max-width:540px; line-height:1.9; overflow-wrap:anywhere; }
@media(max-width:600px) { .my-events-match-grid,.my-events-competition-grid { grid-template-columns:minmax(0,1fr); } .my-events-team { flex-wrap:wrap; } .my-events-team .text-button { margin-left:auto; } .my-events-metrics { gap:8px; } .my-events-number { font-size:26px; } }
</style>
