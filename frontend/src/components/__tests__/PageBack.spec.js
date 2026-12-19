import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import PageBack from '@/components/PageBack.vue'

let router
let wrapper

async function makeRouter() {
  const r = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/songs', component: { template: '<div />' } },
      { path: '/songs/:id', component: { template: '<div />' } },
    ],
  })
  await r.push('/songs/2')
  await r.isReady()
  return r
}

const mountBack = () => {
  wrapper = mount(PageBack, {
    props: { label: '歌曲库', fallback: '/songs' },
    global: { plugins: [router] },
  })
  return wrapper
}

describe('PageBack（N02）', () => {
  beforeEach(() => {
    window.history.replaceState(null, '')
  })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    vi.restoreAllMocks()
  })

  it('有站内历史：主按钮「返回上一页」走 back，另给直达列表的独立链接', async () => {
    window.history.replaceState({ back: '/songs/1' }, '')
    router = await makeRouter()
    mountBack()
    const text = wrapper.text()
    expect(text).toContain('返回上一页')
    expect(text).toContain('歌曲库')
    expect(text).not.toContain('返回歌曲库')
    const link = wrapper.find('a')
    expect(link.attributes('href')).toBe('/songs')

    const back = vi.spyOn(router, 'back').mockImplementation(() => {})
    await wrapper.findAll('button').find((b) => b.text().includes('返回上一页')).trigger('click')
    expect(back).toHaveBeenCalledTimes(1)
  })

  it('直链 / 新标签进入（无站内历史）：只显示「返回歌曲库」并直达兜底列表', async () => {
    window.history.replaceState(null, '')
    router = await makeRouter()
    mountBack()
    expect(wrapper.text()).toContain('返回歌曲库')
    expect(wrapper.text()).not.toContain('返回上一页')
    expect(wrapper.find('a').exists()).toBe(false)

    await wrapper.find('button').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/songs')
  })
})
