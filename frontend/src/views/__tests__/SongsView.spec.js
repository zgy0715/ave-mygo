import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'

const api = vi.hoisted(() => ({ listSongs: vi.fn(), listBands: vi.fn() }))
vi.mock('@/api/song', () => ({
  listSongs: (...a) => api.listSongs(...a),
  listBands: (...a) => api.listBands(...a),
}))

const { default: SongsView } = await import('@/views/SongsView.vue')
const { usePlayerStore } = await import('@/stores/player')

const BANDS = [{ id: 1, name: 'MyGO!!!!!', slug: 'mygo' }, { id: 2, name: 'Ave Mujica', slug: 'ave-mujica' }]

let wrapper
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

function mockSongs(over = {}) {
  api.listSongs.mockImplementation(async (params) => ({
    content: [{
      id: 101,
      title: `结果-${params.bandId || 'all'}-${params.keyword || '无'}-${params.page}`,
      bandId: params.bandId || 1,
      bandName: 'MyGO!!!!!',
      albumName: '专辑',
      releaseDate: '2025-01-01',
      duration: 200,
      audioUrl: 'https://example.com/a.mp3',
    }],
    totalElements: 45,
    totalPages: 3,
    ...over,
  }))
}

async function mountView(path = '/songs', songsOverride) {
  const pinia = createPinia()
  setActivePinia(pinia)
  api.listBands.mockResolvedValue(BANDS)
  mockSongs(songsOverride)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/songs', name: 'songs', component: SongsView },
      { path: '/songs/:id', component: { template: '<div />' } },
    ],
  })
  await router.push(path)
  await router.isReady()
  wrapper = mount(SongsView, { global: { plugins: [pinia, router] } })
  await flushPromises()
  await flushPromises()
  return { wrapper, router, pinia }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

describe('SongsView 筛选与地址同步（N01）', () => {
  it('首次进入从地址恢复乐队、关键词、页码并只请求一次', async () => {
    api.listSongs.mockReset()
    await mountView('/songs?band=2&keyword=' + encodeURIComponent('星') + '&page=2')
    expect(api.listSongs).toHaveBeenCalledTimes(1)
    expect(api.listSongs.mock.calls[0][0]).toMatchObject({ bandId: 2, keyword: '星', page: 2, pageSize: 20 })
    expect(wrapper.find('input[type="search"]').element.value).toBe('星')
    const bandBtn = wrapper.findAll('button').find((b) => b.text() === 'Ave Mujica')
    expect(bandBtn.attributes('aria-pressed')).toBe('true')
    expect(wrapper.text()).toContain('45 首')
  })

  it('切换乐队：页码归 1 并写回地址，只发一次请求', async () => {
    api.listSongs.mockReset()
    const { router } = await mountView('/songs?band=2&page=2')
    api.listSongs.mockClear()
    await wrapper.findAll('button').find((b) => b.text() === '全部').trigger('click')
    await flushPromises()
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/songs')
    expect(api.listSongs).toHaveBeenCalledTimes(1)
    expect(api.listSongs.mock.calls[0][0]).toMatchObject({ bandId: undefined, keyword: undefined, page: 1 })
  })

  it('输入关键词防抖后写回地址（页码归 1），地址变化时从地址恢复筛选', async () => {
    api.listSongs.mockReset()
    const { router } = await mountView('/songs?band=1&page=2')
    api.listSongs.mockClear()
    const input = wrapper.find('input[type="search"]')
    await input.setValue('春日影')
    await input.trigger('input')
    expect(api.listSongs).not.toHaveBeenCalled()       // 防抖中
    await wait(360)
    await flushPromises()
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ band: '1', keyword: '春日影' })
    expect(api.listSongs).toHaveBeenCalledTimes(1)
    expect(api.listSongs.mock.calls[0][0]).toMatchObject({ bandId: 1, keyword: '春日影', page: 1 })

    // 地址变化（前进/后退或外部链接）→ 从地址恢复状态并重新加载
    api.listSongs.mockClear()
    await router.push('/songs?band=2&keyword=' + encodeURIComponent('雪') + '&page=2')
    await flushPromises()
    await flushPromises()
    expect(wrapper.find('input[type="search"]').element.value).toBe('雪')
    expect(api.listSongs).toHaveBeenCalledTimes(1)
    expect(api.listSongs.mock.calls[0][0]).toMatchObject({ bandId: 2, keyword: '雪', page: 2 })
  })

  it('清空筛选后地址不带回旧条件', async () => {
    api.listSongs.mockReset()
    const { router } = await mountView('/songs?keyword=' + encodeURIComponent('不存在'), { content: [], totalElements: 0, totalPages: 0 })
    expect(wrapper.text()).toContain('没有找到匹配的歌曲')
    const clear = wrapper.findAll('button').find((b) => b.text() === '清空筛选')
    await clear.trigger('click')
    await flushPromises()
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({})
    const last = api.listSongs.mock.calls.at(-1)[0]
    expect(last).toMatchObject({ bandId: undefined, keyword: undefined, page: 1 })
  })

  it('「播放本页」明确替换队列；空队列行内播放从本页所选项建队并标注来源', async () => {
    api.listSongs.mockReset()
    const { pinia } = await mountView('/songs?band=1')
    const player = usePlayerStore(pinia)

    const rowPlay = wrapper.find('button[aria-label^="播放 "]')
    await rowPlay.trigger('click')
    expect(player.queue).toHaveLength(1)
    expect(player.queueSource).toBe('本页歌曲')
    expect(player.notice).toContain('正在试听本页歌曲')

    player.stop()
    await wrapper.findAll('button').find((b) => b.text().includes('播放本页')).trigger('click')
    expect(player.queue).toHaveLength(1)
    expect(player.queueSource).toBe('本页歌曲')
    player.stop()
  })
})
