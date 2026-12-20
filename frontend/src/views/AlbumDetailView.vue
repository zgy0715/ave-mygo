<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import CoverArt from '@/components/CoverArt.vue'
import EmptyState from '@/components/EmptyState.vue'
import PageBack from '@/components/PageBack.vue'
import SongRow from '@/components/SongRow.vue'
import { getAlbum } from '@/api/song'
import { usePlayerStore } from '@/stores/player'
import { slugByBandId } from '@/utils/band'
import { hasSource } from '@/utils/playback'

/**
 * 专辑详情（docs/22 阶段 C）：专辑信息 + 按曲序排列的曲目 + 整张专辑按曲序试听。
 * 数据来自 GET /albums/{id}（服务端已按 track_no 排序并过滤下架曲）。
 */
const route = useRoute()
const router = useRouter()
const player = usePlayerStore()

const album = ref(null)
const loading = ref(true)
const errMsg = ref('')

async function load() {
  loading.value = true
  errMsg.value = ''
  try {
    album.value = await getAlbum(route.params.id)
  } catch (e) {
    errMsg.value = e.message
  } finally {
    loading.value = false
  }
}
onMounted(load)
watch(() => route.params.id, (id, old) => { if (id && id !== old) load() })

const songs = computed(() => album.value?.songs || [])
const playableCount = computed(() => songs.value.filter((s) => hasSource(s)).length)
const coverSlug = computed(() => slugByBandId(album.value?.bandId))

/** 按发行曲序试听整张专辑（明确替换队列） */
function playAlbum() {
  if (!songs.value.length) return
  player.playQueue(songs.value, 0, { label: `专辑《${album.value.name}》`, mode: 'order' })
}

/** 行内播放：空队列从本专辑所选项按曲序建队；已有队列走单曲试听规则（P04） */
function onPlay(song, index) {
  if (!hasSource(song)) {
    player.play(song)
    router.push(`/songs/${song.id}`)
    return
  }
  if (!player.queue.length || player.currentIndex < 0) {
    player.playQueue(songs.value, index, { label: `专辑《${album.value.name}》`, mode: 'order' })
  } else {
    player.play(song)
  }
}
</script>

<template>
  <div class="wrap pb-8 pt-28 md:pt-8">
    <PageBack label="乐队页" :fallback="album ? `/bands/${album.bandId}` : '/songs'" />

    <div v-if="loading" class="card p-6"><div class="h-56 animate-pulse rounded-xl bg-base"></div></div>

    <div v-else-if="errMsg && !album" class="card p-4 text-sm text-red-500">
      {{ errMsg }} <button class="ml-2 underline" @click="load">重试</button>
    </div>

    <template v-else-if="album">
      <div class="flex flex-col gap-6 sm:flex-row sm:items-end">
        <CoverArt
          :title="album.name"
          :band="coverSlug"
          :cover-url="album.coverUrl || ''"
          class="aspect-square w-44 shrink-0 shadow-lg sm:w-52"
          rounded="rounded-xl"
        />
        <div class="min-w-0 flex-1">
          <p class="micro-accent mb-1.5">ALBUM — {{ album.type || 'ALBUM' }}</p>
          <h1 class="serif break-words text-2xl font-semibold sm:text-3xl">{{ album.name }}</h1>
          <p class="mt-2 text-sm text-dim">
            <RouterLink v-if="album.bandId" :to="`/bands/${album.bandId}`" class="font-medium text-primary hover:underline">
              {{ album.bandName || '查看乐队' }}
            </RouterLink>
            <span v-if="album.releaseDate"> · 发行于 {{ album.releaseDate }}</span>
          </p>
          <p class="mt-1 text-xs text-faint">{{ songs.length }} 首曲目 · {{ playableCount }} 首可试听</p>
          <div class="mt-4 flex flex-wrap items-center gap-2">
            <button
              class="btn-primary !px-4 !py-2 !text-xs disabled:opacity-50"
              :disabled="!songs.length"
              title="按专辑曲序替换当前播放队列"
              @click="playAlbum"
            >▶ 按曲序播放整张专辑</button>
            <span class="text-[11px] text-faint">站内使用官方试听片段</span>
          </div>
        </div>
      </div>

      <div v-if="songs.length" class="card mt-6 divide-y divide-line overflow-visible">
        <SongRow
          v-for="(s, i) in songs"
          :key="s.id"
          :song="s"
          :subtitle="`第 ${i + 1} 首 · ${s.bandName || ''}`"
          @play="onPlay(s, i)"
        />
      </div>

      <EmptyState
        v-else
        icon="♫"
        text="这张专辑还没有上架曲目"
        hint="可能正在整理中，稍后再来看看"
      />
    </template>
  </div>
</template>
