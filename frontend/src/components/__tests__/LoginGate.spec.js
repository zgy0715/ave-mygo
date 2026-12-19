import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import LoginGate from '@/components/LoginGate.vue'

let wrapper
let router
let pinia
let trigger

async function mountGate(props = {}, initialPath = '/songs?band=1&page=2') {
  pinia = createPinia()
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/songs', component: { template: '<div />' } },
      { path: '/login', component: { template: '<div />' } },
    ],
  })
  await router.push(initialPath)
  await router.isReady()
  wrapper = mount(LoginGate, {
    props: { open: false, action: '加入歌单', ...props },
    global: { plugins: [pinia, router] },
    attachTo: document.body,
  })
  return wrapper
}

const dialog = () => document.querySelector('[role="dialog"]')
const buttons = () => Array.from(dialog()?.querySelectorAll('button') || [])

describe('LoginGate（N03）', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
    sessionStorage.clear()
    trigger = document.createElement('button')
    trigger.textContent = '加入歌单'
    document.body.appendChild(trigger)
  })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
  })

  it('按动作给出完整标题，打开时焦点移入弹窗，Esc 关闭并恢复焦点', async () => {
    await mountGate()
    trigger.focus()
    await wrapper.setProps({ open: true })
    await flushPromises()
    expect(dialog().textContent).toContain('登录后可加入歌单')
    expect(dialog().contains(document.activeElement)).toBe(true)

    dialog().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    expect(wrapper.emitted('update:open')?.at(-1)).toEqual([false])
    await wrapper.setProps({ open: false })
    await flushPromises()
    expect(document.activeElement).toBe(trigger)
  })

  it('Tab / Shift+Tab 在弹窗内循环', async () => {
    await mountGate()
    await wrapper.setProps({ open: true })
    await flushPromises()
    const list = buttons()
    const first = list[0]
    const last = list[list.length - 1]

    last.focus()
    last.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(first)

    first.focus()
    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(last)
  })

  it('「取消」只关闭本次；「本次不再提醒」写入会话标记', async () => {
    await mountGate()
    await wrapper.setProps({ open: true })
    await flushPromises()
    buttons().find((b) => b.textContent.trim() === '取消').click()
    await flushPromises()
    expect(wrapper.emitted('update:open')?.at(-1)).toEqual([false])
    expect(sessionStorage.getItem('loginGate:dismissed')).toBeNull()

    await wrapper.setProps({ open: true })
    await flushPromises()
    buttons().find((b) => b.textContent.trim() === '本次不再提醒').click()
    await flushPromises()
    expect(sessionStorage.getItem('loginGate:dismissed')).toBe('1')
  })

  it('去登录保留当前地址与筛选条件（redirect 带 query）', async () => {
    await mountGate()
    await wrapper.setProps({ open: true })
    await flushPromises()
    buttons().find((b) => b.textContent.trim() === '去登录').click()
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/login')
    expect(router.currentRoute.value.query.redirect).toBe('/songs?band=1&page=2')
  })
})
