<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { dismissGate } from '@/utils/loginGate'

/**
 * 登录引导弹窗（docs/22 N03）：
 * - 标题按动作写清楚：「登录后可加入歌单 / 收藏 / 评论 / 购票」
 * - 打开时把焦点移入弹窗，Tab 在弹窗内循环，Esc 关闭，关闭后焦点回到触发按钮
 * - 「取消」只关闭本次；「本次不再提醒」写入 sessionStorage，会话内不再弹
 * - 去登录保留当前地址与筛选条件（redirect=route.fullPath）
 */
const props = defineProps({
  open: { type: Boolean, default: false },
  action: { type: String, default: '继续操作' },   // 购票 / 收藏 / 加入歌单 / 评论
})
const emit = defineEmits(['update:open'])

const route = useRoute()
const router = useRouter()
const dialogEl = ref(null)
let lastFocused = null

const hint = computed(() => ({
  购票: '登录后即可选座下单、查看订单与倒计时支付。',
  收藏: '登录后即可收藏歌曲与演出，随时找回。',
  加入歌单: '登录后即可创建歌单，把喜欢的歌收在一起。',
  保存为歌单: '登录后即可把本场曲序保存到自己的歌单。',
  评论: '登录后即可参与评论，和大家一起聊歌。',
}[props.action] || '登录后即可使用该功能。'))

function close() {
  emit('update:open', false)
}

function goLogin() {
  close()
  router.push({ path: '/login', query: { redirect: route.fullPath } })
}

/** 本次不再提醒：本会话内不再弹（与「取消」区分） */
function dismissForever() {
  dismissGate()
  close()
}

function focusables() {
  if (!dialogEl.value) return []
  return Array.from(dialogEl.value.querySelectorAll(
    'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
  ))
}

function onKeydown(e) {
  if (!props.open) return
  if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    close()
    return
  }
  if (e.key !== 'Tab') return
  const list = focusables()
  if (!list.length) return
  const first = list[0]
  const last = list[list.length - 1]
  const active = document.activeElement
  if (active === dialogEl.value || !dialogEl.value?.contains(active)) {
    e.preventDefault()
    ;(e.shiftKey ? last : first).focus()
    return
  }
  if (e.shiftKey) {
    if (active === first) {
      e.preventDefault()
      last.focus()
    }
  } else if (active === last) {
    e.preventDefault()
    first.focus()
  }
}

watch(() => props.open, async (v) => {
  if (v) {
    lastFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null
    await nextTick()
    dialogEl.value?.focus()
  } else {
    const el = lastFocused
    lastFocused = null
    if (el && document.contains(el) && typeof el.focus === 'function') el.focus()
  }
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[80] flex items-center justify-center bg-black/45 p-4"
      @click.self="close"
    >
      <div
        ref="dialogEl"
        class="card w-full max-w-sm p-6 text-center outline-none"
        role="dialog"
        aria-modal="true"
        aria-labelledby="login-gate-title"
        tabindex="-1"
        @keydown="onKeydown"
      >
        <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 15v2m-6 4h12a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2zM8 10V7a4 4 0 0 1 8 0v3" />
          </svg>
        </div>
        <h2 id="login-gate-title" class="serif mt-4 text-lg font-semibold">登录后可{{ action }}</h2>
        <p class="mt-1.5 text-sm text-dim">{{ hint }}</p>

        <div class="mt-6 space-y-2">
          <button class="btn-primary w-full" @click="goLogin">去登录</button>
          <button class="btn-ghost w-full" @click="close">取消</button>
        </div>
        <button
          class="mt-4 cursor-pointer text-xs text-faint underline underline-offset-2 transition hover:text-dim"
          @click="dismissForever"
        >本次不再提醒</button>
      </div>
    </div>
  </Teleport>
</template>
