<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { MODE_LABELS, usePlayerStore } from '@/stores/player'
import { useUiStore } from '@/stores/ui'
import CoverArt from '@/components/CoverArt.vue'
import FavoriteButton from '@/components/FavoriteButton.vue'
import { slugByBandId } from '@/utils/band'
import { formatDuration, hasSource } from '@/utils/playback'

/**
 * 全局底部播放条（docs/22 V03 / M03）：
 * - 只读播放器 store：进度/总时长用真实媒体片段时长（未知显示 --:-- 并禁用拖动）
 * - 状态如实展示：加载中 / 播放中 / 已暂停 / 等待用户继续 / 加载失败 / 已播完
 * - 桌面：左曲目+收藏 / 中控制+进度 / 右音量+队列+收起；手机：当前曲 + 播放 + 下一首 + 队列
 * - 队列抽屉：条目按 entryId 定位（允许同一首歌重复出现），移除按钮常驻 44×44
 * - 队列打开时通过 ui store 收起助手悬浮球，避免遮挡
 */
const player = usePlayerStore()
const ui = useUiStore()

const currentSlug = computed(() => slugByBandId(player.current?.bandId))

const showQueue = computed({
  get: () => ui.queueOpen,
  set: (v) => ui.setQueueOpen(v),
})
watch(() => player.current, (c) => { if (!c) ui.setQueueOpen(false) })
watch(() => player.barCollapsed, (v) => { if (v) ui.setQueueOpen(false) })

/* ===== 系统媒体控制（Media Session，支持的设备/浏览器生效） ===== */
function syncMediaSession() {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
  try {
    const s = navigator.mediaSession
    const c = player.current
    if (!c) { s.metadata = null; s.playbackState = 'none'; return }
    let artwork = []
    try { if (c.coverUrl) artwork = [{ src: new URL(c.coverUrl, window.location.href).href, sizes: '512x512' }] } catch { artwork = [] }
    if (typeof window.MediaMetadata !== 'function') return
    s.metadata = new window.MediaMetadata({
      title: c.title || '', artist: c.bandName || '', album: c.albumName || '', artwork,
    })
    s.playbackState = player.isPlaying ? 'playing' : player.isPaused || player.isLoading || player.isWaiting ? 'paused' : 'none'
  } catch { /* 忽略 */ }
}
function bindMediaActions() {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
  const s = navigator.mediaSession
  const set = (action, fn) => { try { s.setActionHandler(action, fn) } catch { /* 该动作不支持 */ } }
  const nudge = (delta) => {
    if (!player.canSeek) return
    player.seek(Math.max(0, Math.min(100, player.progressPct + (delta / player.mediaDuration) * 100)))
  }
  set('play', () => { if (!player.isPlaying) player.toggle() })
  set('pause', () => player.pause())
  set('previoustrack', () => player.prev())
  set('nexttrack', () => player.next())
  set('seekbackward', () => nudge(-5))
  set('seekforward', () => nudge(5))
  set('seekto', (d) => {
    if (d && Number.isFinite(d.seekTime) && player.mediaDuration) player.seek((d.seekTime / player.mediaDuration) * 100)
  })
}
watch(() => [player.current?.entryId, player.current?.id, player.state], syncMediaSession, { immediate: true })

/* ===== 桌面键盘快捷键（docs/22 阶段 C）：空白暂停 / ←→ 快退进 5s / Shift+←→ 切歌 / M 静音 ===== */
function isInteractive(el) {
  if (!el) return false
  const tag = (el.tagName || '').toLowerCase()
  return ['input', 'textarea', 'select', 'button', 'a'].includes(tag) || el.isContentEditable
}
function onGlobalKey(e) {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return
  if (isInteractive(e.target)) return
  if (document.querySelector('[role="dialog"]')) return
  if (e.code === 'Space') {
    if (!player.current) return
    e.preventDefault()
    player.toggle()
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    if (!player.current) return
    if (e.shiftKey) {
      e.preventDefault()
      player[e.key === 'ArrowLeft' ? 'prev' : 'next']()
    } else if (player.canSeek) {
      e.preventDefault()
      const step = (5 / player.mediaDuration) * 100
      player.seek(Math.max(0, Math.min(100, player.progressPct + (e.key === 'ArrowLeft' ? -step : step))))
    }
  } else if (e.key === 'm' || e.key === 'M') {
    if (!player.current) return
    e.preventDefault()
    player.toggleMute()
  }
}

onMounted(() => {
  bindMediaActions()
  window.addEventListener('keydown', onGlobalKey)
})
onBeforeUnmount(() => {
  ui.setQueueOpen(false)
  window.removeEventListener('keydown', onGlobalKey)
})

function clearQueue() {
  ui.setQueueOpen(false)
  player.stop()
}

/* ===== 进度：实际媒体时长（未知则禁用拖动） ===== */
const dragging = ref(false)
const dragPct = ref(0)

const shownPct = computed(() => (dragging.value ? dragPct.value : player.progressPct))
const canSeek = computed(() => player.canSeek)
const curText = computed(() => formatDuration(player.position))
const durText = computed(() => (player.hasMediaDuration ? formatDuration(player.mediaDuration) : '--:--'))
const dragTimeText = computed(() => (
  dragging.value ? formatDuration((dragPct.value / 100) * player.mediaDuration) : curText.value
))

watch(() => player.current?.entryId, () => { dragging.value = false })

function pctFromEvent(e) {
  const rect = e.currentTarget.getBoundingClientRect()
  if (!rect.width) return 0
  return Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100))
}
function onSeekDown(e) {
  if (!canSeek.value) return
  dragging.value = true
  dragPct.value = pctFromEvent(e)
  e.currentTarget.setPointerCapture?.(e.pointerId)
}
function onSeekMove(e) {
  if (dragging.value) dragPct.value = pctFromEvent(e)
}
function onSeekUp(e) {
  if (!dragging.value) return
  player.seek(dragPct.value)
  dragging.value = false
  e.currentTarget.releasePointerCapture?.(e.pointerId)
}
function onSeekKey(e) {
  if (!canSeek.value) return
  if (e.key === 'ArrowRight') { e.preventDefault(); player.seek(Math.min(100, player.progressPct + 5)) }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); player.seek(Math.max(0, player.progressPct - 5)) }
  else if (e.key === 'Home') { e.preventDefault(); player.seek(0) }
  else if (e.key === 'End') { e.preventDefault(); player.seek(100) }
}

/* ===== 主按钮语义：随状态变化 ===== */
const playLabel = computed(() => ({
  loading: '加载中',
  playing: '暂停',
  paused: '继续播放',
  waiting: '继续试听',
  error: '重试',
  ended: '重新播放',
  idle: '播放',
}[player.state] || '播放'))

const pillStatus = computed(() => ({
  loading: '加载中…',
  playing: '播放中',
  paused: '已暂停',
  waiting: '等待继续试听',
  error: '加载失败',
  ended: player.endReason === 'no-playable' ? '暂无可试听歌曲' : '已播放完毕',
  idle: '已加入队列',
}[player.state] || ''))

const modeLabel = computed(() => MODE_LABELS[player.playbackMode] || '顺序播放')

/* ===== 音量：自定义拖拽 ===== */
const volDragging = ref(false)
function volPctFromEvent(e) {
  const rect = e.currentTarget.getBoundingClientRect()
  if (!rect.width) return 0
  return Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100))
}
function onVolDown(e) {
  volDragging.value = true
  player.setVolume(volPctFromEvent(e) / 100)
  e.currentTarget.setPointerCapture?.(e.pointerId)
}
function onVolMove(e) {
  if (volDragging.value) player.setVolume(volPctFromEvent(e) / 100)
}
function onVolUp(e) {
  volDragging.value = false
  e.currentTarget.releasePointerCapture?.(e.pointerId)
}
</script>

<template>
  <transition enter-active-class="transition duration-200" enter-from-class="translate-y-full">
    <div
      v-if="player.current && !player.barCollapsed"
      class="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 backdrop-blur"
    >
      <!-- 队列操作提示（可撤销） -->
      <transition enter-active-class="transition duration-200" enter-from-class="opacity-0 translate-y-1" leave-active-class="transition duration-200" leave-to-class="opacity-0">
        <div
          v-if="player.notice"
          class="pointer-events-none absolute -top-11 left-1/2 flex max-w-[calc(100vw-1.5rem)] -translate-x-1/2 items-center gap-2 rounded-full bg-ink/85 px-3.5 py-1.5 text-xs text-white shadow-lg"
          role="status"
        >
          <span class="truncate">{{ player.notice }}</span>
          <button
            v-if="player.canUndo"
            class="pointer-events-auto shrink-0 cursor-pointer underline decoration-white/60 underline-offset-2 hover:decoration-white"
            @click="player.undoQueueChange()"
          >撤销</button>
        </div>
      </transition>

      <!-- 队列抽屉 -->
      <div v-if="showQueue" class="border-b border-line bg-surface">
        <div class="wrap flex items-center justify-between gap-3 py-2.5">
          <p class="min-w-0 truncate text-sm font-semibold">
            播放队列 <span class="text-faint">（{{ player.queue.length }}）</span>
            <span v-if="player.queueSource" class="ml-1.5 text-xs font-normal text-faint">
              {{ player.queueSource }} · {{ player.playableCount }} 首可试听
            </span>
          </p>
          <div class="flex shrink-0 items-center gap-3">
            <button
              class="cursor-pointer rounded-md px-2 py-1 text-xs text-faint transition hover:bg-red-50 hover:text-red-500"
              title="清空队列并停止播放"
              @click="clearQueue"
            >清空</button>
            <button
              class="cursor-pointer rounded-md px-2 py-1 text-xs text-faint transition hover:bg-base hover:text-dim"
              @click="showQueue = false"
            >收起</button>
          </div>
        </div>
        <ul class="wrap max-h-[42vh] overflow-y-auto overscroll-contain pb-3 sm:max-h-64">
          <li
            v-for="(s, i) in player.queue"
            :key="s.entryId"
            class="flex items-center gap-1 rounded-lg transition hover:bg-base"
            :class="i === player.currentIndex && 'bg-base/70'"
          >
            <button
              class="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-2 text-left"
              :aria-label="`播放队列第 ${i + 1} 项：${s.title}`"
              @click="player.playAt(i)"
            >
              <span class="mono w-6 shrink-0 text-center text-xs text-faint">
                <template v-if="i === player.currentIndex && player.isPlaying">▶</template>
                <template v-else-if="i === player.currentIndex">❚❚</template>
                <template v-else>{{ i + 1 }}</template>
              </span>
              <span class="min-w-0 flex-1">
                <span
                  class="block truncate text-sm"
                  :class="i === player.currentIndex && 'font-medium text-primary'"
                >{{ s.title }}</span>
                <span class="block truncate text-[11px] text-faint">
                  {{ s.albumName || '未收录单曲' }}
                  <span v-if="s.encore" class="ml-1 rounded bg-live/10 px-1 text-[9px] font-bold text-live">ENCORE</span>
                  <span v-if="!hasSource(s)" class="ml-1 text-amber-700">· 暂无试听</span>
                </span>
              </span>
              <span v-if="i === player.currentIndex" class="shrink-0 pr-1 text-[10px] text-primary">正在播放</span>
            </button>
            <button
              class="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-faint transition hover:bg-surface hover:text-red-500"
              :aria-label="`从队列移除《${s.title}》`"
              title="从队列移除"
              @click="player.removeAt(i)"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </li>
        </ul>
      </div>

      <div class="px-4 pb-[max(0.625rem,env(safe-area-inset-bottom))] pt-2.5 sm:px-8">
        <div class="flex items-center gap-2 sm:gap-3">
          <!-- 左：曲目信息 + 收藏 -->
          <div class="flex min-w-0 flex-1 items-center gap-2 sm:gap-3 md:w-56 md:flex-none lg:w-64">
            <RouterLink
              :to="`/songs/${player.current.id}`"
              class="group/info flex min-w-0 flex-1 items-center gap-3 md:flex-none"
              :title="`查看《${player.current.title}》详情`"
            >
              <CoverArt
                :title="player.current.title"
                :band="currentSlug"
                :cover-url="player.current.coverUrl || ''"
                class="hidden h-11 w-11 shrink-0 transition-opacity group-hover/info:opacity-85 sm:flex"
                rounded="rounded-md"
              />
              <span class="block min-w-0 flex-1 md:w-40 lg:w-48">
                <span class="flex min-w-0 items-center gap-1.5">
                  <span class="truncate text-sm font-semibold transition-colors group-hover/info:text-primary">{{ player.current.title }}</span>
                  <span class="shrink-0 rounded border border-line px-1 py-0.5 text-[9px] font-normal text-faint">试听</span>
                </span>
                <span class="block truncate text-xs text-faint">{{ player.current.albumName || player.current.bandName }}</span>
              </span>
            </RouterLink>
            <span class="hidden shrink-0 sm:inline-flex">
              <FavoriteButton type="SONG" :id="player.current.id" :size="14" />
            </span>
          </div>

          <!-- 中：播放控制 + 进度（桌面） -->
          <div class="flex shrink-0 items-center gap-0.5 sm:gap-1 md:flex-1 md:gap-2">
            <button
              class="hidden h-8 w-8 cursor-pointer items-center justify-center rounded-full text-dim transition hover:text-ink sm:flex"
              aria-label="上一首"
              title="上一首"
              @click="player.prev"
            >
              <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="M6 6h2v12H6zm3.5 6 8.5 6V6z" /></svg>
            </button>
            <button
              class="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full bg-primary text-white shadow-sm transition hover:bg-primary-strong disabled:opacity-70"
              :aria-label="playLabel"
              :title="playLabel"
              :disabled="player.isLoading"
              @click="player.toggle"
            >
              <svg v-if="player.isLoading" class="animate-spin" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
                <path d="M12 3a9 9 0 1 0 9 9" />
              </svg>
              <svg v-else-if="!player.isPlaying" width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
              <svg v-else width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" /></svg>
            </button>
            <button
              class="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-dim transition hover:text-ink sm:h-8 sm:w-8"
              aria-label="下一首"
              title="下一首"
              @click="player.next"
            >
              <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><path d="M16 6h2v12h-2zM6 18l8.5-6L6 6z" /></svg>
            </button>

            <!-- 进度条（桌面） -->
            <div class="ml-2 hidden flex-1 items-center gap-3 md:flex">
              <span class="tabular w-10 shrink-0 text-right text-[11px] text-faint">{{ dragTimeText }}</span>
              <div
                class="group relative flex h-6 min-w-0 flex-1 items-center"
                :class="canSeek ? 'cursor-pointer' : 'cursor-default'"
                role="slider"
                aria-label="试听进度"
                :aria-valuemin="0"
                :aria-valuemax="100"
                :aria-valuenow="Math.round(shownPct)"
                :aria-disabled="!canSeek"
                :tabindex="canSeek ? 0 : -1"
                @pointerdown="onSeekDown"
                @pointermove="onSeekMove"
                @pointerup="onSeekUp"
                @pointercancel="onSeekUp"
                @keydown="onSeekKey"
              >
                <div class="h-[3px] w-full rounded-full bg-line-strong/60">
                  <div class="h-[3px] rounded-full bg-primary transition-[width] duration-100" :style="{ width: shownPct + '%' }" />
                </div>
                <span
                  class="absolute h-3 w-3 -translate-x-1/2 rounded-full bg-primary shadow transition-opacity"
                  :class="dragging ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'"
                  :style="{ left: shownPct + '%' }"
                />
              </div>
              <span class="tabular w-10 shrink-0 text-[11px] text-faint">{{ durText }}</span>
            </div>
          </div>

          <!-- 右：模式、音量、队列、收起 -->
          <div class="flex shrink-0 items-center gap-0.5 sm:gap-1">
            <button
              class="relative hidden h-8 w-8 cursor-pointer items-center justify-center rounded-full text-dim transition hover:text-ink sm:flex"
              :title="modeLabel"
              :aria-label="`播放模式：${modeLabel}`"
              @click="player.cycleMode"
            >
              <span v-if="player.playbackMode === 'order' || player.playbackMode === 'repeat'" class="relative flex items-center">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 8h11l-2.5-2.5M20 16H9l2.5 2.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
                <span v-if="player.playbackMode === 'repeat'" class="absolute -right-1.5 -bottom-1 text-[8px] font-bold text-primary">∞</span>
              </span>
              <span v-else-if="player.playbackMode === 'one'" class="relative flex items-center">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 8h11l-2.5-2.5M20 16H9l2.5 2.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
                <span class="absolute -right-1.5 -bottom-1 text-[8px] font-bold text-primary">1</span>
              </span>
              <svg v-else width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 7h4l3 10 3-14 3 10h5" stroke-linecap="round" stroke-linejoin="round" /></svg>
            </button>

            <!-- 音量（桌面宽屏） -->
            <div class="hidden items-center gap-2 lg:flex">
              <button
                class="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-dim transition hover:text-ink"
                :aria-label="player.muted ? '取消静音' : '静音'"
                :title="player.muted ? '取消静音' : '静音'"
                @click="player.toggleMute"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M4 9v6h4l5 4V5L8 9H4z" />
                  <path v-if="!player.muted && player.volume > 0.05" d="M16 8.5a5 5 0 0 1 0 7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
                  <path v-if="!player.muted && player.volume > 0.45" d="M18.5 6a8 8 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
                  <path v-if="player.muted || player.volume <= 0.05" d="M16 9l5 6M21 9l-5 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
                </svg>
              </button>
              <div
                class="group/vol relative flex h-6 w-24 cursor-pointer items-center"
                @pointerdown="onVolDown"
                @pointermove="onVolMove"
                @pointerup="onVolUp"
                @pointercancel="onVolUp"
              >
                <div class="h-[3px] w-full rounded-full bg-line-strong/60">
                  <div class="h-[3px] rounded-full bg-primary" :style="{ width: (player.muted ? 0 : player.volume * 100) + '%' }" />
                </div>
                <span
                  class="absolute h-2.5 w-2.5 -translate-x-1/2 rounded-full bg-primary shadow transition-opacity"
                  :class="volDragging ? 'opacity-100' : 'opacity-0 group-hover/vol:opacity-100'"
                  :style="{ left: (player.muted ? 0 : player.volume * 100) + '%' }"
                />
              </div>
              <span class="tabular w-6 shrink-0 text-[10px] text-faint">{{ Math.round((player.muted ? 0 : player.volume) * 100) }}</span>
            </div>

            <!-- 全屏播放页 -->
            <RouterLink
              to="/player"
              class="flex h-9 w-9 items-center justify-center rounded-full text-dim transition hover:bg-base hover:text-ink sm:h-8 sm:w-8"
              aria-label="全屏播放页"
              title="全屏播放页"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3m13 5h3a2 2 0 0 0 2-2v-3" /></svg>
            </RouterLink>

            <!-- 队列 -->
            <button
              class="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full transition sm:h-8 sm:w-8"
              :class="showQueue ? 'text-primary' : 'text-dim hover:text-ink'"
              :aria-label="showQueue ? '收起播放队列' : '展开播放队列'"
              :aria-expanded="showQueue"
              title="播放队列"
              @click="showQueue = !showQueue"
            >
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h11M4 12h11M4 17h7M19 8v8M17 14l2 2 2-2" /></svg>
            </button>

            <!-- 收起：只隐藏播放条，音乐继续（清空队列在抽屉里） -->
            <button
              class="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-faint transition hover:text-ink sm:h-8 sm:w-8"
              aria-label="收起播放条"
              title="收起播放条（音乐继续）"
              @click="player.collapseBar()"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6" /></svg>
            </button>
          </div>
        </div>

        <!-- 状态提示条：等待继续 / 加载失败 / 播放完毕 -->
        <div
          v-if="player.state === 'waiting' || player.state === 'error' || player.state === 'ended'"
          class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"
          :class="player.state === 'error' ? 'text-red-600' : 'text-dim'"
          role="status"
        >
          <template v-if="player.state === 'waiting'">
            <span>浏览器阻止了自动播放</span>
            <button class="cursor-pointer font-medium text-primary underline underline-offset-2" @click="player.toggle()">点击继续试听</button>
          </template>
          <template v-else-if="player.state === 'error'">
            <span class="min-w-0 truncate">《{{ player.current.title }}》加载失败{{ player.errorMessage ? `：${player.errorMessage}` : '' }}</span>
            <button class="cursor-pointer font-medium text-primary underline underline-offset-2" @click="player.retry()">重试</button>
            <button class="cursor-pointer font-medium underline underline-offset-2" @click="player.skip()">跳过</button>
            <RouterLink :to="`/songs/${player.current.id}`" class="cursor-pointer font-medium underline underline-offset-2">查看 MV / 官方链接</RouterLink>
          </template>
          <template v-else>
            <span>{{ player.endReason === 'no-playable' ? '暂无可试听歌曲' : '本队列已播放完毕' }}</span>
            <button class="cursor-pointer font-medium text-primary underline underline-offset-2" @click="player.replay()">重新播放</button>
          </template>
        </div>

        <!-- 进度条（移动端第二行） -->
        <div class="mt-1.5 flex items-center gap-2 md:hidden">
          <span class="tabular w-9 text-[10px] text-faint">{{ dragTimeText }}</span>
          <div
            class="relative flex h-6 flex-1 items-center"
            :class="canSeek ? 'cursor-pointer' : 'cursor-default'"
            role="slider"
            aria-label="试听进度"
            :aria-valuemin="0"
            :aria-valuemax="100"
            :aria-valuenow="Math.round(shownPct)"
            :aria-disabled="!canSeek"
            @pointerdown="onSeekDown"
            @pointermove="onSeekMove"
            @pointerup="onSeekUp"
            @pointercancel="onSeekUp"
          >
            <div class="h-[3px] w-full rounded-full bg-line-strong/60">
              <div class="h-[3px] rounded-full bg-primary" :style="{ width: shownPct + '%' }" />
            </div>
            <span class="absolute h-2.5 w-2.5 -translate-x-1/2 rounded-full bg-primary shadow" :class="dragging ? 'opacity-100' : 'opacity-0'" :style="{ left: shownPct + '%' }" />
          </div>
          <span class="tabular w-9 text-right text-[10px] text-faint">{{ durText }}</span>
        </div>
      </div>
    </div>
  </transition>

  <!-- 收起态：左下角「上拉展开」小条（音乐继续播放） -->
  <transition enter-active-class="transition duration-200" enter-from-class="opacity-0 translate-y-2">
    <button
      v-if="player.current && player.barCollapsed"
      class="group fixed bottom-4 left-4 z-40 flex max-w-[min(22rem,calc(100vw-2rem))] cursor-pointer items-center gap-2.5 rounded-full border border-line bg-surface/95 py-2 pl-2 pr-4 shadow-lg backdrop-blur transition hover:shadow-xl"
      title="展开播放条"
      aria-label="展开播放条"
      @click="player.expandBar()"
    >
      <span class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-white transition group-hover:-translate-y-0.5">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 15l6-6 6 6" /></svg>
      </span>
      <CoverArt
        :title="player.current.title"
        :band="currentSlug"
        :cover-url="player.current.coverUrl || ''"
        class="hidden h-7 w-7 shrink-0 sm:flex"
        rounded="rounded"
      />
      <span class="min-w-0 text-left">
        <span class="block truncate text-xs font-medium leading-tight">{{ player.current.title }}</span>
        <span class="tabular block text-[10px] leading-tight text-faint">
          {{ pillStatus }}{{ player.hasMediaDuration && ['playing', 'paused'].includes(player.state) ? ` ${curText}` : '' }}
        </span>
      </span>
    </button>
  </transition>
</template>
