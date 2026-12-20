<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { searchAll } from '@/api/search'
import { useUiStore } from '@/stores/ui'

/**
 * 顶栏全局搜索（docs/22 M02 修订）：
 * - 展开状态放进 ui store：窄屏展开时隐藏 Logo / 登录入口 / 右缘菜单页签，搜索独占顶栏，保留关闭键
 * - 输入变化立即进入等待查询状态（不再先闪一下「没找到」）；只有最新请求成功且为空才显示无结果
 * - 失败展示重试；请求带序号丢弃过期响应；↑↓ 选择、Enter 跳转、Esc 关闭
 */
const router = useRouter()
const route = useRoute()
const ui = useUiStore()

const open = computed({
  get: () => ui.searchOpen,
  set: (v) => ui.setSearchOpen(v),
})
const keyword = ref('')
const songs = ref([])
const events = ref([])
const albums = ref([])
const bands = ref([])
const loading = ref(false)
const error = ref('')
const resultQuery = ref('')       // 当前结果/错误对应的关键词
const active = ref(-1)
const boxEl = ref(null)
const inputEl = ref(null)

let timer = null
let seq = 0

const trimmed = computed(() => keyword.value.trim())
const hasResult = computed(() => songs.value.length > 0 || events.value.length > 0 || albums.value.length > 0 || bands.value.length > 0)
const showPanel = computed(() => open.value && trimmed.value.length > 0)
/** 仅当「最新请求成功且为空」才算无结果 */
const showEmpty = computed(() => !loading.value && !error.value && resultQuery.value === trimmed.value && !hasResult.value)

/** 扁平化用于键盘导航：歌曲 → 乐队 → 专辑 → 演出 */
const flat = computed(() => [
  ...songs.value.map((s) => ({ type: 'song', id: s.id, to: `/songs/${s.id}` })),
  ...bands.value.map((b) => ({ type: 'band', id: b.id, to: `/bands/${b.id}` })),
  ...albums.value.map((a) => ({ type: 'album', id: a.id, to: `/albums/${a.id}` })),
  ...events.value.map((e) => ({ type: 'event', id: e.id, to: `/events/${e.id}` })),
])
const bandOffset = computed(() => songs.value.length)
const albumOffset = computed(() => songs.value.length + bands.value.length)
const eventOffset = computed(() => songs.value.length + bands.value.length + albums.value.length)

async function runSearch() {
  const q = trimmed.value
  if (!q) { resetResults(); return }
  const my = ++seq
  loading.value = true
  error.value = ''
  try {
    const data = await searchAll(q, 5)
    if (my !== seq) return
    songs.value = data.songs || []
    events.value = data.events || []
    albums.value = data.albums || []
    bands.value = data.bands || []
    resultQuery.value = q
    active.value = flat.value.length ? 0 : -1
  } catch {
    if (my !== seq) return
    songs.value = []
    events.value = []
    albums.value = []
    bands.value = []
    resultQuery.value = q
    error.value = '搜索失败，请检查网络后重试'
    active.value = -1
  } finally {
    if (my === seq) loading.value = false
  }
}

function resetResults() {
  seq++
  songs.value = []
  events.value = []
  albums.value = []
  bands.value = []
  active.value = -1
  error.value = ''
  loading.value = false
  resultQuery.value = ''
}

function onInput() {
  clearTimeout(timer)
  active.value = -1
  error.value = ''
  if (!trimmed.value) { resetResults(); return }
  // 立即进入等待态：避免沿用旧结果/直接闪「没找到」
  loading.value = true
  timer = setTimeout(runSearch, 300)
}

function retry() {
  clearTimeout(timer)
  runSearch()
}

function toggle() {
  open.value = !open.value
  if (open.value) nextTick(() => inputEl.value?.focus())
  else reset()
}

function reset() {
  keyword.value = ''
  clearTimeout(timer)
  resetResults()
}

function go(to) {
  open.value = false
  reset()
  router.push(to)
}

function viewAll() {
  const q = trimmed.value
  if (!q) return
  go(`/songs?keyword=${encodeURIComponent(q)}`)
}

function onKeydown(e) {
  if (e.key === 'Escape') { open.value = false; reset(); inputEl.value?.blur(); return }
  if (!showPanel.value) return
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    if (flat.value.length) active.value = (active.value + 1) % flat.value.length
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    if (flat.value.length) active.value = (active.value - 1 + flat.value.length) % flat.value.length
  } else if (e.key === 'Enter') {
    e.preventDefault()
    const item = flat.value[active.value]
    if (item && resultQuery.value === trimmed.value) go(item.to)
    else if (trimmed.value) viewAll()
  }
}

// 点外部关闭
function onDocDown(e) {
  if (open.value && boxEl.value && !boxEl.value.contains(e.target)) { open.value = false; reset() }
}
// 路由跳转后收起（例如点下拉结果/查看全部）
watch(() => route.fullPath, () => {
  if (open.value) { open.value = false; reset() }
})

onMounted(() => document.addEventListener('pointerdown', onDocDown))
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocDown)
  clearTimeout(timer)
  ui.setSearchOpen(false)
})

const songActive = (i) => active.value === i
const bandActive = (i) => active.value === bandOffset.value + i
const albumActive = (i) => active.value === albumOffset.value + i
const eventActive = (i) => active.value === eventOffset.value + i
</script>

<template>
  <div ref="boxEl" class="relative" :class="open && 'min-w-0 flex-1 sm:flex-none'">
    <!-- 触发：图标 + 可选输入框 -->
    <div class="flex items-center" :class="open ? 'w-full sm:w-[min(22rem,60vw)]' : ''">
      <button
        class="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-dim transition hover:bg-base hover:text-ink"
        :aria-label="open ? '关闭搜索' : '搜索'"
        :aria-expanded="open"
        @click="toggle"
      >
        <svg v-if="!open" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round">
          <circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" />
        </svg>
        <svg v-else width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>

      <input
        v-show="open"
        ref="inputEl"
        v-model="keyword"
        type="search"
        class="ml-1 h-9 min-w-0 flex-1 rounded-full border border-line bg-surface px-3 text-sm outline-none transition focus:border-primary sm:w-full"
        placeholder="搜索歌曲 / 演出…"
        aria-label="全局搜索歌曲或演出"
        @input="onInput"
        @keydown="onKeydown"
      >
    </div>

    <!-- 结果面板 -->
    <div
      v-if="showPanel"
      class="absolute right-0 top-full z-40 mt-2 w-[min(24rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-line bg-surface shadow-xl"
    >
      <p v-if="loading" class="px-4 py-5 text-center text-xs text-faint" role="status">搜索中…</p>

      <div v-else-if="error" class="px-4 py-5 text-center text-xs text-red-500">
        {{ error }}
        <button class="ml-2 cursor-pointer font-medium text-primary underline underline-offset-2" @click="retry">重试</button>
      </div>

      <template v-else-if="hasResult">
        <ul class="max-h-80 overflow-y-auto">
          <!-- 歌曲组 -->
          <li v-if="songs.length">
            <p class="micro bg-base/50 px-4 py-1.5 !text-[9px]">歌曲</p>
            <button
              v-for="(s, i) in songs"
              :key="`s-${s.id}`"
              class="flex w-full cursor-pointer items-center gap-3 px-4 py-2 text-left transition"
              :class="songActive(i) ? 'bg-base' : 'hover:bg-base/60'"
              @mouseenter="active = i"
              @click="go(`/songs/${s.id}`)"
            >
              <span class="h-8 w-8 shrink-0 overflow-hidden rounded" :style="{ background: 'linear-gradient(135deg,#2c7da0,#6b4fa3)' }">
                <img v-if="s.coverUrl" :src="s.coverUrl" class="h-full w-full object-cover" :alt="s.title" loading="lazy">
              </span>
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm">{{ s.title }}</span>
                <span class="block truncate text-[11px] text-faint">{{ s.bandName }} · {{ s.albumName || '未收录单曲' }}</span>
              </span>
              <span class="tabular shrink-0 text-[11px] text-faint">{{ s.duration ? `${Math.floor(s.duration / 60)}:${String(s.duration % 60).padStart(2, '0')}` : '—' }}</span>
            </button>
          </li>

          <!-- 乐队组 -->
          <li v-if="bands.length">
            <p class="micro bg-base/50 px-4 py-1.5 !text-[9px]">乐队</p>
            <button
              v-for="(b, i) in bands"
              :key="`b-${b.id}`"
              class="flex w-full cursor-pointer items-center gap-3 px-4 py-2 text-left transition"
              :class="bandActive(i) ? 'bg-base' : 'hover:bg-base/60'"
              @mouseenter="active = bandOffset + i"
              @click="go(`/bands/${b.id}`)"
            >
              <span class="h-8 w-8 shrink-0 overflow-hidden rounded" :style="{ background: 'linear-gradient(135deg,#2c7da0,#6b4fa3)' }">
                <img v-if="b.logoUrl" :src="b.logoUrl" class="h-full w-full object-cover" :alt="b.name" loading="lazy">
              </span>
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm">{{ b.name }}</span>
                <span class="block truncate text-[11px] text-faint">乐队主页 · {{ b.slug }}</span>
              </span>
            </button>
          </li>

          <!-- 专辑组 -->
          <li v-if="albums.length">
            <p class="micro bg-base/50 px-4 py-1.5 !text-[9px]">专辑</p>
            <button
              v-for="(a, i) in albums"
              :key="`al-${a.id}`"
              class="flex w-full cursor-pointer items-center gap-3 px-4 py-2 text-left transition"
              :class="albumActive(i) ? 'bg-base' : 'hover:bg-base/60'"
              @mouseenter="active = albumOffset + i"
              @click="go(`/albums/${a.id}`)"
            >
              <span class="h-8 w-8 shrink-0 overflow-hidden rounded" :style="{ background: 'linear-gradient(135deg,#4a5568,#86a397)' }">
                <img v-if="a.coverUrl" :src="a.coverUrl" class="h-full w-full object-cover" :alt="a.name" loading="lazy">
              </span>
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm">{{ a.name }}</span>
                <span class="block truncate text-[11px] text-faint">{{ a.bandName }} · {{ a.type || 'ALBUM' }}<template v-if="a.releaseDate"> · {{ a.releaseDate }}</template></span>
              </span>
            </button>
          </li>

          <!-- 演出组 -->
          <li v-if="events.length">
            <p class="micro bg-base/50 px-4 py-1.5 !text-[9px]">演出</p>
            <button
              v-for="(e, i) in events"
              :key="`e-${e.id}`"
              class="flex w-full cursor-pointer items-center gap-3 px-4 py-2 text-left transition"
              :class="eventActive(i) ? 'bg-base' : 'hover:bg-base/60'"
              @mouseenter="active = eventOffset + i"
              @click="go(`/events/${e.id}`)"
            >
              <span class="h-8 w-8 shrink-0 overflow-hidden rounded" :style="{ background: 'linear-gradient(135deg,#6b4fa3,#4a3573)' }">
                <img v-if="e.posterUrl" :src="e.posterUrl" class="h-full w-full object-cover" :alt="e.title" loading="lazy">
              </span>
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm">{{ e.title }}</span>
                <span class="block truncate text-[11px] text-faint">{{ e.venue }} · {{ (e.nextStartTime || '').slice(5, 16).replace('T', ' ') }}</span>
              </span>
            </button>
          </li>
        </ul>

        <button class="flex w-full cursor-pointer items-center justify-between border-t border-line px-4 py-2.5 text-xs text-primary transition hover:bg-base" @click="viewAll">
          <span>查看全部结果</span><span>→</span>
        </button>
      </template>

      <p v-else-if="showEmpty" class="px-4 py-6 text-center text-xs text-faint">
        没找到「{{ keyword }}」，试试乐队名或日文原名
      </p>

      <p v-else class="px-4 py-5 text-center text-xs text-faint" role="status">搜索中…</p>
    </div>
  </div>
</template>
