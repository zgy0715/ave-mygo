import { defineStore } from 'pinia'
import { markRaw } from 'vue'
import { Howl } from 'howler'
import { hasSource } from '@/utils/playback'
import { getSongsBatch } from '@/api/song'

const VOL_KEY = 'player:volume'
const MODE_KEY = 'player:mode:v2'
const LEGACY_MODE_KEY = 'player:mode'
const SNAPSHOT_PREFIX = 'player:snapshot:v1:'
const RECENT_PREFIX = 'player:recent:v1:'
const RECENT_MAX = 30
const snapshotKey = (owner) => SNAPSHOT_PREFIX + owner
const recentKey = (owner) => RECENT_PREFIX + owner

/** 播放模式：order 顺序（播完停止）/ repeat 列表循环 / one 单曲循环 / shuffle 随机 */
export const MODES = ['order', 'repeat', 'one', 'shuffle']
export const MODE_LABELS = {
  order: '顺序播放',
  repeat: '列表循环',
  one: '单曲循环',
  shuffle: '随机播放',
}

function loadMode() {
  try {
    const v2 = localStorage.getItem(MODE_KEY)
    if (v2 && MODES.includes(v2)) return v2
    const legacy = localStorage.getItem(LEGACY_MODE_KEY)
    // 旧版 repeat 是「单曲循环」，与新版含义不同 → 迁移为 one
    if (legacy === 'repeat') { localStorage.setItem(MODE_KEY, 'one'); return 'one' }
    if (legacy === 'order' || legacy === 'shuffle') { localStorage.setItem(MODE_KEY, legacy); return legacy }
  } catch { /* 存储不可用 */ }
  return 'order'
}

let entrySeq = 0
const newEntry = (song) => ({ ...song, entryId: ++entrySeq })

/**
 * 全局播放器（Pinia，docs/22）：
 * - 状态机：idle / loading / playing / paused / waiting / error / ended
 * - 进度与拖动只认真实媒体时长（mediaDuration）；歌曲完整时长仅用于资料展示
 * - 没有官方试听外链的曲目绝不启动模拟计时；连续播放自动跳过并限制每轮每项最多尝试一次
 * - 单曲试听（play）：已在队列 → 定位；未入队 → 插到当前项之后并切换，不替换整条队列
 * - 整组播放（playQueue）：明确替换队列；与当前曲同曲时保留播放进度不打断
 * - 队列条目用 entryId 定位，歌曲 id 只识别作品（同一场 Live 可重复出现同一首）
 */
export const usePlayerStore = defineStore('player', {
  state: () => ({
    queue: [],
    currentIndex: -1,
    state: 'idle',
    endReason: '',            // '' | 'finished' | 'no-playable'
    position: 0,              // 秒（真实媒体位置）
    mediaDuration: 0,         // 秒（真实媒体片段时长；未知为 0）
    errorMessage: '',
    volume: (() => { try { return Number(localStorage.getItem(VOL_KEY)) || 0.8 } catch { return 0.8 } })(),
    muted: false,
    mode: loadMode(),
    queueModeOverride: null,   // 当前队列的临时模式（例如场次曲表固定按顺序）
    notice: '',               // 队列操作提示
    noticeUndo: false,        // 提示是否带「撤销」
    undoAvailable: false,
    barCollapsed: false,      // 收起 ≠ 停止，音乐继续
    queueSource: '',          // 当前队列来源标注（本页歌曲 / 歌单名）
    shuffleHistory: [],       // 随机模式下的上一条历史（供「上一首」回退）
    owner: 'guest',           // 本机快照归属：guest / user-<id>
    recent: [],               // 最近播放（只记实际开始出声的曲目）
  }),

  getters: {
    current: (s) => s.queue[s.currentIndex] || null,
    playbackMode: (s) => s.queueModeOverride || s.mode,
    isPlaying: (s) => s.state === 'playing',
    isLoading: (s) => s.state === 'loading',
    isPaused: (s) => s.state === 'paused',
    isWaiting: (s) => s.state === 'waiting',
    isError: (s) => s.state === 'error',
    isEnded: (s) => s.state === 'ended',
    isIdle: (s) => s.state === 'idle',
    /** 是否已拿到真实媒体时长（未知时禁用拖动、显示 --:--） */
    hasMediaDuration: (s) => s.mediaDuration > 0,
    canSeek: (s) => s.mediaDuration > 0 && (s.state === 'playing' || s.state === 'paused'),
    progressPct(s) {
      if (!this.mediaDuration) return 0
      return Math.max(0, Math.min(100, (s.position / s.mediaDuration) * 100))
    },
    /** 实际生效音量（静音时为 0） */
    effectiveVolume: (s) => (s.muted ? 0 : s.volume),
    playableCount: (s) => s.queue.filter((e) => hasSource(e)).length,
    canUndo: (s) => s.noticeUndo && s.undoAvailable,
  },

  actions: {
    /* ================= 队列查询辅助 ================= */

    /** 按歌曲 id 找队列条目：优先当前项 → 当前项之后最近的 → 队首 */
    _findEntryIndex(songId) {
      const idxs = []
      this.queue.forEach((e, i) => { if (e.id === songId) idxs.push(i) })
      if (!idxs.length) return -1
      if (idxs.includes(this.currentIndex)) return this.currentIndex
      const after = idxs.find((i) => i > this.currentIndex)
      return after !== undefined ? after : idxs[0]
    },

    /** 在列表中按方向找第一个有试听源的条目（最多扫描一整圈） */
    _findPlayableIndex(list, startIndex, dir = 1) {
      const n = list.length
      if (!n) return -1
      const start = Math.min(Math.max(startIndex, 0), n - 1)
      for (let step = 0; step < n; step++) {
        const i = dir >= 0 ? (start + step) % n : (start - step + n * 2) % n
        if (hasSource(list[i])) return i
      }
      return -1
    },

    /** 本轮已失败的队列条目（entryId 集合） */
    _failedSet() {
      if (!(this._failed instanceof Set)) this._failed = new Set()
      return this._failed
    },
    _resetFailed() {
      this._failed = new Set()
    },

    _clearUndo() {
      this._undo = null
      this.undoAvailable = false
      this.noticeUndo = false
    },

    _saveUndo(restart = false) {
      this._undo = {
        queue: [...this.queue],
        currentIndex: this.currentIndex,
        pinnedEntryId: this._pinnedEntryId ?? null,
        queueSource: this.queueSource,
        queueModeOverride: this.queueModeOverride,
        restart,
      }
      this.undoAvailable = true
    },

    /**
     * 撤销最近一次队列调整：
     * - 「下一首播放」的移动/插入：只还原顺序，不打断当前播放
     * - 「播放本页/整张歌单」替换了正在收听的旧队列：还原旧队列并恢复旧曲播放
     */
    undoQueueChange() {
      if (!this._undo) return false
      const snap = this._undo
      this.queue = snap.queue
      this.currentIndex = snap.currentIndex
      this._pinnedEntryId = snap.pinnedEntryId
      this.queueSource = snap.queueSource
      this.queueModeOverride = snap.queueModeOverride ?? null
      const restart = !!snap.restart
      this._undo = null
      this.undoAvailable = false
      this.noticeUndo = false
      if (restart && this.current && hasSource(this.current)) {
        this._resetFailed()
        this._start()
        this._notify('已撤销，恢复原队列并继续试听')
      } else {
        this._notify('已撤销队列调整')
      }
      this._persistSoon()
      return true
    },

    _notify(msg, { undo = false, ms } = {}) {
      this.notice = msg
      this.noticeUndo = !!undo
      clearTimeout(this._noticeTimer)
      this._noticeTimer = setTimeout(() => {
        this.notice = ''
        this.noticeUndo = false
        if (undo) {
          // 提示消失后不能再撤销，避免恢复一份陈旧快照
          this._undo = null
          this.undoAvailable = false
        }
      }, ms || (undo ? 4200 : 2200))
    },

    /* ================= 播放入口 ================= */

    /**
     * 单曲试听（搜索、首页、详情、曲库点播放图标统一走这里）：
     * - 缺源：不改队列、不打断当前播放，返回 'unplayable'
     * - 目标已在队列：定位该项（同曲则暂停/恢复）
     * - 未入队：插到当前项之后并切换，不替换其余队列
     * @returns {'unplayable'|'toggled'|'jumped'|'inserted'|'started'|'noop'}
     */
    play(song) {
      if (!song) return 'noop'
      this._resumeAt = 0
      this._pendingResume = 0
      if (!hasSource(song)) {
        this._notify(`《${song.title}》暂无试听音源，可查看详情里的 MV 或官方链接`)
        return 'unplayable'
      }
      const existing = this._findEntryIndex(song.id)
      if (existing >= 0) {
        if (existing === this.currentIndex) {
          if (this.state === 'idle' || this.state === 'ended' || this.state === 'error') {
            this._failedSet().delete(this.current.entryId)
            this._clearUndo()
            this._start()
            return 'started'
          }
          if (this.state === 'loading') return 'noop'
          this.toggle()
          return 'toggled'
        }
        this._clearUndo()
        this._pinnedEntryId = null
        this.currentIndex = existing
        this._resetFailed()
        this._start()
        return 'jumped'
      }
      this._clearUndo()
      this._pinnedEntryId = null
      this._resetFailed()
      if (!this.queue.length || this.currentIndex < 0) {
        this.queue = [newEntry(song)]
        this.currentIndex = 0
        this._start()
        return 'started'
      }
      const entry = newEntry(song)
      this.queue.splice(this.currentIndex + 1, 0, entry)
      this.currentIndex += 1
      this._start()
      return 'inserted'
    },

    /**
     * 整组播放（播放本页 / 播放整张歌单）：明确替换队列。
     * 若选中的首曲与当前正在播放的是同一首：只更新队列与来源，不打断播放。
     * @param {Array} list 歌曲列表
     * @param {number} index 起始位置
     * @param {{label?: string, mode?: string}} options label 用于提示与来源标注；mode 可为当前队列指定临时模式
     * @returns {'empty'|'unplayable'|'kept'|'replaced'}
     */
    playQueue(list, index = 0, options = {}) {
      this._resumeAt = 0
      this._pendingResume = 0
      const entries = (list || []).filter(Boolean).map(newEntry)
      if (!entries.length) { this.stop(); return 'empty' }
      const start = this._findPlayableIndex(entries, index, 1)
      if (start < 0) {
        this._notify('暂无可试听歌曲')
        return 'unplayable'
      }
      const prev = this.current
      const prevState = this.state
      const keepPlaying = !!prev && entries[start].id === prev.id
        && ['playing', 'paused', 'loading', 'waiting'].includes(prevState)
      // 替换一份正在收听的旧队列 → 提示里给「撤销」
      const undoReplace = !keepPlaying && this.queue.length > 0 && !!prev
        && !['idle', 'ended'].includes(prevState)
      if (undoReplace) this._saveUndo(true)
      else this._clearUndo()
      this.queue = entries
      this.currentIndex = start
      this.queueSource = options.label || ''
      this.queueModeOverride = MODES.includes(options.mode) ? options.mode : null
      this._pinnedEntryId = null
      this._resetFailed()
      this.shuffleHistory = []
      const count = this.playableCount
      if (keepPlaying) {
        this._currentEntryId = entries[start].entryId
        this._notify(`已更新队列：${options.label || '播放列表'}（${count} 首可试听）`)
        this._persistSoon()
        return 'kept'
      }
      const requested = Math.min(Math.max(index, 0), entries.length - 1)
      const skipped = start !== requested
      this._start()
      const prefix = options.label ? `正在试听${options.label}` : '开始播放队列'
      this._notify(
        `${prefix}（${count} 首可试听）${skipped ? '，已跳过无试听歌曲' : ''}`,
        { undo: undoReplace },
      )
      return 'replaced'
    },

    /**
     * 加入队列 / 下一首播放
     * - 空队列：仅加入不自动播放（提供播放按钮开始）
     * - 下一首播放：已在队列则移动到当前项之后；否则插入；可撤销
     * @returns {'queued'|'added'|'moved'|'exists'|'playing'}
     */
    addToQueue(song, next = false) {
      if (!song) return 'noop'
      const entry = newEntry(song)
      if (!this.queue.length || this.currentIndex < 0) {
        this._clearUndo()
        this._teardown()
        this.queue = [entry]
        this.currentIndex = 0
        this.state = 'idle'
        this.position = 0
        this.mediaDuration = 0
        this._notify('已加入队列，点击播放开始')
        this._persistSoon()
        return 'queued'
      }
      const existing = this._findEntryIndex(song.id)
      if (existing === this.currentIndex) {
        if (this.state === 'idle') { this._notify('已在队列中'); return 'exists' }
        this._notify('这首正在播放')
        return 'playing'
      }
      if (next) {
        this._saveUndo()
        if (existing >= 0) {
          const [moved] = this.queue.splice(existing, 1)
          let cur = this.currentIndex
          if (existing < cur) cur -= 1
          this.queue.splice(cur + 1, 0, moved)
          this.currentIndex = cur
          this._pinnedEntryId = moved.entryId
          this._notify(`下一首将播放《${moved.title}》`, { undo: true })
          this._persistSoon()
          return 'moved'
        }
        this.queue.splice(this.currentIndex + 1, 0, entry)
        this._pinnedEntryId = entry.entryId
        this._notify(`下一首将播放《${entry.title}》`, { undo: true })
        this._persistSoon()
        return 'added'
      }
      if (existing >= 0) {
        this._notify('已在队列中')
        return 'exists'
      }
      this.queue.push(entry)
      this._notify(`已加入队列（${this.queue.length} 首）`)
      this._persistSoon()
      return 'added'
    },

    /** 队列抽屉里点某一项：切过去播放（不改变队列顺序） */
    playAt(i) {
      if (i < 0 || i >= this.queue.length) return
      const entry = this.queue[i]
      if (!hasSource(entry)) {
        this._notify(`《${entry.title}》暂无试听音源，可前往详情查看 MV 或官方链接`)
        return
      }
      this._clearUndo()
      if (i === this.currentIndex) {
        if (['idle', 'ended', 'error'].includes(this.state)) {
          this._resumeAt = 0
          this._pendingResume = 0
          this._failedSet().delete(entry.entryId)
          this._start()
        } else {
          this.toggle()
        }
        return
      }
      this._resumeAt = 0
      this._pendingResume = 0
      this._pinnedEntryId = null
      this.currentIndex = i
      this._resetFailed()
      this._start()
    },

    /* ================= 播放控制 ================= */

    _checkFailGuard(howl, req) {
      return req === this._reqId && this._howl === howl
    },

    _syncDuration(howl) {
      try {
        const d = howl?.duration?.()
        if (typeof d === 'number' && Number.isFinite(d) && d > 0) this.mediaDuration = d
      } catch { /* 忽略 */ }
    },

    _start({ auto = false } = {}) {
      this._teardown()
      const entry = this.current
      if (!entry) { this.state = 'idle'; return }
      this._auto = auto
      const req = ++this._reqId
      this._currentEntryId = entry.entryId
      const resumeAt = this._resumeAt > 0 ? Number(this._resumeAt) : 0
      this._resumeAt = 0
      this._pendingResume = resumeAt
      this.position = resumeAt
      this.mediaDuration = 0
      this.errorMessage = ''
      this.endReason = ''
      this.barCollapsed = false
      this.state = 'loading'
      if (!hasSource(entry) || this._failedSet().has(entry.entryId)) {
        this._handleFailure('no-source')
        return
      }
      let howl
      try {
        howl = new Howl({
          src: [entry.audioUrl],
          html5: true,
          preload: true,
          volume: this.effectiveVolume,
        })
      } catch (e) {
        this._handleFailure(e)
        return
      }
      this._howl = markRaw(howl)
      const alive = () => req === this._reqId && this._howl === howl

      // 先注册事件再发起播放：旧回调被 reqId 隔离，不得改变新曲状态
      howl.on('load', () => {
        if (!alive()) return
        this._syncDuration(howl)
        this._applyPendingResume(howl)
      })
      howl.on('play', () => {
        if (!alive()) return
        this.state = 'playing'
        this._syncDuration(howl)
        this._applyPendingResume(howl)
        this._resetFailed()        // 成功开始新一轮播放，重置失败记录
        this._recordRecent(entry)  // 历史只记实际开始出声的试听
      })
      howl.on('pause', () => {
        if (!alive()) return
        if (this.state === 'playing') this.state = 'paused'
      })
      howl.on('end', () => { if (alive()) this._onEnded() })
      howl.on('loaderror', (_, err) => { if (alive()) this._handleFailure(err) })
      howl.on('playerror', (_, err) => {
        if (!alive()) return
        const msg = typeof err === 'string' ? err : err?.message || ''
        if (/user interaction|not allowed|autoplay/i.test(msg)) {
          // 浏览器自动播放策略拦截：保留当前项，等待用户点击
          this.state = 'waiting'
          this._notify('浏览器阻止了自动播放，点击继续试听')
        } else {
          this._handleFailure(err)
        }
      })

      try {
        howl.play()
      } catch (e) {
        this._handleFailure(e)
        return
      }

      // 真实媒体位置写回 store
      this._syncTimer = setInterval(() => {
        if (!alive() || this.state !== 'playing') return
        try {
          const t = howl.seek()
          if (typeof t === 'number' && Number.isFinite(t)) this.position = t
          if (!this.mediaDuration) this._syncDuration(howl)
          if (Date.now() - (this._lastPersist || 0) > 2000) this._persistSnapshotNow()
        } catch { /* 忽略读取异常 */ }
      }, 250)
      this._persistSoon()
    },

    /** 恢复本机快照后的首次开始：拿到媒体时长后定位到上次位置（只执行一次） */
    _applyPendingResume(howl) {
      if (!this._pendingResume) return
      const at = this._pendingResume
      const d = this.mediaDuration
      if (d > 0 && at >= d - 0.5) { this._pendingResume = 0; return }
      try { howl.seek(at); this.position = at } catch { /* 忽略 */ }
      this._pendingResume = 0
    },

    /** 播完一首：按模式决定单曲重播 / 下一首；单曲循环遇错不反复重试 */
    _onEnded() {
      const entry = this.current
      if (!entry) return
      if (this.playbackMode === 'one' && this._pinnedEntryId == null && !this._failedSet().has(entry.entryId)) {
        this._start({ auto: true })
        return
      }
      this._advance(+1, { auto: true })
    },

    /** 加载失败：标记本轮已失败；连续播放自动跳过，用户主动点播则停在错误态供重试/跳过 */
    _handleFailure(err) {
      const entry = this.current
      if (entry) this._failedSet().add(entry.entryId)
      const message = typeof err === 'string' && err !== 'no-source' ? err : (err?.message || '音源加载失败')
      this._teardown()
      this._auto = this._auto ?? false
      this.errorMessage = message
      this.state = 'error'
      this.position = 0
      this.mediaDuration = 0
      if (this._auto) {
        this._skipAfterFailure()
      } else if (entry) {
        this._notify(`《${entry.title}》加载失败，可重试或跳过`)
      }
    },

    /** 自动续播时跳过失败/缺源条目；每项每轮最多尝试一次，全失败则停止 */
    _skipAfterFailure() {
      const n = this.queue.length
      if (!n) { this._finish('no-playable'); return }
      // 顺序播放只向后找，不回头（否则「正常+失败」会在末尾无限循环）
      if (this.playbackMode === 'order' && !this._pinnedEntryId) {
        for (let i = this.currentIndex + 1; i < n; i++) {
          const e = this.queue[i]
          if (!hasSource(e) || this._failedSet().has(e.entryId)) continue
          this.currentIndex = i
          this._start({ auto: true })
          return
        }
        this._finish('no-playable')
        return
      }
      for (let step = 1; step < n; step++) {
        const i = (this.currentIndex + step) % n
        const e = this.queue[i]
        if (!hasSource(e) || this._failedSet().has(e.entryId)) continue
        this.currentIndex = i
        this._start({ auto: true })
        return
      }
      this._finish('no-playable')
    },

    _finish(reason) {
      this._teardown()
      this._auto = false
      this.state = 'ended'
      this.endReason = reason
      this.position = 0
      this.mediaDuration = 0
      this._pinnedEntryId = null
    },

    toggle() {
      const entry = this.current
      if (!entry) return
      this._persistSoon()
      switch (this.state) {
        case 'idle':
        case 'ended':
        case 'error': {
          this._resumeAt = 0
          this._pendingResume = 0
          if (!hasSource(entry)) {
            this._notify(`《${entry.title}》暂无试听音源，可查看详情里的 MV 或官方链接`)
            return
          }
          this._failedSet().delete(entry.entryId)
          this._clearUndo()
          this._start()
          return
        }
        case 'waiting':
        case 'paused': {
          if (!this._howl) { this._start(); return }
          this.state = 'loading'
          try { this._howl.play() } catch (e) { this._handleFailure(e) }
          return
        }
        case 'playing': {
          try { this._howl?.pause() } catch { /* 忽略 */ }
          this.state = 'paused'
          return
        }
        default:
          return
      }
    },

    /** 供 MV 载入等场景调用：暂停当前音频（保留位置） */
    pause() {
      if (this.state !== 'playing') return
      try { this._howl?.pause() } catch { /* 忽略 */ }
      this.state = 'paused'
      this._persistSoon()
    },

    /** 重新播放本轮队列（ended 态按钮） */
    replay() {
      if (!this.queue.length) return
      this._resumeAt = 0
      this._pendingResume = 0
      this._resetFailed()
      this._pinnedEntryId = null
      this._clearUndo()
      const start = this._findPlayableIndex(this.queue, 0, 1)
      if (start < 0) {
        this._finish('no-playable')
        this._notify('暂无可试听歌曲')
        return
      }
      this.currentIndex = start
      this._start()
    },

    /** 用户点「重试」：清掉该条失败标记后重新加载 */
    retry() {
      const entry = this.current
      if (!entry) return
      this._resumeAt = 0
      this._pendingResume = 0
      this._failedSet().delete(entry.entryId)
      this._clearUndo()
      this._start()
    },

    /** 错误态点「跳过」：从下一条未失败的可播项继续，没有则停止 */
    skip() {
      if (!this.queue.length) return
      this._resumeAt = 0
      this._pendingResume = 0
      const n = this.queue.length
      for (let step = 1; step < n; step++) {
        const i = (this.currentIndex + step) % n
        if (hasSource(this.queue[i]) && !this._failedSet().has(this.queue[i].entryId)) {
          this.currentIndex = i
          this._start({ auto: true })
          return
        }
      }
      this._finish('no-playable')
      this._notify('暂无可试听歌曲')
    },

    /** 跳到百分比位置（仅真实媒体时长可用且播放/暂停中） */
    seek(pct) {
      if (!this.mediaDuration) return
      if (this.state !== 'playing' && this.state !== 'paused') return
      const pos = Math.max(0, Math.min(this.mediaDuration, (pct / 100) * this.mediaDuration))
      this.position = pos
      try { this._howl?.seek(pos) } catch { /* 忽略 */ }
      this._persistSoon()
    },

    setVolume(v) {
      this.volume = Math.max(0, Math.min(1, v))
      this.muted = false
      try { localStorage.setItem(VOL_KEY, String(this.volume)) } catch { /* 忽略 */ }
      try { this._howl?.volume(this.effectiveVolume) } catch { /* 忽略 */ }
    },

    toggleMute() {
      this.muted = !this.muted
      try { this._howl?.volume(this.effectiveVolume) } catch { /* 忽略 */ }
    },

    /** 顺序 → 列表循环 → 单曲循环 → 随机 → 顺序 */
    cycleMode() {
      const i = MODES.indexOf(this.playbackMode)
      this.mode = MODES[(i + 1) % MODES.length]
      this.queueModeOverride = null
      try { localStorage.setItem(MODE_KEY, this.mode) } catch { /* 忽略 */ }
      this._persistSoon()
    },

    next() { this._advance(+1, { manual: true }) },

    prev() {
      // 播放超过 3 秒时「上一首」先回到本曲开头（音乐播放器惯例）
      if (this.current && this.position > 3 && (this.state === 'playing' || this.state === 'paused')) {
        this.position = 0
        try { this._howl?.seek(0) } catch { /* 忽略 */ }
        return
      }
      this._advance(-1, { manual: true })
    },

    _randomIndex() {
      if (this.queue.length <= 1) return this.currentIndex
      let i = this.currentIndex
      while (i === this.currentIndex) i = Math.floor(Math.random() * this.queue.length)
      return i
    },

    _advance(dir, { auto = false } = {}) {
      if (!this.queue.length) return
      this._resumeAt = 0
      this._pendingResume = 0
      this._clearUndo()
      const n = this.queue.length
      let target = -1
      // 手动指定的「下一首」在任何模式下都优先消费（单曲循环也先执行用户指定）
      if (dir > 0 && this._pinnedEntryId != null) {
        const pi = this.queue.findIndex((e) => e.entryId === this._pinnedEntryId)
        this._pinnedEntryId = null
        if (pi >= 0 && pi !== this.currentIndex) target = pi
      }
      if (target < 0) {
        if (this.playbackMode === 'shuffle') {
          if (dir > 0) target = this._randomIndex()
          else target = this.shuffleHistory?.length ? this.shuffleHistory.pop() : this._randomIndex()
        } else if (this.playbackMode === 'order') {
          const raw = this.currentIndex + dir
          if (raw >= n) { this._finish('finished'); return }
          target = raw < 0 ? this.currentIndex : raw
        } else {
          target = (this.currentIndex + dir + n) % n
        }
      }
      if (target === this.currentIndex) {
        // 开头按上一首 / 单项队列：从头重播本曲
        this._resetFailed()
        this._start({ auto })
        return
      }
      if (this.playbackMode === 'shuffle' && dir > 0 && target !== this.currentIndex) {
        const hist = Array.isArray(this.shuffleHistory) ? this.shuffleHistory : []
        this.shuffleHistory = [...hist.slice(-30), this.currentIndex]
      }
      this.currentIndex = target
      this._resetFailed()
      this._start({ auto })
    },

    removeAt(i) {
      if (i < 0 || i >= this.queue.length) return
      const wasCurrent = i === this.currentIndex
      const [removed] = this.queue.splice(i, 1)
      this._clearUndo()
      if (removed && this._pinnedEntryId === removed.entryId) this._pinnedEntryId = null
      if (!this.queue.length) { this.stop(); return }
      if (i < this.currentIndex) { this.currentIndex -= 1; this._persistSoon(); return }
      if (!wasCurrent) return
      // 移除当前项：优先续播后继项；移除的是末项 → 停止并保留其余条目
      if (i < this.queue.length) {
        this.currentIndex = i
        this._resetFailed()
        this._start({ auto: true })
      } else {
        this._teardown()
        this._auto = false
        this.currentIndex = this.queue.length - 1
        this.state = 'idle'
        this.position = 0
        this.mediaDuration = 0
        this._notify('已移除正在播放的末项，已停止播放')
      }
      this._persistSoon()
    },

    stop() {
      this._teardown()
      this._resumeAt = 0
      this._pendingResume = 0
      this.queue = []
      this.currentIndex = -1
      this.state = 'idle'
      this.endReason = ''
      this.errorMessage = ''
      this.position = 0
      this.mediaDuration = 0
      this.queueSource = ''
      this.queueModeOverride = null
      this.barCollapsed = false
      this._resetFailed()
      this._pinnedEntryId = null
      this.shuffleHistory = []
      this._clearUndo()
      clearTimeout(this._noticeTimer)
      this.notice = ''
      this.noticeUndo = false
      this._persistSnapshotNow()
    },

    /** 收起播放条：只是隐藏 UI，播放不中断 */
    collapseBar() { this.barCollapsed = true },
    expandBar() { this.barCollapsed = false },

    /* ================= 本机快照 / 最近播放 / 归属隔离（docs/22 阶段 C） ================= */

    _persistSoon(ms = 600) {
      clearTimeout(this._persistTimer)
      this._persistTimer = setTimeout(() => this._persistSnapshotNow(), ms)
    },

    /** 把当前队列、位置、来源写入本机（按 owner 隔离；游客与账号互不可见） */
    _persistSnapshotNow() {
      if (!this.queue.length || this.currentIndex < 0) {
        try { localStorage.removeItem(snapshotKey(this.owner)) } catch { /* 忽略 */ }
        return
      }
      try {
        const data = {
          v: 1,
          savedAt: Date.now(),
          queue: this.queue.map(({ entryId, ...rest }) => rest),
          currentIndex: this.currentIndex,
          position: Math.max(0, Number(this.position) || 0),
          queueSource: this.queueSource,
          queueModeOverride: this.queueModeOverride,
        }
        localStorage.setItem(snapshotKey(this.owner), JSON.stringify(data))
        this._lastPersist = Date.now()
      } catch { /* 存储满/不可用 */ }
    },

    _readRecent() {
      try {
        const raw = JSON.parse(localStorage.getItem(recentKey(this.owner)) || '[]')
        if (!Array.isArray(raw)) return []
        return raw.filter((r) => r && Number.isFinite(Number(r.id)) && r.title).slice(0, RECENT_MAX)
      } catch { return [] }
    },

    _recordRecent(entry) {
      if (!entry || !entry.id) return
      const item = {
        id: entry.id, title: entry.title || '',
        bandName: entry.bandName || '', coverUrl: entry.coverUrl || '', at: Date.now(),
      }
      this.recent = [item, ...this.recent.filter((r) => r.id !== entry.id)].slice(0, RECENT_MAX)
      try { localStorage.setItem(recentKey(this.owner), JSON.stringify(this.recent)) } catch { /* 忽略 */ }
    },

    /** 清除最近播放（不影响当前队列与收藏/歌单） */
    clearRecent() {
      this.recent = []
      try { localStorage.removeItem(recentKey(this.owner)) } catch { /* 忽略 */ }
      this._notify('已清除最近播放')
    },

    /**
     * 切换本机数据归属（guest ↔ user-<id>）：
     * 清空内存播放态后读取目标归属的最近播放与队列快照；
     * 退出登录时传 discardPrevious=true 删除该账号的本机快照与最近播放。
     */
    async setOwner(nextOwner, { discardPrevious = false } = {}) {
      const next = String(nextOwner || 'guest')
      if (next === this.owner) {
        // 首次挂载（仍为默认 guest）：补一次恢复
        if (!this._restoreStarted) {
          this._restoreStarted = true
          this.recent = this._readRecent()
          await this.restoreSnapshot()
        }
        return
      }
      const prev = this.owner
      if (discardPrevious) {
        try {
          localStorage.removeItem(snapshotKey(prev))
          localStorage.removeItem(recentKey(prev))
        } catch { /* 忽略 */ }
      } else if (this.queue.length) {
        this._persistSnapshotNow()   // 切换前把原归属的队列落盘
      }
      this._resetMemory()
      this.owner = next
      this._restoreStarted = true
      this.recent = this._readRecent()
      await this.restoreSnapshot()
    },

    _resetMemory() {
      this._teardown()
      this.queue = []
      this.currentIndex = -1
      this.state = 'idle'
      this.endReason = ''
      this.errorMessage = ''
      this.position = 0
      this.mediaDuration = 0
      this.queueSource = ''
      this.queueModeOverride = null
      this.barCollapsed = false
      this._resetFailed()
      this._pinnedEntryId = null
      this.shuffleHistory = []
      this._clearUndo()
      clearTimeout(this._noticeTimer)
      this.notice = ''
      this.noticeUndo = false
      this._resumeAt = 0
      this._pendingResume = 0
    },

    /**
     * 恢复本机队列快照：按 id 批量校验可见性（下架/失效项剔除），
     * 恢复后停在 paused（不自动播放），点「继续试听」后从上次位置续播。
     * 异步返回前若归属已变化，丢弃结果（阻止旧请求回填）。
     */
    async restoreSnapshot() {
      const owner = this.owner
      this._restoreSeq = (this._restoreSeq || 0) + 1
      const token = this._restoreSeq
      let snap = null
      try { snap = JSON.parse(localStorage.getItem(snapshotKey(owner)) || 'null') } catch { snap = null }
      if (!snap || !Array.isArray(snap.queue) || !snap.queue.length) return false
      if (this.queue.length) return false   // 已有活跃队列时不覆盖

      const ids = [...new Set(snap.queue.map((e) => e && Number(e.id)).filter((id) => Number.isFinite(id)))]
      if (!ids.length) return false
      let fresh = []
      try { fresh = await getSongsBatch(ids) } catch { return false }
      if (token !== this._restoreSeq || owner !== this.owner) return false
      if (!Array.isArray(fresh) || !fresh.length) {
        try { localStorage.removeItem(snapshotKey(owner)) } catch { /* 忽略 */ }
        return false
      }
      const byId = new Map(fresh.map((s) => [s.id, s]))
      const oldIdx = Math.min(Math.max(Number(snap.currentIndex) || 0, 0), snap.queue.length - 1)
      const entries = []
      let newIdx = -1
      snap.queue.forEach((old, i) => {
        if (!old) return
        const s = byId.get(Number(old.id))
        if (!s) return
        const extra = {}
        if (old.encore !== undefined) extra.encore = Boolean(old.encore)
        if (old.orderNo !== undefined) extra.orderNo = old.orderNo
        if (i === oldIdx) newIdx = entries.length
        entries.push(newEntry({ ...s, ...extra }))
      })
      if (!entries.length) {
        try { localStorage.removeItem(snapshotKey(owner)) } catch { /* 忽略 */ }
        return false
      }
      this.queue = entries
      const keptCurrent = newIdx >= 0
      this.currentIndex = keptCurrent ? newIdx : 0
      this.queueSource = snap.queueSource || ''
      this.queueModeOverride = MODES.includes(snap.queueModeOverride) ? snap.queueModeOverride : null
      this.state = 'paused'
      // 上次当前项已下架/失效时换到了别的曲 → 位置不能沿用旧曲的
      this.position = keptCurrent ? Math.max(0, Number(snap.position) || 0) : 0
      this._resumeAt = this.position
      this._pendingResume = 0
      this.mediaDuration = 0
      this.endReason = ''
      this.errorMessage = ''
      this._resetFailed()
      this._pinnedEntryId = null
      this.barCollapsed = false
      this._notify('已恢复上次队列，点击继续试听')
      return true
    },

    _teardown() {
      this._reqId = (this._reqId || 0) + 1
      try { this._howl?.unload() } catch { /* 忽略 */ }
      this._howl = null
      clearInterval(this._syncTimer)
      clearInterval(this._timer)
      this._syncTimer = null
      this._timer = null
    },
  },
})
