<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import SongRow from '@/components/SongRow.vue'
import EmptyState from '@/components/EmptyState.vue'
import { usePlayerStore } from '@/stores/player'
import { listBands, listSongs } from '@/api/song'
import { hasSource } from '@/utils/playback'

/**
 * 歌曲库（docs/22 N01 / M01 / V02）：
 * - 地址栏 query（band / keyword / page）是筛选唯一真相：返回、刷新、前进后退都从地址恢复
 * - 筛选变化 → 页码归一 → 防抖后更新地址（replace）；路由变化由唯一入口 load 拉取
 * - 行内操作由 SongRow 承担：手机常驻「更多」，桌面悬停/聚焦显示
 * - 行内点播放：队列为空时从本页所选项建队；已有队列走单曲试听规则（P04）
 */
const player = usePlayerStore()
const router = useRouter()
const route = useRoute()

const bands = ref([])
const PAGE_SIZE = 20

const bandFilter = ref('all')          // 'all' | bandId(数字)
const keyword = ref('')
const page = ref(1)

// 四态
const songs = ref([])
const totalElements = ref(0)
const totalPages = ref(0)
const loading = ref(true)
const errMsg = ref('')

// 请求序号：只有最后一次请求的结果能落地（防筛选/翻页时的旧响应覆盖新结果）
let reqSeq = 0
let kwTimer = null
let syncingFromRoute = false
let lastLoadedQuery = ''

/** 解析地址栏查询参数 → 规范化的筛选状态 */
function parseQuery(q = {}) {
  const bandNum = Number(q.band)
  return {
    band: q.band !== undefined && q.band !== '' && Number.isFinite(bandNum) && bandNum > 0 ? bandNum : 'all',
    keyword: typeof q.keyword === 'string' ? q.keyword : '',
    page: Math.max(1, Number.parseInt(q.page, 10) || 1),
  }
}

function querySignature({ band, keyword: kw, page: p }) {
  return JSON.stringify([band, kw.trim(), p])
}

async function load() {
  const my = ++reqSeq
  loading.value = true
  errMsg.value = ''
  try {
    const data = await listSongs({
      bandId: bandFilter.value === 'all' ? undefined : bandFilter.value,
      keyword: keyword.value.trim() || undefined,
      page: page.value,
      pageSize: PAGE_SIZE,
    })
    if (my !== reqSeq) return          // 过期响应：直接丢弃
    // 页码越界（如筛选后总页数变少）：归一到最后一页并从地址恢复
    if (data.totalPages >= 1 && page.value > data.totalPages) {
      commitQuery({ band: bandFilter.value, keyword: keyword.value, page: data.totalPages })
      return
    }
    songs.value = data.content
    totalElements.value = data.totalElements
    totalPages.value = data.totalPages
  } catch (e) {
    if (my === reqSeq) errMsg.value = e.message
  } finally {
    if (my === reqSeq) loading.value = false
  }
}

/** 把筛选状态写回地址栏（replace，不污染返回栈）；内容没变则跳过 */
function commitQuery(next) {
  const band = next.band ?? 'all'
  const kw = (next.keyword ?? '').trim()
  const p = Math.max(1, Number.parseInt(next.page, 10) || 1)
  const q = {}
  if (band !== 'all') q.band = String(band)
  if (kw) q.keyword = kw
  if (p > 1) q.page = String(p)
  const cur = parseQuery(route.query)
  if (querySignature({ band, keyword: kw, page: p }) === querySignature(cur)) return
  router.replace({ path: '/songs', query: q })
}

/** 地址 → 状态（首次进入与浏览器前进后退都走这里） */
function applyRouteQuery() {
  if (route.name !== 'songs') return
  const parsed = parseQuery(route.query)
  const sig = querySignature(parsed)
  syncingFromRoute = true
  clearTimeout(kwTimer)
  bandFilter.value = parsed.band
  keyword.value = parsed.keyword
  page.value = parsed.page
  nextTick(() => { syncingFromRoute = false })
  if (sig === lastLoadedQuery) return
  lastLoadedQuery = sig
  load()
}

// 输入防抖：停 300ms 后写回地址（页码归 1）
watch(keyword, () => {
  if (syncingFromRoute) return
  clearTimeout(kwTimer)
  kwTimer = setTimeout(() => {
    commitQuery({ band: bandFilter.value, keyword: keyword.value, page: 1 })
  }, 300)
})

function selectBand(id) {
  if (bandFilter.value === id) return
  bandFilter.value = id
  commitQuery({ band: id, keyword: keyword.value, page: 1 })
}

function goPage(p) {
  if (p < 1 || p > totalPages.value || p === page.value) return
  commitQuery({ band: bandFilter.value, keyword: keyword.value, page: p })
}

watch(() => route.fullPath, () => applyRouteQuery(), { immediate: true })

onMounted(async () => {
  try { bands.value = await listBands() } catch { /* 下拉失败不阻塞列表 */ }
})
onBeforeUnmount(() => clearTimeout(kwTimer))

function onPlay(song, index) {
  // 缺源：单点不启动播放器，提示并打开详情页看 MV / 官方链接，原播放不受影响
  if (!hasSource(song)) {
    player.play(song)
    router.push(`/songs/${song.id}`)
    return
  }
  // 尚无队列：从本页所选项开始建队（标注「本页歌曲」）
  if (!player.queue.length || player.currentIndex < 0) {
    player.playQueue(songs.value, index, { label: '本页歌曲' })
    return
  }
  // 已有队列：单曲试听规则（在队列则定位，不在则插到当前项之后，不替换队列）
  player.play(song)
}

/** 明确替换队列：播放本页全部可试听歌曲 */
function playPage() {
  if (!songs.value.length) return
  player.playQueue(songs.value, 0, { label: '本页歌曲' })
}

function clearFilters() {
  clearTimeout(kwTimer)
  syncingFromRoute = true
  bandFilter.value = 'all'
  keyword.value = ''
  page.value = 1
  nextTick(() => { syncingFromRoute = false })
  commitQuery({ band: 'all', keyword: '', page: 1 })
}
</script>

<template>
  <div class="wrap py-8">
    <div class="section-head">
      <div>
        <p class="micro-accent mb-1.5">SONGS — LIBRARY</p>
        <h1 class="serif text-2xl font-semibold">歌曲库</h1>
      </div>
      <div class="flex items-center gap-3">
        <p class="text-sm text-faint tabular">{{ totalElements }} 首</p>
        <button
          class="btn-primary !px-3 !py-1.5 !text-xs disabled:opacity-50"
          :disabled="!songs.length"
          title="用当前筛选结果替换播放队列"
          @click="playPage"
        >▶ 播放本页</button>
      </div>
    </div>

    <!-- 筛选栏：手机端乐队标签独占一行可横滑，搜索框独占下一行；桌面单行 -->
    <div class="mb-5 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2">
      <div class="flex gap-2 overflow-x-auto pb-1 [-ms-overflow-style:none] [scrollbar-width:none] sm:flex-wrap sm:overflow-visible sm:pb-0 [&::-webkit-scrollbar]:hidden">
        <button
          v-for="b in [{ id: 'all', name: '全部' }, ...bands]"
          :key="b.id"
          class="shrink-0 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-sm transition"
          :class="bandFilter == b.id ? 'border-primary bg-primary text-white' : 'border-line bg-transparent text-dim hover:border-line-strong'"
          :aria-pressed="bandFilter == b.id"
          @click="selectBand(b.id)"
        >
          {{ b.name }}
        </button>
      </div>
      <input
        v-model="keyword"
        type="search"
        placeholder="搜索歌名…"
        aria-label="搜索歌名"
        class="input w-full sm:ml-auto sm:max-w-56"
      >
    </div>

    <!-- 加载态 -->
    <div v-if="loading" class="card divide-y divide-line overflow-hidden">
      <div v-for="i in 6" :key="i" class="flex items-center gap-4 p-3 sm:px-4">
        <div class="h-11 w-11 shrink-0 animate-pulse rounded-md bg-base"></div>
        <div class="h-4 w-1/3 animate-pulse rounded bg-base"></div>
      </div>
    </div>

    <!-- 错误态 -->
    <div v-else-if="errMsg" class="card p-4 text-sm text-red-500">
      {{ errMsg }}
      <button class="ml-2 underline" @click="load">重试</button>
    </div>

    <!-- 列表 -->
    <div v-else-if="songs.length" class="card divide-y divide-line overflow-visible">
      <SongRow
        v-for="(s, i) in songs"
        :key="s.id"
        :song="s"
        :subtitle="`${s.albumName || '未收录单曲'} · ${s.releaseDate || '—'}`"
        @play="onPlay(s, i)"
      />
    </div>

    <EmptyState
      v-else
      icon="🔍"
      text="没有找到匹配的歌曲"
      hint="换个关键词，或切换乐队筛选试试"
      action-text="清空筛选"
      @action="clearFilters"
    />

    <!-- 服务端分页 -->
    <div v-if="!loading && !errMsg && totalPages > 1" class="mt-6 flex items-center justify-center gap-3 text-sm">
      <button class="btn-ghost" :disabled="page <= 1" @click="goPage(page - 1)">上一页</button>
      <span class="mono tabular text-xs text-faint">{{ page }} / {{ totalPages }} — {{ totalElements }} SONGS</span>
      <button class="btn-ghost" :disabled="page >= totalPages" @click="goPage(page + 1)">下一页</button>
    </div>
  </div>
</template>
