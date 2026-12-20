import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import SongDetailView from '@/views/SongDetailView.vue'

const { getSong } = vi.hoisted(() => ({ getSong: vi.fn() }))
vi.mock('@/api/song', () => ({ getSong, listSongs: vi.fn(), getRecommendations: vi.fn(async () => ({ items: [] })) }))
vi.mock('@/api/event', () => ({ getSongLive: vi.fn(async () => []) }))

let wrapper
afterEach(() => wrapper?.unmount())

async function showSong(mvUrl, mvPlatform = 'BILIBILI') {
  getSong.mockResolvedValue({
    id: 42, title: '测试曲目', bandName: 'MyGO!!!!!', albumId: null, mvUrl, mvPlatform,
  })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/songs/:id', component: SongDetailView }],
  })
  await router.push('/songs/42')
  await router.isReady()
  wrapper = mount(SongDetailView, {
    global: {
      plugins: [createPinia(), router],
      stubs: { CoverArt: true, FavoriteButton: true, AddToPlaylistMenu: true, PageBack: true },
    },
  })
  await flushPromises()
  return wrapper
}

describe('歌曲详情 MV 来源边界', () => {
  it.each([
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'https://player.bilibili.com.evil.example/player.html?bvid=BV1test',
    'https://evil.example/player.bilibili.com?bvid=BV1test',
    'https://user@player.bilibili.com/player.html?bvid=BV1test',
    'https://player.bilibili.com:8443/player.html?bvid=BV1test',
  ])('不载入不可信历史地址：%s', async (url) => {
    const view = await showSong(url)
    expect(view.get('h1').text()).toBe('测试曲目')
    expect(view.text()).toContain('该曲暂无官方 MV 源')
    expect(view.text()).not.toContain('载入 MV 播放器')
    expect(view.find('iframe').exists()).toBe(false)
    expect(view.findAll('a').some((link) => link.attributes('href') === url)).toBe(false)
  })

  it('正确构造 B 站 iframe，并保留分 P、画质及关闭自动播放设置', async () => {
    const view = await showSong('http://player.bilibili.com/player.html?bvid=BV1test&page=2&autoplay=1&unknown=bad')
    const button = view.findAll('button').find((button) => button.text().includes('载入 MV 播放器'))
    await button.trigger('click')
    const iframe = new URL(view.get('iframe').attributes('src'))
    expect(iframe.origin).toBe('https://player.bilibili.com')
    expect(iframe.pathname).toBe('/player.html')
    expect(Object.fromEntries(iframe.searchParams)).toEqual({
      bvid: 'BV1test', page: '2', high_quality: '1', danmaku: '0', as_wide: '1', autoplay: '0',
    })
    expect(view.findAll('a').some((link) => link.attributes('href') === 'https://www.bilibili.com/video/BV1test')).toBe(true)
  })

  it.each([
    ['https://player.bilibili.com/player.html?ep_id=123', 'BILIBILI', 'https://www.bilibili.com/bangumi/play/ep123'],
    ['https://player.bilibili.com/player.html?bvid=BV1test', 'BILIBILI_PAGE', 'https://www.bilibili.com/video/BV1test'],
    ['https://www.youtube.com/watch?v=test', 'YOUTUBE', 'https://www.youtube.com/watch?v=test'],
    ['https://youtu.be/test', 'YOUTUBE', 'https://youtu.be/test'],
  ])('番剧页或平台外链安全跳转：%s', async (url, platform, expected) => {
    const view = await showSong(url, platform)
    expect(view.find('iframe').exists()).toBe(false)
    expect(view.text()).not.toContain('载入 MV 播放器')
    expect(view.findAll('a').some((link) => link.attributes('href') === expected)).toBe(true)
  })

  it.each(['not a url', '/player.bilibili.com?bvid=BV1test', 'https://[invalid'])('畸形地址不影响歌曲详情：%s', async (url) => {
    const view = await showSong(url)
    expect(view.get('h1').text()).toBe('测试曲目')
    expect(view.text()).toContain('该曲暂无官方 MV 源')
  })

  it('历史 MV 超过存储长度时隐藏外链', async () => {
    const prefix = 'https://www.youtube.com/watch?v='
    const url = prefix + 'a'.repeat(256 - prefix.length)
    const view = await showSong(url, 'YOUTUBE')
    expect(view.text()).toContain('该曲暂无官方 MV 源')
  })
})

describe('歌曲详情试听入口（P01 / P02）', () => {
  async function showPlayableSong(songOver = {}) {
    getSong.mockResolvedValue({
      id: 42, title: '测试曲目', bandName: 'MyGO!!!!!', albumId: null,
      duration: 230, audioUrl: 'https://example.com/a.mp3', mvUrl: null, mvPlatform: null,
      ...songOver,
    })
    const pinia = createPinia()
    setActivePinia(pinia)
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/songs/:id', component: SongDetailView }],
    })
    await router.push('/songs/42')
    await router.isReady()
    wrapper = mount(SongDetailView, {
      global: {
        plugins: [pinia, router],
        stubs: { CoverArt: true, FavoriteButton: true, AddToPlaylistMenu: true, PageBack: true },
      },
    })
    await flushPromises()
    return { wrapper, pinia }
  }
  const playBtn = (view) => view.findAll('button').find((b) => b.classes().includes('btn-primary'))

  it('播放同一首时详情按钮与底栏同步显示暂停；切到别曲后显示该曲试听入口；完整曲长独立展示', async () => {
    const { wrapper: view, pinia } = await showPlayableSong()
    const { usePlayerStore } = await import('@/stores/player')
    const player = usePlayerStore(pinia)
    expect(playBtn(view).text()).toContain('播放试听')
    expect(view.text()).toContain('完整曲长')
    expect(view.text()).toContain('3:50')

    player.$patch({
      queue: [{ id: 42, entryId: 1, title: '测试曲目', audioUrl: 'https://example.com/a.mp3' }],
      currentIndex: 0,
      state: 'playing',
    })
    await view.vm.$nextTick()
    expect(playBtn(view).text()).toContain('暂停试听')

    player.$patch({ state: 'paused' })
    await view.vm.$nextTick()
    expect(playBtn(view).text()).toContain('继续试听')

    // 播放的是另一首 → 当前详情显示自己的试听入口
    player.$patch({
      queue: [{ id: 99, entryId: 2, title: '别曲', audioUrl: 'https://example.com/b.mp3' }],
      currentIndex: 0,
      state: 'playing',
    })
    await view.vm.$nextTick()
    expect(playBtn(view).text()).toContain('播放试听')
  })

  it('缺源曲目不提供静音演示播放，改为说明并保留 MV / 官方入口', async () => {
    const { wrapper: view } = await showPlayableSong({ audioUrl: null, mvUrl: 'https://player.bilibili.com/player.html?bvid=BV1test' })
    expect(playBtn(view)).toBeUndefined()
    expect(view.text()).toContain('该曲暂无官方试听外链')
    expect(view.text()).toContain('载入 MV 播放器')
    expect(view.text()).not.toContain('静音演示')
  })
})
