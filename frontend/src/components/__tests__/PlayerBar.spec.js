import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'

const h = vi.hoisted(() => ({ ctor: vi.fn(), instances: [] }))
vi.mock('howler', () => ({
  Howl: class {
    constructor(opts) {
      this.opts = opts
      this.handlers = {}
      this._seek = 0
      this._dur = 30
      h.ctor(opts)
      h.instances.push(this)
    }
    on(evt, fn) { (this.handlers[evt] ||= []).push(fn); return this }
    emit(evt, ...args) { (this.handlers[evt] || []).slice().forEach((fn) => fn(...args)) }
    play() { return 1 }
    pause() {}
    seek(t) { if (t === undefined) return this._seek; this._seek = t; return this }
    duration() { return this._dur }
    volume() {}
    unload() {}
  },
}))

const { default: PlayerBar } = await import('@/components/PlayerBar.vue')
const { usePlayerStore } = await import('@/stores/player')
const { useUiStore } = await import('@/stores/ui')

const song = (over = {}) => ({ id: 1, title: '迷星叫', duration: 246, audioUrl: 'https://example.com/1.mp3', bandId: 1, ...over })
const latest = () => h.instances[h.instances.length - 1]

let wrapper
let pinia
let router
let player
let ui

beforeEach(async () => {
  h.ctor.mockClear()
  h.instances.length = 0
  pinia = createPinia()
  setActivePinia(pinia)
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/songs/:id', component: { template: '<div />' } },
    ],
  })
  await router.push('/')
  await router.isReady()
  player = usePlayerStore(pinia)
  ui = useUiStore(pinia)
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})
const mountBar = async () => {
  wrapper = mount(PlayerBar, { global: { plugins: [pinia, router] }, attachTo: document.body })
  await wrapper.vm.$nextTick()
  return wrapper
}

describe('PlayerBar（V03 / M03）', () => {
  it('加载中显示「--:--」并禁用拖动；收到媒体 play 后显示真实片段时长与暂停键', async () => {
    player.playQueue([song({ id: 1 }), song({ id: 2, title: '歌2' })], 0)
    await mountBar()
    expect(wrapper.find('button[aria-label="加载中"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('--:--')
    const slider = wrapper.find('[role="slider"]')
    expect(slider.attributes('aria-disabled')).toBe('true')

    latest()._dur = 30
    latest()._seek = 15
    latest().emit('play')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('button[aria-label="暂停"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('0:30')
    expect(wrapper.find('[role="slider"]').attributes('aria-disabled')).toBe('false')
  })

  it('加载失败：展示重试 / 跳过 / 查看 MV 官方链接入口', async () => {
    player.playQueue([song({ id: 7, title: '坏曲' })], 0)
    await mountBar()
    latest().emit('loaderror', 0, 'decode failed')
    await wrapper.vm.$nextTick()
    const text = wrapper.text()
    expect(text).toContain('加载失败')
    expect(text).toContain('重试')
    expect(text).toContain('跳过')
    expect(wrapper.find('a[href="/songs/7"]').exists()).toBe(true)
    expect(wrapper.find('button[aria-label="重试"]').exists()).toBe(true)
  })

  it('浏览器拦截自动播放：显示「点击继续试听」，不自动跳歌', async () => {
    player.playQueue([song({ id: 1 }), song({ id: 2 })], 0)
    await mountBar()
    latest().emit('playerror', 0, 'Playback was unable to start. This is most commonly an issue on mobile devices and Chrome where playback was not within a user interaction.')
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('点击继续试听')
    expect(player.current.id).toBe(1)
    expect(h.ctor).toHaveBeenCalledTimes(1)
  })

  it('队列抽屉：移除按钮常驻可见（不依赖 hover）；清空即停止播放；助手入口由 ui 状态避让', async () => {
    player.playQueue([song({ id: 1, title: '歌1' }), song({ id: 2, title: '歌2' })], 0)
    await mountBar()
    ui.setQueueOpen(true)
    await wrapper.vm.$nextTick()
    const removeBtn = wrapper.find('button[aria-label="从队列移除《歌1》"]')
    expect(removeBtn.exists()).toBe(true)
    expect(removeBtn.classes().join(' ')).not.toContain('opacity-0')
    await removeBtn.trigger('click')
    expect(player.queue.map((s) => s.title)).toEqual(['歌2'])

    await wrapper.findAll('button').find((b) => b.text() === '清空').trigger('click')
    expect(player.queue).toHaveLength(0)
    expect(ui.queueOpen).toBe(false)
  })

  it('播完队列后显示结束原因与「重新播放」', async () => {
    player.mode = 'order'
    player.playQueue([song({ id: 1 })], 0)
    await mountBar()
    latest().emit('play')
    latest().emit('end')
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('本队列已播放完毕')
    expect(wrapper.text()).toContain('重新播放')
    expect(wrapper.find('button[aria-label="重新播放"]').exists()).toBe(true)
  })
})
