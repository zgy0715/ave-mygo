<script setup>
import { computed, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import CoverArt from '@/components/CoverArt.vue'
import FavoriteButton from '@/components/FavoriteButton.vue'
import EmptyState from '@/components/EmptyState.vue'
import PageBack from '@/components/PageBack.vue'
import { MODE_LABELS, usePlayerStore } from '@/stores/player'
import { slugByBandId } from '@/utils/band'
import { formatDuration, hasSource } from '@/utils/playback'

/**
 * 全屏播放页（docs/22 阶段 C）：
 * - 大封面 + 曲目信息 + 进度拖动 + 传输控制 + 播放模式 + 队列
 * - 快捷键：空格 播放/暂停、←/→ 快退/快进 5 秒、Shift+←/→ 切歌、M 静音
 * - 只读/操作现有播放器 store；没有队列时给出回曲库入口
 */
const player = usePlayerStore()
const currentSlug = computed(() => slugByBandId(player.current?.bandId))

const dragging = ref(false)
const dragPct = ref(0)
const shownPct = computed(() => (dragging.value ? dragPct.value : player.progressPct))
const curText = computed(() => formatDuration(player.position))
const durText = computed(() => (player.hasMediaDuration ? formatDuration(player.mediaDuration) : '--:--'))
const dragTimeText = computed(() => (dragging.value
  ? formatDuration((dragPct.value / 100) * player.mediaDuration)
  : curText.value))

watch(() => player.current?.entryId, () => { dragging.value = false })

function pctFromEvent(e) {
  const rect = e.currentTarget.getBoundingClientRect()
  if (!rect.width) return 0
  return Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100))
}
function onSeekDown(e) {
  if (!player.canSeek) return
  dragging.value = true
  dragPct.value = pctFromEvent(e)
  e.currentTarget.setPointerCapture?.(e.pointerId)
}
function onSeekMove(e) { if (dragging.value) dragPct.value = pctFromEvent(e) }
function onSeekUp(e) {
  if (!dragging.value) return
  player.seek(dragPct.value)
  dragging.value = false
  e.currentTarget.releasePointerCapture?.(e.pointerId)
}
function onSeekKey(e) {
  if (!player.canSeek) return
  if (e.key === 'ArrowRight') { e.preventDefault(); player.seek(Math.min(100, player.progressPct + 5)) }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); player.seek(Math.max(0, player.progressPct - 5)) }
}

const playLabel = computed(() => ({
  loading: '加载中', playing: '暂停', paused: '继续试听', waiting: '继续试听',
  error: '重试', ended: '重新播放', idle: '播放',
}[player.state] || '播放'))
const modeLabel = computed(() => MODE_LABELS[player.playbackMode] || '顺序播放')

const statusText = computed(() => {
  if (player.state === 'waiting') return '浏览器阻止了自动播放，点击继续试听'
  if (player.state === 'error') return `加载失败${player.errorMessage ? `：${player.errorMessage}` : ''}`
  if (player.state === 'ended') return player.endReason === 'no-playable' ? '暂无可试听歌曲' : '本队列已播放完毕'
  if (player.state === 'loading') return '加载中…'
  if (player.state === 'idle') return '已加入队列，点击播放开始'
  return ''
})
</script>

<template>
  <div class="wrap pb-12 pt-28 md:pt-20">
    <PageBack label="首页" fallback="/" />

    <template v-if="player.current">
      <div class="mx-auto max-w-3xl">
        <p class="micro-accent mb-4 text-center">NOW PLAYING — 全屏播放</p>

        <div class="flex flex-col items-center gap-8 md:flex-row md:items-start">
          <div class="w-52 shrink-0 sm:w-64 md:w-72">
            <CoverArt
              :title="player.current.title"
              :band="currentSlug"
              :cover-url="player.current.coverUrl || ''"
              class="aspect-square w-full shadow-xl"
              rounded="rounded-2xl"
            />
          </div>

          <div class="min-w-0 flex-1 text-center md:text-left">
            <p class="flex items-center justify-center gap-2 text-xs text-faint md:justify-start">
              <span>{{ player.queueSource || '播放队列' }}</span>
              <span v-if="player.current.encore" class="rounded bg-live/10 px-1.5 py-0.5 text-[10px] font-bold text-live">ENCORE</span>
              <span v-if="!hasSource(player.current)" class="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-700">无试听源</span>
            </p>
            <h1 class="serif mt-2 break-words text-2xl font-semibold sm:text-3xl">{{ player.current.title }}</h1>
            <p class="mt-1.5 text-sm text-dim">
              {{ player.current.bandName }}<span v-if="player.current.albumName"> · {{ player.current.albumName }}</span>
            </p>
            <div class="mt-3 flex items-center justify-center md:justify-start">
              <FavoriteButton type="SONG" :id="player.current.id" :size="18" />
              <span class="ml-2 text-xs text-faint">收藏这首歌</span>
            </div>

            <!-- 进度 -->
            <div class="mt-6">
              <div
                class="group relative flex h-8 cursor-pointer items-center"
                :class="!player.canSeek && 'cursor-default'"
                role="slider"
                aria-label="试听进度"
                :aria-valuemin="0"
                :aria-valuemax="100"
                :aria-valuenow="Math.round(shownPct)"
                :aria-disabled="!player.canSeek"
                :tabindex="player.canSeek ? 0 : -1"
                @pointerdown="onSeekDown"
                @pointermove="onSeekMove"
                @pointerup="onSeekUp"
                @pointercancel="onSeekUp"
                @keydown="onSeekKey"
              >
                <div class="h-1.5 w-full rounded-full bg-line-strong/60">
                  <div class="h-1.5 rounded-full bg-primary transition-[width] duration-100" :style="{ width: shownPct + '%' }" />
                </div>
                <span
                  class="absolute h-3.5 w-3.5 -translate-x-1/2 rounded-full bg-primary shadow transition-opacity"
                  :class="dragging ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'"
                  :style="{ left: shownPct + '%' }"
                />
              </div>
              <div class="flex items-center justify-between text-[11px] text-faint tabular">
                <span>{{ dragTimeText }}</span>
                <span>{{ durText }}</span>
              </div>
            </div>

            <!-- 控制 -->
            <div class="mt-5 flex items-center justify-center gap-4 md:justify-start">
              <button class="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-dim transition hover:text-ink" aria-label="上一首" title="上一首 (Shift+←)" @click="player.prev">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M6 6h2v12H6zm3.5 6 8.5 6V6z" /></svg>
              </button>
              <button
                class="flex h-14 w-14 cursor-pointer items-center justify-center rounded-full bg-primary text-white shadow-md transition hover:bg-primary-strong disabled:opacity-70"
                :aria-label="playLabel"
                :title="playLabel"
                :disabled="player.isLoading"
                @click="player.toggle()"
              >
                <svg v-if="player.isLoading" class="animate-spin" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 3a9 9 0 1 0 9 9" /></svg>
                <svg v-else-if="!player.isPlaying" width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
                <svg v-else width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" /></svg>
              </button>
              <button class="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-dim transition hover:text-ink" aria-label="下一首" title="下一首 (Shift+→)" @click="player.next">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M16 6h2v12h-2zM6 18l8.5-6L6 6z" /></svg>
              </button>
            </div>

            <div class="mt-4 flex flex-wrap items-center justify-center gap-2 md:justify-start">
              <button class="btn-ghost !px-3 !py-1.5 !text-xs" :title="modeLabel" :aria-label="`播放模式：${modeLabel}`" @click="player.cycleMode">
                {{ modeLabel }}
              </button>
              <button class="btn-ghost !px-3 !py-1.5 !text-xs" :aria-label="player.muted ? '取消静音' : '静音'" @click="player.toggleMute">
                {{ player.muted ? '取消静音' : '静音' }} (M)
              </button>
              <button
                v-if="player.state === 'error'"
                class="btn-ghost !px-3 !py-1.5 !text-xs"
                @click="player.retry()"
              >重试</button>
              <button
                v-if="player.state === 'error'"
                class="btn-ghost !px-3 !py-1.5 !text-xs"
                @click="player.skip()"
              >跳过</button>
            </div>

            <p v-if="statusText" class="mt-3 text-xs text-dim" role="status">{{ statusText }}</p>
          </div>
        </div>

        <!-- 快捷操作提示 -->
        <p class="mt-8 text-center text-[11px] text-faint">
          空格 播放/暂停 · ←/→ 快退/快进 5 秒 · Shift+←/→ 上一首/下一首 · M 静音
        </p>

        <!-- 队列 -->
        <div class="mt-8">
          <div class="mb-2 flex items-center justify-between">
            <h2 class="text-sm font-semibold">播放队列 <span class="font-normal text-faint">（{{ player.queue.length }}）</span></h2>
            <button class="cursor-pointer text-xs text-faint underline underline-offset-2 hover:text-dim" @click="player.stop()">清空队列</button>
          </div>
          <ul class="card max-h-[50vh] divide-y divide-line overflow-y-auto">
            <li
              v-for="(s, i) in player.queue"
              :key="s.entryId"
              class="flex items-center gap-2 pr-2 transition hover:bg-base"
              :class="i === player.currentIndex && 'bg-base/70'"
            >
              <button class="flex min-w-0 flex-1 cursor-pointer items-center gap-3 px-3 py-2.5 text-left" :aria-label="`播放第 ${i + 1} 首：${s.title}`" @click="player.playAt(i)">
                <span class="mono w-6 shrink-0 text-center text-xs text-faint">
                  <template v-if="i === player.currentIndex && player.isPlaying">▶</template>
                  <template v-else-if="i === player.currentIndex">❚❚</template>
                  <template v-else>{{ i + 1 }}</template>
                </span>
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-sm" :class="i === player.currentIndex && 'font-medium text-primary'">{{ s.title }}</span>
                  <span class="block truncate text-[11px] text-faint">
                    {{ s.albumName || '未收录单曲' }}
                    <span v-if="s.encore" class="ml-1 text-live">ENCORE</span>
                    <span v-if="!hasSource(s)" class="ml-1 text-amber-700">· 暂无试听</span>
                  </span>
                </span>
              </button>
            </li>
          </ul>
        </div>

        <div class="mt-8 text-center">
          <RouterLink to="/songs" class="btn-ghost !px-4 !py-2 !text-xs">去歌曲库发现更多 →</RouterLink>
        </div>
      </div>
    </template>

    <EmptyState
      v-else
      icon="♫"
      text="还没有在听的歌"
      hint="去歌曲库挑一首试试，或者从本机恢复上次队列"
      action-text="去歌曲库"
      @action="$router.push('/songs')"
    />
  </div>
</template>
