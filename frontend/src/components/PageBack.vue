<script setup>
import { ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'

/**
 * 页面返回控件（docs/22 N02）：
 * - 有站内历史：主按钮「返回上一页」（router.back），旁边给一个直达 fallback 列表的独立链接
 *   文案与实际落点一致（不再用「返回歌曲库」的文案走 back 回到上一首歌）
 * - 直链 / 新标签进入（无站内历史）：只显示「返回XX」，直达 fallback
 */
const props = defineProps({
  /** 兜底页面名称：歌曲库 / 乐队列表 / 演出列表 / 首页 … */
  label: { type: String, default: '列表' },
  fallback: { type: String, default: '/' },
})
const router = useRouter()
const route = useRoute()
const hasSiteHistory = ref(false)

function sync() {
  hasSiteHistory.value = !!window.history.state?.back
}
watch(() => route.fullPath, sync, { immediate: true })

function goBack() {
  if (hasSiteHistory.value) router.back()
  else router.push(props.fallback)
}
</script>

<template>
  <div class="fixed left-4 top-[4.75rem] z-30 flex items-center gap-1.5">
    <button
      class="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-line bg-surface/90 px-3.5 text-sm text-dim backdrop-blur transition-colors duration-300 hover:border-line-strong hover:text-primary"
      @click="goBack"
    >
      <span aria-hidden="true">←</span>
      {{ hasSiteHistory ? '返回上一页' : `返回${label}` }}
    </button>
    <RouterLink
      v-if="hasSiteHistory"
      :to="fallback"
      class="inline-flex h-9 items-center rounded-full border border-line bg-surface/90 px-3 text-xs text-dim backdrop-blur transition-colors duration-300 hover:border-line-strong hover:text-primary"
      :aria-label="`直达${label}`"
    >
      {{ label }}
    </RouterLink>
  </div>
</template>
