<script setup lang="ts">
// Remove native component hosts so flex/grid layout matches H5; accept app-level design classes.
defineOptions({ options: { virtualHost: true, styleIsolation: 'apply-shared' } })
import { ref, watch } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import CompetitionList from '@/components/CompetitionList.vue'
import PublicStandings from '@/components/PublicStandings.vue'
import PublicSchedule from '@/components/PublicSchedule.vue'
import PublicTeamFinder from '@/components/PublicTeamFinder.vue'

const props = defineProps<{ initialView?: string }>()
type TournamentMode = 'competitions' | 'live-schedule' | 'bracket' | 'real-teams'

function resolveMode(value?: string): TournamentMode {
  switch (value) {
    // Keep older navigation targets on the corresponding public business page.
    case 'schedule':
    case 'live-schedule':
      return 'live-schedule'
    case 'teams':
    case 'real-teams':
      return 'real-teams'
    case 'bracket':
      return 'bracket'
    default:
      return 'competitions'
  }
}

const mode = ref<TournamentMode>(resolveMode(props.initialView))
watch(() => props.initialView, value => { mode.value = resolveMode(value) })
</script>

<template>
  <view class="inner-page">
    <view class="page-heading">
      <view>
        <text class="eyebrow">THE MATCHDAY</text>
        <text class="page-title">每一场，都为热爱。</text>
        <text class="page-description">了解赛事安排，关注晋级对阵，认识参赛球队。</text>
      </view>
      <view class="page-emblem"><AppIcon name="ball" :size="46" tone="green" /></view>
    </view>
    <view class="page-tabs tournament-tabs">
      <button class="ui-button" :class="{ active: mode === 'competitions' }" @click="mode = 'competitions'">赛事信息</button>
      <button hover-class="none" role="button" tabindex="0" class="ui-button" :class="{ active: mode === 'live-schedule' }" @click="mode = 'live-schedule'">
        <AppIcon name="calendar" :tone="mode === 'live-schedule' ? 'green' : 'muted'" :size="18" />赛程信息
      </button>
      <button hover-class="none" role="button" tabindex="0" class="ui-button" :class="{ active: mode === 'bracket' }" @click="mode = 'bracket'">
        <AppIcon name="bracket" :tone="mode === 'bracket' ? 'green' : 'muted'" :size="18" />晋级对阵
      </button>
      <button role="button" tabindex="0" hover-class="none" class="ui-button" :class="{ active: mode === 'real-teams' }" @click="mode = 'real-teams'">
        <AppIcon name="heart" :tone="mode === 'real-teams' ? 'green' : 'muted'" :size="18" />参赛球队
      </button>
    </view>
    <CompetitionList v-if="mode === 'competitions'" />
    <PublicSchedule v-else-if="mode === 'live-schedule'" />
    <PublicTeamFinder v-else-if="mode === 'real-teams'" />
    <PublicStandings v-else-if="mode === 'bracket'" advancement-only />
  </view>
</template>

<style scoped>
/* Keep horizontal swiping without flashing scrollbars during the first layout. */
.tournament-tabs { overflow-y: hidden; scrollbar-width: none; }
.tournament-tabs::-webkit-scrollbar { display: none; width: 0; height: 0; }
.tournament-tabs > button { margin-bottom: 0; }
</style>
