<script setup>
import { RouterLink, useRoute } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useUiStore } from '@/stores/ui'
import SearchBox from '@/components/SearchBox.vue'

/**
 * 顶部栏（docs/22 V01 / M02）：
 * - 桌面常驻导航：首页 / 曲库 / 乐队 / 演出 / 我的音乐；右侧搜索 + 账号
 * - 手机：窄屏搜索展开时独占顶栏（隐藏 Logo、登录入口与右缘菜单页签，保留关闭键）
 * - 全站导航仍保留右缘 MENU 页签（SideMenu）
 */
const auth = useAuthStore()
const ui = useUiStore()
const route = useRoute()

const navLinks = [
  { to: '/', label: '首页', exact: true },
  { to: '/songs', label: '曲库' },
  { to: '/bands', label: '乐队' },
  { to: '/events', label: '演出' },
  { to: '/favorites', label: '我的音乐', match: ['/favorites', '/playlists', '/orders'] },
]
function isActive(l) {
  if (l.exact) return route.path === l.to
  if (l.match) return l.match.some((p) => route.path === p || route.path.startsWith(`${p}/`))
  return route.path === l.to || route.path.startsWith(`${l.to}/`)
}
</script>

<template>
  <header class="sticky top-0 z-30 border-b border-line bg-base/85 pt-[env(safe-area-inset-top)] backdrop-blur-md">
    <div
      class="wrap flex h-16 flex-nowrap items-center justify-between gap-3 !pr-16 sm:gap-4 sm:!pr-24"
      :class="ui.searchOpen && 'max-sm:!pr-3'"
    >
      <!-- Logo：窄屏搜索展开时让位 -->
      <RouterLink
        to="/"
        class="flex shrink-0 items-baseline gap-2 whitespace-nowrap"
        :class="ui.searchOpen && 'max-sm:hidden'"
      >
        <span class="serif text-base font-semibold tracking-wide text-ink sm:text-xl">BanG Dream!</span>
        <span class="micro-accent hidden sm:inline">/ LIVE</span>
      </RouterLink>

      <!-- 桌面常驻导航 -->
      <nav class="hidden items-center gap-0.5 md:flex" aria-label="主导航">
        <RouterLink
          v-for="l in navLinks"
          :key="l.to"
          :to="l.to"
          class="rounded-full px-2.5 py-1.5 text-xs font-medium transition-colors duration-200"
          :class="isActive(l) ? 'bg-primary/10 text-primary' : 'text-dim hover:text-ink'"
          :aria-current="isActive(l) ? 'page' : undefined"
        >
          {{ l.label }}
        </RouterLink>
      </nav>

      <!-- 右侧：搜索 + 登录态（窄屏搜索展开时隐藏登录态） -->
      <div class="flex min-w-0 flex-1 items-center justify-end gap-2 sm:flex-none sm:shrink-0 sm:gap-3">
        <SearchBox />
        <div class="items-center gap-2 sm:gap-3" :class="ui.searchOpen ? 'hidden sm:flex' : 'flex'">
          <template v-if="auth.isLogin">
            <RouterLink
              v-if="auth.user?.role === 'ADMIN'"
              to="/admin"
              class="micro hidden py-1 transition-colors duration-300 hover:text-primary sm:block"
              :class="route.path.startsWith('/admin') && 'text-primary'"
            >
              管理 ADMIN
            </RouterLink>
            <RouterLink
              to="/orders"
              class="micro hidden py-1 transition-colors duration-300 hover:text-primary sm:block"
              :class="route.path.startsWith('/orders') && 'text-primary'"
            >
              我的订单 ORDERS
            </RouterLink>
            <RouterLink
              to="/profile"
              class="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-sm font-semibold text-white shadow-md transition-transform duration-300 hover:scale-105"
              :title="auth.nickname"
              style="transition-timing-function: cubic-bezier(0.34, 1.56, 0.64, 1)"
            >
              {{ auth.nickname.slice(0, 1).toUpperCase() }}
            </RouterLink>
          </template>
          <RouterLink v-else to="/login" class="link-ext mono whitespace-nowrap text-xs tracking-[0.2em] text-ink">
            登录<span class="hidden sm:inline"> LOGIN</span> <span class="arrow">↗</span>
          </RouterLink>
        </div>
      </div>
    </div>
  </header>
</template>
