<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import CoverArt from '@/components/CoverArt.vue'
import FavoriteButton from '@/components/FavoriteButton.vue'
import AddToPlaylistMenu from '@/components/AddToPlaylistMenu.vue'
import SongComments from '@/components/SongComments.vue'
import EmptyState from '@/components/EmptyState.vue'
import PageBack from '@/components/PageBack.vue'
import { usePlayerStore } from '@/stores/player'
import { useAuthStore } from '@/stores/auth'
import { getSong, listSongs, getRecommendations } from '@/api/song'
import { getSongLive } from '@/api/event'
import { parseMvUrl } from '@/utils/mv-url'
import { formatDuration, hasSource } from '@/utils/playback'

/**
 * 歌曲详情（需求 3.3）——真接口版（docs/22 P01/P02/N02/V02 修订）。
 * - 手机端信息顺序：歌名 / 乐队 / 专辑 → 封面与主操作 → 资料与 MV
 * - 试听按钮状态与底栏共用同一个播放器 store；完整曲长只用于资料区
 * - 缺源曲目不提供「静音演示」，展示 MV 与官方平台入口
 */
const route = useRoute()
const router = useRouter()
const player = usePlayerStore()
const mvLoaded = ref(false)      // MV 播放器需手动载入：载入会暂停底部播放器，避免双音轨
const mvNotice = ref('')         // 互斥提示（谁让谁静音）
const auth = useAuthStore()

const song = ref(null)
const sameAlbum = ref([])
const liveRefs = ref([])          // 这首歌出现在哪些演出场次（阶段 D 反查）
const recommendations = ref([])   // 可解释相关推荐（阶段 E）
const loading = ref(true)
const errMsg = ref('')

const tags = computed(() => (song.value?.tags || '').split(',').filter(Boolean))
const hasAudio = computed(() => hasSource(song.value))

const mv = computed(() => parseMvUrl(song.value?.mvUrl, song.value?.mvPlatform))
const mvIsBangumi = computed(() => mv.value.isBangumi)
const mvEmbedUrl = computed(() => mv.value.embedUrl)
const mvExternalUrl = computed(() => mv.value.externalUrl)
const mvLinkLabel = computed(() => {
  if (song.value?.mvPlatform === 'BILIBILI_PAGE') return '前往 B 站番剧观看'
  if (song.value?.mvPlatform === 'YOUTUBE') return '在 YouTube 观看 MV'
  return '在 B 站观看 MV'
})
// 时长格式化：空/0 显示「—」，避免出现 0:00（资料区展示的是完整曲长）
const fmtDur = (sec) => (sec ? formatDuration(sec) : '—')

/** 当前详情是否正对应播放器里的这一首 */
const isCurrentSong = computed(() => !!song.value && player.current?.id === song.value.id)

/** 试听主按钮文案：与底栏状态同步（P02） */
const playBtnText = computed(() => {
  if (!isCurrentSong.value) return '播放试听'
  switch (player.state) {
    case 'loading': return '加载中…'
    case 'playing': return '暂停试听'
    case 'paused': return '继续试听'
    case 'waiting': return '点击继续试听'
    case 'error': return '重试试听'
    default: return '播放试听'
  }
})
const playBtnBusy = computed(() => isCurrentSong.value && player.isLoading)

// 乐队徽标：详情里只有 bandName，按前缀归一化（库里 'MyGO!!!!' / 'MyGO!!!!!' 两种写法都有）
const BAND_THEME = {
  mygo: { color: '#2c7da0', soft: '#e3f0f7', slug: 'mygo' },
  'ave-mujica': { color: '#6b4fa3', soft: '#efeaf7', slug: 'ave-mujica' },
  sumimi: { color: '#d4789f', soft: '#fbe9ef', slug: 'sumimi' },
}
const band = computed(() => {
  const n = song.value?.bandName || ''
  if (n.startsWith('MyGO')) return BAND_THEME.mygo
  if (n.startsWith('Ave Mujica')) return BAND_THEME['ave-mujica']
  if (n.toLowerCase().includes('sumimi')) return BAND_THEME.sumimi
  return BAND_THEME.mygo
})

async function load() {
  loading.value = true
  errMsg.value = ''
  sameAlbum.value = []   // 切歌时先清空，避免上一首的「同专辑」残留
  liveRefs.value = []
  recommendations.value = []
  // 切歌时卸载 MV，避免沿用上一首的 iframe
  mvLoaded.value = false
  mvNotice.value = ''
  const id = route.params.id
  try {
    const [data, live, recs] = await Promise.all([
      getSong(id),
      Promise.resolve(getSongLive(id)).catch(() => []),
      Promise.resolve(getRecommendations(id)).catch(() => ({ items: [] })),
    ])
    if (String(route.params.id) !== String(id)) return   // 过期响应
    song.value = data
    liveRefs.value = Array.isArray(live) ? live : []
    recommendations.value = recs?.items || []
    // 同专辑曲目：同乐队列表里滤出专辑相同者（数据量小，够用）
    if (song.value.albumId) {
      const list = await listSongs({ bandId: song.value.bandId, pageSize: 50 })
      if (String(route.params.id) !== String(id)) return
      sameAlbum.value = list.content.filter((s) => s.albumId === song.value.albumId && s.id !== song.value.id)
    }
  } catch (e) {
    errMsg.value = e.message
  } finally {
    loading.value = false
  }
}
onMounted(load)

// 关键：同专辑曲目互跳时组件被复用，onMounted 不会重跑 → 必须监听 id 变化重新加载
watch(() => route.params.id, (id, old) => {
  if (id && id !== old) {
    window.scrollTo(0, 0)
    load()
  }
})

function onPlay() {
  // 单曲试听（P04）：已在队列则定位，未入队插到当前项之后，不替换整条队列
  if (!hasAudio.value) return
  player.play(song.value)
}

/** 载入 MV：先暂停底部播放器（B 站 iframe 无法被程序暂停，只能让播放器让路） */
function loadMv() {
  if (player.isPlaying) {
    player.pause()
    mvNotice.value = '已暂停底部播放器，避免与 MV 声音重叠'
  } else {
    mvNotice.value = ''
  }
  mvLoaded.value = true
}

/** 反向互斥：一旦开始播放音频，卸载 MV（否则两个音轨同时响） */
watch(() => player.isPlaying, (playing) => {
  if (playing && mvLoaded.value) {
    mvLoaded.value = false
    mvNotice.value = '已卸载 MV 播放器，避免与音频重叠；想继续看 MV 请重新载入'
  }
})
</script>

<template>
  <div v-if="loading" class="wrap py-8"><div class="h-72 animate-pulse rounded-xl bg-surface"></div></div>

  <div v-else-if="errMsg" class="wrap py-8">
    <div class="card p-4 text-sm text-red-500">{{ errMsg }} <button class="ml-2 underline" @click="load">重试</button></div>
  </div>

  <div v-else-if="song" class="wrap pb-8 pt-28 md:pt-8">
    <PageBack label="歌曲库" fallback="/songs" />

    <div class="grid grid-cols-1 gap-8 md:grid-cols-[280px_1fr]">
      <!-- A · 标题区（手机排第一；桌面放右栏顶部） -->
      <div class="order-1 md:order-none md:col-start-2 md:row-start-1">
        <span class="rounded px-2 py-0.5 text-xs font-medium" :style="{ background: band.soft, color: band.color }">{{ song.bandName }}</span>
        <h1 class="serif mt-3 text-3xl font-semibold sm:text-4xl">{{ song.title }}</h1>
        <p class="mt-2 text-dim">
          <RouterLink v-if="song.albumId" :to="`/albums/${song.albumId}`" class="transition hover:text-primary hover:underline">{{ song.albumName }}</RouterLink>
          <template v-else>{{ song.albumName || '未收录单曲' }}</template>
        </p>
      </div>

      <!-- B · 封面与主操作（手机排第二；桌面左栏占两行） -->
      <div class="order-2 md:order-none md:col-start-1 md:row-span-2 md:row-start-1">
        <CoverArt :title="song.title" :band="band.slug" :cover-url="song.coverUrl || ''" class="aspect-square w-full shadow-md" rounded="rounded-xl" />
        <button
          v-if="hasAudio"
          class="btn-primary mt-4 w-full disabled:opacity-70"
          :disabled="playBtnBusy"
          @click="onPlay"
        >
          {{ playBtnText }}
        </button>
        <!-- 加入队列 / 下一首播放 / 加入歌单：统一文案 -->
        <div class="mt-2 flex flex-wrap items-center gap-2">
          <button class="btn-ghost !px-2 !py-1.5 !text-xs" title="加入队列（不打断当前播放）" @click="player.addToQueue(song)">＋ 加入队列</button>
          <button class="btn-ghost !px-2 !py-1.5 !text-xs" title="下一首播放" @click="player.addToQueue(song, true)">↳ 下一首播放</button>
          <AddToPlaylistMenu :song-id="song.id" variant="button" />
        </div>
        <p v-if="hasAudio" class="mt-2 text-center text-xs text-faint">
          站内仅提供官方试听片段（不托管完整音源，播放条按实际片段时长显示）
        </p>
        <p v-else class="mt-2 text-center text-xs text-faint">
          该曲暂无官方试听外链，可观看下方 MV 或前往官方平台
        </p>

        <!-- 听全曲：有官方外链直达，否则引导到 MV / B 站搜索 -->
        <a v-if="song.streamUrl" :href="song.streamUrl" target="_blank" rel="noopener"
           class="btn-ghost mt-2 w-full !py-1.5 !text-xs">收听完整版（前往官方平台）↗</a>
        <button v-else-if="mvEmbedUrl" class="btn-ghost mt-2 w-full !py-1.5 !text-xs" @click="loadMv">
          用下方 MV 听全曲 ↓
        </button>
        <a v-else
           :href="`https://search.bilibili.com/all?keyword=${encodeURIComponent(song.title + ' ' + song.bandName)}`"
           target="_blank" rel="noopener" class="btn-ghost mt-2 w-full !py-1.5 !text-xs">
          在 B 站搜索完整版 ↗
        </a>
      </div>

      <!-- C · 资料与 MV（手机排第三；桌面右栏第二行） -->
      <div class="order-3 md:order-none md:col-start-2 md:row-start-2">
        <div class="flex items-center gap-2">
          <FavoriteButton type="SONG" :id="song.id" :size="16" />
          <span class="text-xs text-faint">收藏这首歌</span>
        </div>

        <dl class="mt-6 grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
          <div><dt class="text-faint">发行日期</dt><dd class="tabular mt-0.5 font-medium">{{ song.releaseDate }}</dd></div>
          <div><dt class="text-faint">完整曲长</dt><dd class="tabular mt-0.5 font-medium">{{ fmtDur(song.duration) }}</dd></div>
          <div><dt class="text-faint">标签</dt><dd class="mt-0.5 font-medium">{{ tags.join(' / ') || '—' }}</dd></div>
        </dl>

        <!-- MV 区：番剧 ep_id 不可外嵌，降级为跳转卡片；bvid 播放器正常内嵌 -->
        <div class="mt-8">
          <h2 class="mb-3 text-lg font-bold">MV</h2>

          <!-- 可内嵌（player.html?bvid=…）：手动载入，避免与底部播放器双音轨 -->
          <template v-if="mvEmbedUrl">
            <p v-if="mvNotice" class="mb-2 rounded-md bg-amber-50 px-3 py-1.5 text-xs text-amber-700">
              {{ mvNotice }}
            </p>
            <div v-if="mvLoaded" class="aspect-video overflow-hidden rounded-xl border border-line">
              <iframe :src="mvEmbedUrl" class="h-full w-full" allowfullscreen scrolling="no" />
            </div>
            <button v-else class="card flex w-full items-center gap-4 p-4 text-left transition hover:shadow-md" @click="loadMv">
              <span class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary text-white">▶</span>
              <span class="min-w-0 flex-1">
                <span class="block text-sm font-semibold">载入 MV 播放器</span>
                <span class="mt-0.5 block text-xs text-faint">载入时会自动暂停底部播放器，避免两个音轨重叠</span>
              </span>
            </button>
            <a :href="mvExternalUrl" target="_blank" rel="noopener" class="btn-ghost mt-2 inline-flex !py-1.5 !text-xs">
              内嵌无法播放？在 B 站打开 ↗
            </a>
          </template>

          <!-- 番剧页 / 其他外链：只给跳转，不硬塞 iframe -->
          <a
            v-else-if="mvExternalUrl"
            :href="mvExternalUrl"
            target="_blank"
            rel="noopener"
            class="card flex items-center gap-4 p-4 transition hover:shadow-md"
          >
            <span class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary text-white">▶</span>
            <span class="min-w-0 flex-1">
              <span class="block text-sm font-semibold">
                {{ mvLinkLabel }} ↗
                <span v-if="mvIsBangumi" class="micro ml-1.5 !text-[9px]">番剧页 · 不支持站内播放</span>
              </span>
              <span class="mt-0.5 block truncate text-xs text-faint">{{ mvExternalUrl }}</span>
            </span>
            <span class="text-primary">↗</span>
          </a>

          <div v-else class="card p-6 text-center">
            <p class="text-sm text-dim">该曲暂无官方 MV 源</p>
            <p class="mt-1 text-xs text-faint">可先在 B 站搜索完整版／live 版本</p>
            <a
              :href="`https://search.bilibili.com/all?keyword=${encodeURIComponent(song.title + ' ' + song.bandName)}`"
              target="_blank" rel="noopener" class="btn-ghost mt-3 inline-flex !py-1.5 !text-xs"
            >
              前往 B 站搜索「{{ song.title }}」↗
            </a>
          </div>
        </div>

        <!-- 演出现场（歌曲反查场次） -->
        <div v-if="liveRefs.length" class="mt-8">
          <h2 class="mb-3 text-lg font-bold">演出现场</h2>
          <ul class="card divide-y divide-line overflow-hidden">
            <li v-for="ref in liveRefs" :key="`${ref.sessionId}-${ref.orderNo}`">
              <RouterLink :to="`/events/${ref.eventId}?session=${ref.sessionId}`" class="flex items-center justify-between gap-3 p-3 text-sm hover:bg-base">
                <span class="min-w-0">
                  <span class="block truncate font-medium">{{ ref.eventTitle }}</span>
                  <span class="mt-0.5 block truncate text-xs text-faint">{{ ref.sessionName }} · {{ ref.venue }} · {{ (ref.startTime || '').replace('T', ' ').slice(0, 16) }}</span>
                </span>
                <span v-if="ref.encore" class="shrink-0 rounded bg-live/10 px-1.5 py-0.5 text-[10px] font-bold text-live">ENCORE</span>
              </RouterLink>
            </li>
          </ul>
        </div>

        <!-- 相关推荐（每条带关联原因） -->
        <div v-if="recommendations.length" class="mt-8">
          <h2 class="mb-3 text-lg font-bold">相关推荐</h2>
          <ul class="card divide-y divide-line overflow-hidden">
            <li v-for="rec in recommendations" :key="rec.song.id" class="flex items-center gap-3 p-3">
              <button
                class="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-primary/10 text-primary transition hover:bg-primary hover:text-white"
                :aria-label="`试听 ${rec.song.title}`"
                :title="`试听 ${rec.song.title}`"
                @click="player.play(rec.song)"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
              </button>
              <RouterLink :to="`/songs/${rec.song.id}`" class="min-w-0 flex-1">
                <span class="block truncate text-sm font-medium">{{ rec.song.title }}</span>
                <span class="mt-0.5 block truncate text-xs text-faint">{{ rec.song.bandName }} · {{ rec.reason }}</span>
              </RouterLink>
            </li>
          </ul>
        </div>

        <!-- 同专辑其他曲目 -->
        <div v-if="sameAlbum.length" class="mt-8">
          <h2 class="mb-3 text-lg font-bold">同专辑曲目</h2>
          <ul class="card divide-y divide-line overflow-hidden">
            <li v-for="s in sameAlbum" :key="s.id">
              <RouterLink :to="`/songs/${s.id}`" class="flex items-center justify-between p-3 text-sm hover:bg-base">
                <span class="font-medium">{{ s.title }}</span>
                <span class="tabular text-xs text-faint">{{ fmtDur(s.duration) }}</span>
              </RouterLink>
            </li>
          </ul>
        </div>
      </div>
    </div>
  </div>

  <div v-else class="wrap py-16">
    <EmptyState icon="🤔" text="歌曲不存在或已下架" action-text="回到歌曲库" @action="router.push('/songs')" />
  </div>
</template>
