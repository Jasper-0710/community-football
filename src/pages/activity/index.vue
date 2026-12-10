<script setup lang="ts">
import { ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import AppShell from '@/components/AppShell.vue'
import ActivityList from '@/components/ActivityList.vue'
const list=ref<InstanceType<typeof ActivityList>|null>(null)
onShow(()=>{void list.value?.load()})
function back(){uni.navigateBack({fail:()=>uni.reLaunch({url:'/pages/index/index'})})}
</script>
<template><AppShell detail live><view class="activities-page"><button role="button" tabindex="0" hover-class="none" class="ui-button breadcrumb" @click="back">← 返回首页</button><ActivityList ref="list"/></view></AppShell></template>
<style scoped>.activities-page { padding-top:24px; padding-bottom:40px; }</style>
