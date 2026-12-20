<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PageBack from '@/components/PageBack.vue'
import EmptyState from '@/components/EmptyState.vue'
import SongRow from '@/components/SongRow.vue'
import { getPlaylist, removeSongFromPlaylist, reorderPlaylist } from '@/api/playlist'
import { usePlaylistStore } from '@/stores/playlists'
import { usePlayerStore } from '@/stores/player'
import { hasSource } from '@/utils/playback'

/** 歌单详情：播放全部（明确替换队列）/ 单曲试听（P04）/ 移除；改名删除走列表页入口 */
const route = useRoute()
const router = useRouter()
const player = usePlayerStore()
const store = usePlaylistStore()

const detail = ref(null)
const loading = ref(true)
const errMsg = ref('')
const acting = ref(0)      // 正在移除的 songId（防连点）
const moving = ref(false)   // 正在保存排序
const sortErr = ref('')

async function load() {
  loading.value = true
  errMsg.value = ''
  try {
    detail.value = await getPlaylist(route.params.id)
  } catch (e) {
    errMsg.value = e.message
  } finally {
    loading.value = false
  }
}
onMounted(load)

const songs = computed(() => detail.value?.songs || [])

/** 播放整张歌单：明确替换现有队列，来源标注歌单名 */
function playAll() {
  if (songs.value.length) player.playQueue(songs.value, 0, { label: detail.value?.name || '歌单' })
}

function playOne(index) {
  const s = songs.value[index]
  if (!s) return
  // 缺源：不启动播放器，提示并进详情看 MV / 官方链接，原播放不受影响
  if (!hasSource(s)) {
    player.play(s)
    router.push(`/songs/${s.id}`)
    return
  }
  // 尚无队列：按歌单顺序从所选项建队；已有队列：单曲试听规则（不替换队列）
  if (!player.queue.length || player.currentIndex < 0) {
    player.playQueue(songs.value, index, { label: detail.value?.name || '歌单' })
  } else {
    player.play(s)
  }
}

/** 上移/下移曲目：提交完整新顺序，服务端落库 sort（刷新后仍生效） */
async function moveSong(index, dir) {
  if (moving.value) return
  const target = index + dir
  if (target < 0 || target >= songs.value.length) return
  const ids = songs.value.map((x) => x.id)
  const [moved] = ids.splice(index, 1)
  ids.splice(target, 0, moved)
  moving.value = true
  sortErr.value = ''
  try {
    detail.value = await reorderPlaylist(detail.value.id, ids)
    store.patchSummary(detail.value)
  } catch (e) {
    sortErr.value = e.message || '排序保存失败'
  } finally {
    moving.value = false
  }
}

async function removeSong(s) {
  if (acting.value) return
  acting.value = s.id
  try {
    detail.value = await removeSongFromPlaylist(detail.value.id, s.id)
    store.patchSummary(detail.value)
    // 若正在播的正是这首歌且在队列里，不强行停播（只从歌单移除）
  } catch (e) {
    errMsg.value = e.message
  } finally {
    acting.value = 0
  }
}
</script>

<template>
  <div class="wrap pb-8 pt-28 md:pt-8">
    <PageBack label="歌单列表" fallback="/playlists" />

    <div v-if="loading" class="mt-4 card p-4"><div class="h-48 animate-pulse rounded-lg bg-base"></div></div>

    <div v-else-if="errMsg && !detail" class="mt-4 card p-4 text-sm text-red-500">
      {{ errMsg }} <button class="ml-2 underline" @click="load">重试</button>
    </div>

    <template v-else-if="detail">
      <!-- 头部 -->
      <div class="flex flex-wrap items-end justify-between gap-4">
        <div class="min-w-0">
          <h1 class="serif truncate text-2xl font-semibold sm:text-3xl">{{ detail.name }}</h1>
          <p v-if="detail.description" class="mt-1 text-sm text-dim">{{ detail.description }}</p>
          <p class="mt-1 text-xs text-faint">{{ songs.length }} 首 · 可用 ↑↓ 或「更多」里的上移/下移调整曲序</p>
          <p v-if="sortErr" class="mt-1 text-xs text-red-500">{{ sortErr }}</p>
        </div>
        <div class="flex gap-2">
          <button class="btn-primary !px-4 !py-2 !text-xs" :disabled="!songs.length" title="用这张歌单替换当前播放队列" @click="playAll">▶ 播放全部</button>
          <button class="btn-ghost !px-3 !py-2 !text-xs" @click="router.push('/songs')">＋ 添加歌曲</button>
        </div>
      </div>

      <!-- 歌曲列表 -->
      <div v-if="songs.length" class="card mt-5 divide-y divide-line overflow-visible">
        <SongRow
          v-for="(s, i) in songs"
          :key="s.id"
          :song="s"
          :subtitle="`${s.albumName || '未收录单曲'} · ${s.bandName || ''}`"
          removable
          sortable
          @play="playOne(i)"
          @remove="removeSong(s)"
          @up="moveSong(i, -1)"
          @down="moveSong(i, 1)"
        />
      </div>

      <EmptyState
        v-else
        icon="♫"
        text="这个歌单还是空的"
        hint="去歌曲库挑几首加进来吧"
        action-text="去歌曲库"
        @action="router.push('/songs')"
      />

      <p v-if="errMsg" class="mt-3 text-xs text-red-500">{{ errMsg }}</p>
    </template>
  </div>
</template>
