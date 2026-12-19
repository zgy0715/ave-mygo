import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'

const searchAll = vi.fn()
vi.mock('@/api/search', () => ({ searchAll: (...a) => searchAll(...a) }))

const { default: SearchBox } = await import('@/components/SearchBox.vue')
const { useUiStore } = await import('@/stores/ui')

let wrapper
let router
let pinia
function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/songs', component: { template: '<div />' } },
      { path: '/songs/:id', component: { template: '<div />' } },
      { path: '/events/:id', component: { template: '<div />' } },
    ],
  })
}

async function mountBox() {
  pinia = createPinia()
  router = makeRouter()
  await router.push('/')
  await router.isReady()
  wrapper = mount(SearchBox, { global: { plugins: [pinia, router] }, attachTo: document.body })
  await wrapper.find('button[aria-label="搜索"]').trigger('click')
  await flushPromises()
  return wrapper
}

const type = async (value) => {
  const input = wrapper.find('input')
  await input.setValue(value)
  await input.trigger('input')
}

describe('SearchBox（M02）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    searchAll.mockReset()
    document.body.innerHTML = ''
  })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it('输入变化立即进入等待状态，不闪现「没找到」；最新请求成功且为空才显示无结果', async () => {
    await mountBox()
    searchAll.mockResolvedValue({ songs: [], events: [] })
    await type('影')
    // 防抖还没触发：应显示「搜索中…」而不是「没找到」
    expect(wrapper.text()).toContain('搜索中')
    expect(wrapper.text()).not.toContain('没找到')
    await vi.advanceTimersByTimeAsync(200)
    expect(wrapper.text()).toContain('搜索中')
    await vi.advanceTimersByTimeAsync(150)
    await flushPromises()
    expect(searchAll).toHaveBeenCalledWith('影', 5)
    expect(wrapper.text()).toContain('没找到「影」')
  })

  it('搜索失败展示重试，点击重试后恢复结果', async () => {
    await mountBox()
    searchAll.mockRejectedValueOnce(new Error('network'))
    await type('春日影')
    await vi.advanceTimersByTimeAsync(300)
    await flushPromises()
    expect(wrapper.text()).toContain('搜索失败')
    expect(wrapper.text()).not.toContain('没找到')

    searchAll.mockResolvedValueOnce({ songs: [{ id: 3, title: '春日影', bandName: 'MyGO!!!!!', duration: 260 }], events: [] })
    const retry = wrapper.findAll('button').find((b) => b.text() === '重试')
    await retry.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('春日影')
  })

  it('搜索展开状态写入 ui store（供窄屏隐藏 Logo / 登录入口 / 菜单页签），Esc 关闭并清空', async () => {
    await mountBox()
    const ui = useUiStore(pinia)
    expect(ui.searchOpen).toBe(true)
    const input = wrapper.find('input')
    await input.setValue('迷星叫')
    await input.trigger('keydown', { key: 'Escape' })
    expect(ui.searchOpen).toBe(false)
    expect(wrapper.find('button[aria-label="搜索"]').exists()).toBe(true)
    await flushPromises()
    expect(input.element.value).toBe('')
  })
})
