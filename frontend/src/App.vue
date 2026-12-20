<script setup>
/**
 * 应用外壳：顶部导航 + 路由视图 + 全局播放条 + 页脚。
 * - grain：全站噪点纹理层（浅底纸感）
 * - RouterView 包 <Transition name="page">：路由切换淡入上移
 */
import NavBar from '@/components/NavBar.vue'
import SideMenu from '@/components/SideMenu.vue'
import SiteFooter from '@/components/SiteFooter.vue'
import PlayerBar from '@/components/PlayerBar.vue'
import AssistantWidget from '@/components/AssistantWidget.vue'
import { watch } from 'vue'
import { useAuthStore } from '@/stores/auth'
import { useFavoriteStore } from '@/stores/favorites'
import { usePlayerStore } from '@/stores/player'

// 登录后一次性拉取收藏状态（供各处心形按钮即时判断）；登出时清空
const auth = useAuthStore()
const fav = useFavoriteStore()
const player = usePlayerStore()
watch(
  () => auth.isLogin,
  (logged) => { logged ? fav.loadAll() : fav.clear() },
  { immediate: true },
)

// 本机播放快照与最近播放按账号隔离：登录切到 user-<id>，退出登录清除该账号本机播放数据并回到游客归属
let lastOwner = null
watch(
  () => auth.user?.id,
  async (id) => {
    const next = id != null ? `user-${id}` : 'guest'
    const discarding = lastOwner != null && lastOwner !== 'guest' && next === 'guest'
    lastOwner = next
    await player.setOwner(next, { discardPrevious: discarding })
  },
  { immediate: true },
)
</script>

<template>
  <div class="grain flex min-h-screen flex-col">
    <NavBar />
    <SideMenu />
    <!-- pb-28 给底部播放条留位，避免遮内容 -->
    <main class="flex-1 pb-28">
      <RouterView v-slot="{ Component }">
        <Transition name="page" mode="out-in">
          <component :is="Component" />
        </Transition>
      </RouterView>
    </main>
    <SiteFooter />
    <PlayerBar />
    <AssistantWidget />
  </div>
</template>