import { defineStore } from 'pinia'

/**
 * 全局 UI 状态（跨组件协调用）：
 * - searchOpen：顶栏搜索展开时，窄屏隐藏 Logo / 登录入口 / 右缘菜单页签，搜索独占顶栏
 * - queueOpen：播放队列抽屉展开时，收起右下角助手悬浮入口，避免遮挡队列移除按钮
 */
export const useUiStore = defineStore('ui', {
  state: () => ({
    searchOpen: false,
    queueOpen: false,
  }),
  actions: {
    setSearchOpen(v) { this.searchOpen = !!v },
    setQueueOpen(v) { this.queueOpen = !!v },
  },
})
