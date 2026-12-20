<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import CoverArt from '@/components/CoverArt.vue'
import FavoriteButton from '@/components/FavoriteButton.vue'
import AddToPlaylistMenu from '@/components/AddToPlaylistMenu.vue'
import { usePlayerStore } from '@/stores/player'
import { slugByBandId } from '@/utils/band'
import { formatDuration, hasSource } from '@/utils/playback'

/**
 * 歌曲列表行（docs/22 M01 / V02）：
 * - 播放（封面 + 图标，手机常驻）/ 详情（标题链接）/ 收藏 / 更多，职责分明
 * - 手机：只保留一个常驻「更多」按钮，展开菜单提供 加入队列 / 下一首播放 / 收藏 / 加入歌单 / 移除
 *   —— 隐藏的桌面按钮在手机上不参与布局（不会挤占副标题、不可被误点）
 * - 桌面：鼠标悬停与键盘聚焦（group-focus-within）都能显示操作按钮
 */
const props = defineProps({
  song: { type: Object, required: true },
  subtitle: { type: String, default: '' },
  showBand: { type: Boolean, default: true },
  removable: { type: Boolean, default: false },
  sortable: { type: Boolean, default: false },
})
const emit = defineEmits(['play', 'remove', 'up', 'down'])

const player = usePlayerStore()
const menuOpen = ref(false)
const rootEl = ref(null)

const slug = computed(() => slugByBandId(props.song.bandId))
const BAND_THEME = {
  mygo: { color: '#2c7da0', soft: '#e3f0f7' },
  'ave-mujica': { color: '#6b4fa3', soft: '#efeaf7' },
  sumimi: { color: '#d4789f', soft: '#fbe9ef' },
}
const theme = computed(() => BAND_THEME[slug.value] || BAND_THEME.mygo)
const isCurrent = computed(() => player.current?.id === props.song.id)
const isCurrentPlaying = computed(() => isCurrent.value && player.isPlaying)

function closeMenu() { menuOpen.value = false }

function queueAction() {
  if (!hasSource(props.song)) {
    player.play(props.song)   // 只提示缺源，不打断当前播放
    closeMenu()
    return
  }
  player.addToQueue(props.song)
  closeMenu()
}
function nextAction() {
  player.addToQueue(props.song, true)
  closeMenu()
}
function removeAction() {
  closeMenu()
  emit('remove')
}

function onDocDown(e) {
  if (!menuOpen.value) return
  if (rootEl.value && !rootEl.value.contains(e.target)) closeMenu()
}
function onKey(e) {
  if (e.key === 'Escape') closeMenu()
}
onMounted(() => {
  document.addEventListener('pointerdown', onDocDown)
  document.addEventListener('keydown', onKey)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocDown)
  document.removeEventListener('keydown', onKey)
})
</script>

<template>
  <div ref="rootEl" class="group relative flex items-center gap-3 p-3 transition hover:bg-elevated focus-within:bg-elevated sm:gap-4 sm:px-4">
    <!-- 播放：封面 + 图标（手机常驻可见，桌面悬停/聚焦可见） -->
    <button
      class="relative shrink-0 cursor-pointer"
      :aria-label="isCurrentPlaying ? `暂停 ${song.title}` : `播放 ${song.title}`"
      :title="hasSource(song) ? (isCurrentPlaying ? '暂停' : '试听') : '暂无试听，查看详情'"
      @click="emit('play')"
    >
      <CoverArt :title="song.title" :band="slug" :cover-url="song.coverUrl || ''" class="h-11 w-11" rounded="rounded-md" />
      <span
        class="absolute inset-0 flex items-center justify-center rounded-md bg-black/45 text-white transition sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
        :class="isCurrentPlaying && 'sm:opacity-100'"
      >
        <svg v-if="!isCurrentPlaying" width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
        <svg v-else width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" /></svg>
      </span>
      <span v-if="!hasSource(song)" class="absolute -bottom-1 -right-1 rounded bg-amber-50 px-1 text-[9px] text-amber-700 shadow-sm">无源</span>
    </button>

    <!-- 详情：标题 + 副标题 -->
    <RouterLink :to="`/songs/${song.id}`" class="min-w-0 flex-1">
      <p class="truncate text-sm font-semibold" :class="isCurrent && 'text-primary'">{{ song.title }}</p>
      <p class="mt-0.5 truncate text-xs text-faint">{{ subtitle }}</p>
    </RouterLink>

    <!-- 乐队徽标（桌面） -->
    <span
      v-if="showBand"
      class="hidden rounded px-1.5 py-0.5 text-[11px] font-medium sm:inline"
      :style="{ background: theme.soft, color: theme.color }"
    >{{ song.bandName }}</span>

    <!-- 时长（桌面） -->
    <span class="tabular hidden w-12 text-right text-xs text-faint sm:block">{{ formatDuration(song.duration) }}</span>

    <!-- 桌面操作：悬停或键盘聚焦显示；手机不占位（hidden） -->
    <div class="hidden shrink-0 items-center gap-0.5 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100 sm:flex">
      <template v-if="sortable">
        <button
          class="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-faint transition hover:bg-base hover:text-primary"
          :aria-label="`上移 ${song.title}`"
          title="上移"
          @click="emit('up')"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
        </button>
        <button
          class="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-faint transition hover:bg-base hover:text-primary"
          :aria-label="`下移 ${song.title}`"
          title="下移"
          @click="emit('down')"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M6 13l6 6 6-6" /></svg>
        </button>
      </template>
      <button
        class="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-faint transition hover:bg-base hover:text-primary"
        aria-label="加入队列"
        title="加入队列"
        @click="player.addToQueue(song)"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14" /></svg>
      </button>
      <button
        class="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-faint transition hover:bg-base hover:text-primary"
        aria-label="下一首播放"
        title="下一首播放"
        @click="player.addToQueue(song, true)"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h9M4 12h9M4 17h6M17 8v9M17 17l3-3M17 17l-3-3" /></svg>
      </button>
      <FavoriteButton type="SONG" :id="song.id" :size="14" />
      <AddToPlaylistMenu :song-id="song.id" />
      <button
        v-if="removable"
        class="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-faint transition hover:bg-base hover:text-red-500 disabled:opacity-40"
        aria-label="从歌单移除"
        title="从歌单移除"
        @click="emit('remove')"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5 7h14M9 7V5h6v2M7 7l1 13h8l1-13" /></svg>
      </button>
    </div>

    <!-- 手机：常驻「更多」按钮（44×44 触控区） -->
    <div class="relative shrink-0 sm:hidden">
      <button
        class="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-dim transition hover:bg-base hover:text-ink"
        :aria-label="`更多操作：${song.title}`"
        aria-haspopup="menu"
        :aria-expanded="menuOpen"
        @click.stop="menuOpen = !menuOpen"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.7" /><circle cx="12" cy="12" r="1.7" /><circle cx="19" cy="12" r="1.7" /></svg>
      </button>

      <div
        v-if="menuOpen"
        class="absolute right-0 top-12 z-30 w-48 overflow-hidden rounded-xl border border-line bg-surface shadow-xl"
        role="menu"
      >
        <template v-if="sortable">
          <button class="flex w-full cursor-pointer items-center gap-2 px-3.5 py-2.5 text-left text-xs transition hover:bg-base" role="menuitem" @click="closeMenu(); emit('up')">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
            上移
          </button>
          <button class="flex w-full cursor-pointer items-center gap-2 px-3.5 py-2.5 text-left text-xs transition hover:bg-base" role="menuitem" @click="closeMenu(); emit('down')">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M6 13l6 6 6-6" /></svg>
            下移
          </button>
        </template>
        <button class="flex w-full cursor-pointer items-center gap-2 px-3.5 py-2.5 text-left text-xs transition hover:bg-base" role="menuitem" @click="queueAction">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14" /></svg>
          加入队列
        </button>
        <button class="flex w-full cursor-pointer items-center gap-2 px-3.5 py-2.5 text-left text-xs transition hover:bg-base" role="menuitem" @click="nextAction">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h9M4 12h9M4 17h6M17 8v9M17 17l3-3M17 17l-3-3" /></svg>
          下一首播放
        </button>
        <div class="flex items-center justify-between gap-2 border-t border-line px-3.5 py-2 text-xs">
          <span>收藏歌曲</span>
          <FavoriteButton type="SONG" :id="song.id" :size="14" />
        </div>
        <div class="flex items-center justify-between gap-2 border-t border-line px-3.5 py-2 text-xs">
          <span>加入歌单</span>
          <AddToPlaylistMenu :song-id="song.id" always-show @added="closeMenu" />
        </div>
        <button
          v-if="removable"
          class="flex w-full cursor-pointer items-center gap-2 border-t border-line px-3.5 py-2.5 text-left text-xs text-red-500 transition hover:bg-base"
          role="menuitem"
          @click="removeAction"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5 7h14M9 7V5h6v2M7 7l1 13h8l1-13" /></svg>
          从歌单移除
        </button>
      </div>
    </div>
  </div>
</template>
