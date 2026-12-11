<script setup lang="ts">
import { getCurrentInstance, nextTick, onMounted, watch, ref } from 'vue'
import qrcode from 'qrcode-generator'

const props = defineProps<{ value: string }>()
const owner = getCurrentInstance()?.proxy
const error = ref(false)
const size = 196

async function draw() {
  await nextTick()
  try {
    const qr = qrcode(0, 'M')
    qr.addData(props.value, 'Byte')
    qr.make()
    const count = qr.getModuleCount(), cell = Math.floor(size / (count + 8)), margin = Math.floor((size - cell * count) / 2)
    const ctx = uni.createCanvasContext('personal-activity-code', owner)
    ctx.setFillStyle('#ffffff')
    ctx.fillRect(0, 0, size, size)
    ctx.setFillStyle('#000000')
    for (let row = 0; row < count; row++) for (let col = 0; col < count; col++) {
      if (qr.isDark(row, col)) ctx.fillRect(margin + col * cell, margin + row * cell, cell, cell)
    }
    ctx.draw()
    error.value = false
  } catch { error.value = true }
}

onMounted(draw)
watch(() => props.value, draw)
</script>

<template>
  <view class="activity-code">
    <canvas canvas-id="personal-activity-code" class="code-canvas" aria-label="个人活动签到二维码" />
    <button v-if="error" class="ui-button outline-button" @click="draw">重新生成活动码</button>
  </view>
</template>

<style scoped>
.activity-code { display:grid; justify-items:center; gap:8px; }
.code-canvas { display:block; width:196px; height:196px; background:#fff; }
</style>
