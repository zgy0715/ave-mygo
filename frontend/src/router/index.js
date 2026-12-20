import { createRouter, createWebHistory } from 'vue-router'
import { useAuthStore } from '@/stores/auth'

// meta.title：浏览器标签/历史条目的可读名称（afterEach 统一写入 document.title）
const routes = [
  { path: '/', name: 'home', component: () => import('@/views/HomeView.vue'), meta: { title: '首页' } },
  { path: '/songs', name: 'songs', component: () => import('@/views/SongsView.vue'), meta: { title: '歌曲库' } },
  { path: '/songs/:id', name: 'song-detail', component: () => import('@/views/SongDetailView.vue'), meta: { title: '歌曲详情' } },
  { path: '/player', name: 'player', component: () => import('@/views/PlayerView.vue'), meta: { title: '全屏播放' } },
  { path: '/albums/:id', name: 'album-detail', component: () => import('@/views/AlbumDetailView.vue'), meta: { title: '专辑' } },
  { path: '/bands', name: 'bands', component: () => import('@/views/BandsView.vue'), meta: { title: '乐队' } },
  { path: '/bands/:id', name: 'band', component: () => import('@/views/BandView.vue'), meta: { title: '乐队主页' } },
  { path: '/events', name: 'events', component: () => import('@/views/EventsView.vue'), meta: { title: '演出日程' } },
  { path: '/events/:id', name: 'event-detail', component: () => import('@/views/EventDetailView.vue'), meta: { title: '演出详情' } },
  { path: '/login', name: 'login', component: () => import('@/views/LoginView.vue'), meta: { title: '登录 / 注册' } },
  { path: '/orders', name: 'orders', component: () => import('@/views/OrdersView.vue'), meta: { title: '我的订单', requiresAuth: true } },
  { path: '/favorites', name: 'favorites', component: () => import('@/views/FavoritesView.vue'), meta: { title: '我的收藏', requiresAuth: true } },
  { path: '/playlists', name: 'playlists', component: () => import('@/views/PlaylistsView.vue'), meta: { title: '我的歌单', requiresAuth: true } },
  { path: '/playlists/:id', name: 'playlist-detail', component: () => import('@/views/PlaylistDetailView.vue'), meta: { title: '歌单详情', requiresAuth: true } },
  { path: '/profile', name: 'profile', component: () => import('@/views/ProfileView.vue'), meta: { title: '个人中心', requiresAuth: true } },
  { path: '/admin', name: 'admin', component: () => import('@/views/AdminView.vue'), meta: { title: '歌曲管理', requiresAuth: true, requiresAdmin: true } },
  { path: '/:pathMatch(.*)*', name: 'not-found', component: () => import('@/views/NotFoundView.vue'), meta: { title: '页面不存在' } },
]

/**
 * 滚动位置管理（不依赖 vue-router 内部的 savedPosition 时序）：
 * - before 导航：把「离开的页面 + 当时的 scrollY」记进自己的 Map
 * - popstate（浏览器/PageBack 返回）：用 Map 里的位置恢复
 * - 恢复用 rAF 逐帧重试 2.5s：目标页数据异步到达前高度不足，一次性 scrollTo 会被 clamp 成 0
 * - 用户一旦滚轮/触摸，立刻放弃恢复，不抢方向盘
 */
const scrollMemo = new Map()
let pendingRestorePop = false

/** 后退/前进时浏览器已把地址栏改成目标地址；push/replace 导航时地址栏仍是旧地址 */
function locationIs(fullPath) {
  return window.location.pathname + window.location.search + window.location.hash === fullPath
}

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
  // 滚动统一由 afterEach + restoreScroll 接管（返回恢复 / 新导航回顶）
  scrollBehavior() { return false },
})

let cancelRestore = null

/** 逐帧落位：高度不够时持续重试，到位或超时/用户干预即停 */
function restoreScroll(target) {
  cancelRestore?.()
  const lenis = window.__lenis
  if (!target || target <= 0) {
    lenis?.scrollTo(0, { immediate: true, force: true })
    return
  }

  let stopped = false
  const stop = () => { stopped = true; cleanup() }
  const cleanup = () => {
    window.removeEventListener('wheel', stop)
    window.removeEventListener('touchstart', stop)
    window.removeEventListener('keydown', stop)
    cancelRestore = null
  }
  cancelRestore = stop
  window.addEventListener('wheel', stop, { passive: true })
  window.addEventListener('touchstart', stop, { passive: true })
  window.addEventListener('keydown', stop)

  const start = performance.now()
  const tick = () => {
    if (stopped) return
    lenis?.scrollTo(target, { immediate: true, force: true })
    window.scrollTo(0, target)
    if (Math.abs(window.scrollY - target) <= 4 || performance.now() - start > 2500) { cleanup(); return }
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

// 离开前记录滚动位置；并标记本次是否为后退/前进（popstate 先改地址栏，再跑路由守卫）
router.beforeEach((to, from) => {
  if (from.name && from.fullPath !== to.fullPath) scrollMemo.set(from.fullPath, window.scrollY)
  pendingRestorePop = !!(from.name && from.fullPath !== to.fullPath && locationIs(to.fullPath))
})

// 登录守卫：无 token 跳 /login 并带 redirect，登录成功后回原页
// 管理守卫：requiresAdmin 且非 ADMIN → 回首页（前端侧拦截，后端接口另有双重校验）
router.beforeEach((to) => {
  const auth = useAuthStore()
  if (to.meta.requiresAuth && !auth.isLogin) {
    return { path: '/login', query: { redirect: to.fullPath } }
  }
  if (to.meta.requiresAdmin && auth.user?.role !== 'ADMIN') {
    return { path: '/' }
  }
})

// 页面标题 + 滚动落位
router.afterEach((to) => {
  document.title = to.meta.title ? `${to.meta.title} — BanG Dream! / LIVE` : 'BanG Dream! / LIVE'

  const pop = pendingRestorePop
  pendingRestorePop = false
  if (pop) {
    // 后退/前进：用离开时记下的滚动位置恢复
    restoreScroll(scrollMemo.get(to.fullPath) ?? 0)
  } else {
    // 新导航：无条件回顶部（不能用任何遗留的后退位置，否则会把新页面甩到别处）
    restoreScroll(0)
  }
})

export default router
