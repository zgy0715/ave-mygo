import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

const api = vi.hoisted(() => ({ createOrder: vi.fn(), payOrder: vi.fn(), cancelOrder: vi.fn(), myOrders: vi.fn(async () => []) }))
const eventApi = vi.hoisted(() => ({
  getEvent: vi.fn(async () => ({ id: 1, title: '测试演出', status: 'PUBLISHED', sessions: [{ id: 11, name: '测试场次', status: 'ONSALE', ticketTypes: [{ id: 21, name: '普通票', price: 100, availableStock: 20, maxPerUser: 4 }] }] })),
  getSetlist: vi.fn(async () => []),
}))
const playback = vi.hoisted(() => ({ playQueue: vi.fn() }))
vi.mock('@/api/order', () => api)
const playlistApi = vi.hoisted(() => ({ createPlaylistFromSetlist: vi.fn() }))
vi.mock('@/api/playlist', () => playlistApi)
vi.mock('@/router', () => ({ default: { currentRoute: { value: { path: '/events/1', fullPath: '/events/1' } }, push: vi.fn() } }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ isLogin: true }) }))
vi.mock('vue-router', () => ({ useRoute: () => ({ params: { id: '1' }, query: {}, fullPath: '/events/1' }), useRouter: () => ({ push: vi.fn() }), RouterLink: { template: '<a><slot /></a>' } }))
vi.mock('@/api/event', () => eventApi)
vi.mock('@/api/song', () => ({ listBands: vi.fn(async () => []) }))
vi.mock('@/api/reminder', () => ({ myReminders: vi.fn(async () => []), subscribeReminder: vi.fn(), cancelReminder: vi.fn() }))
vi.mock('@/stores/player', () => ({ usePlayerStore: () => playback }))
const { default: EventDetail } = await import('@/views/EventDetailView.vue')
let wrapper
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  playback.playQueue.mockReset()
})

describe('演出购票', () => {
  it('请求未完成时连续点击只下单一次，失败后可重试', async () => {
    let fail
    api.createOrder.mockReset().mockImplementationOnce(() => new Promise((resolve, reject) => { fail = reject }))
      .mockResolvedValueOnce({ orderNo: 'TEST-2', status: 'PENDING_PAYMENT', payDeadline: '2030-01-01T12:00:00', totalAmount: 100, quantity: 1 })
    wrapper = mount(EventDetail, { global: { stubs: { FavoriteButton: true, PageBack: true, LoginGate: true, StatusBadge: true } } })
    await flushPromises()
    const button = wrapper.findAll('button').find((b) => b.text() === '立即购买')
    button.element.click()
    button.element.click()
    await flushPromises()
    expect(api.createOrder).toHaveBeenCalledTimes(1)
    expect(button.element.disabled).toBe(true)
    fail(new Error('测试断网'))
    await flushPromises()
    expect(button.element.disabled).toBe(false)
    await button.trigger('click')
    await flushPromises()
    expect(api.createOrder).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('TEST-2')
  })

  it('按本场曲序试听时保留重复演奏项、顺序与安可标记', async () => {
    eventApi.getSetlist.mockResolvedValueOnce([
      { orderNo: 1, encore: false, songId: 9, songTitle: '第一首', bandName: 'MyGO!!!!!', duration: 200, audioUrl: 'https://audio.example.test/one.m4a' },
      { orderNo: 2, encore: false, songId: 2, songTitle: '无音源', bandName: 'MyGO!!!!!', duration: 180, audioUrl: null, streamUrl: 'https://example.test/official' },
      { orderNo: 3, encore: true, songId: 9, songTitle: '第一首', bandName: 'MyGO!!!!!', duration: 200, audioUrl: 'https://audio.example.test/one.m4a' },
    ])
    wrapper = mount(EventDetail, { global: { stubs: { FavoriteButton: true, PageBack: true, LoginGate: true, StatusBadge: true } } })
    await flushPromises()

    expect(wrapper.findAll('a').some((link) => link.text() === '官方链接')).toBe(true)
    await wrapper.findAll('button').find((button) => button.text().includes('按本场曲序试听')).trigger('click')

    expect(playback.playQueue).toHaveBeenCalledWith([
      expect.objectContaining({ id: 9, title: '第一首', orderNo: 1, encore: false }),
      expect.objectContaining({ id: 2, title: '无音源', orderNo: 2, encore: false, streamUrl: 'https://example.test/official' }),
      expect.objectContaining({ id: 9, title: '第一首', orderNo: 3, encore: true }),
    ], 0, { label: '测试演出 · 测试场次 曲序', mode: 'order' })
  })

  it('缺源曲的 MV / 官方链接只放行 http(s) 与受信平台，javascript: 不出现在 href', async () => {
    eventApi.getSetlist.mockResolvedValueOnce([
      { orderNo: 1, encore: false, songId: 2, songTitle: '危险链接', mvUrl: 'javascript:alert(1)', mvPlatform: 'BILIBILI', streamUrl: 'javascript:alert(2)', duration: 180, audioUrl: null },
      { orderNo: 2, encore: false, songId: 3, songTitle: '正常外链', mvUrl: 'https://player.bilibili.com/player.html?bvid=BV1test', mvPlatform: 'BILIBILI', duration: 180, audioUrl: null },
    ])
    wrapper = mount(EventDetail, { global: { stubs: { FavoriteButton: true, PageBack: true, LoginGate: true, StatusBadge: true } } })
    await flushPromises()
    const hrefs = wrapper.findAll('a').map((a) => a.attributes('href')).filter(Boolean)
    expect(hrefs.some((h) => h.startsWith('javascript:'))).toBe(false)
    expect(wrapper.text()).toContain('暂无试听')
    expect(hrefs).toContain('https://www.bilibili.com/video/BV1test')
  })

  it('快速切换场次时忽略旧曲表的迟到响应', async () => {
    eventApi.getEvent.mockResolvedValueOnce({
      id: 1,
      title: '测试演出',
      status: 'PUBLISHED',
      sessions: [
        { id: 11, name: '昼场', status: 'ONSALE', ticketTypes: [] },
        { id: 12, name: '夜场', status: 'ONSALE', ticketTypes: [] },
      ],
    })
    let resolveOldSetlist
    eventApi.getSetlist.mockReset()
      .mockImplementationOnce(() => new Promise((resolve) => { resolveOldSetlist = resolve }))
      .mockResolvedValueOnce([{ orderNo: 1, encore: false, songId: 12, songTitle: '新场曲', duration: 200, audioUrl: 'https://audio.example.test/new.m4a' }])
    wrapper = mount(EventDetail, { global: { stubs: { FavoriteButton: true, PageBack: true, LoginGate: true, StatusBadge: true } } })
    await flushPromises()

    await wrapper.findAll('button').find((button) => button.text().includes('夜场')).trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('新场曲')

    resolveOldSetlist([{ orderNo: 1, encore: false, songId: 11, songTitle: '旧场曲', duration: 200, audioUrl: 'https://audio.example.test/old.m4a' }])
    await flushPromises()
    expect(wrapper.text()).toContain('新场曲')
    expect(wrapper.text()).not.toContain('旧场曲')
  })

  it('保存为歌单：提示收录/重复/不可用数量并给出歌单链接', async () => {
    eventApi.getSetlist.mockResolvedValueOnce([
      { orderNo: 1, encore: false, songId: 9, songTitle: '第一首', duration: 200, audioUrl: 'https://a.test/1.m4a' },
      { orderNo: 2, encore: true, songId: 9, songTitle: '第一首', duration: 200, audioUrl: 'https://a.test/1.m4a' },
    ])
    playlistApi.createPlaylistFromSetlist.mockResolvedValueOnce({
      playlist: { id: 55, name: '测试演出 · 测试场次 曲序', songs: [] },
      addedCount: 1, skippedDuplicateCount: 1, unavailableCount: 0,
    })
    wrapper = mount(EventDetail, { global: { stubs: { FavoriteButton: true, PageBack: true, LoginGate: true, StatusBadge: true } } })
    await flushPromises()
    await wrapper.findAll('button').find((b) => b.text() === '保存为歌单').trigger('click')
    await flushPromises()
    expect(playlistApi.createPlaylistFromSetlist).toHaveBeenCalledWith(11)
    const text = wrapper.text()
    expect(text).toContain('已保存到歌单')
    expect(text).toContain('1 首')
    expect(text).toContain('跳过重复 1 首')
    expect(text).toContain('去歌单查看')
  })
})
