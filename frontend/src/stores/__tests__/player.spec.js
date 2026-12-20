import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

// Howler 打桩：记录每个实例、手动触发事件（load / play / pause / end / loaderror / playerror）
const h = vi.hoisted(() => ({ howlCtor: vi.fn(), instances: [] }))
vi.mock('howler', () => ({
  Howl: class {
    constructor(opts) {
      this.opts = opts
      this.handlers = {}
      this._seek = 0
      this._dur = 30
      this.unloaded = false
      this.paused = false
      h.howlCtor(opts)
      h.instances.push(this)
    }
    on(evt, fn) { (this.handlers[evt] ||= []).push(fn); return this }
    emit(evt, ...args) { (this.handlers[evt] || []).slice().forEach((fn) => fn(...args)) }
    play() { this.paused = false; return 1 }
    pause() { this.paused = true; this.emit('pause') }
    seek(t) { if (t === undefined) return this._seek; this._seek = t; return this }
    duration() { return this._dur }
    volume() {}
    unload() { this.unloaded = true }
  },
}))

const { getSongsBatch } = vi.hoisted(() => ({ getSongsBatch: vi.fn() }))
vi.mock('@/api/song', () => ({ getSongsBatch: (...a) => getSongsBatch(...a) }))

const { usePlayerStore } = await import('@/stores/player')

const song = (over = {}) => ({
  id: 1, title: '迷星叫', duration: 246, audioUrl: 'https://example.com/1.mp3', bandId: 1, ...over,
})
const latest = () => h.instances[h.instances.length - 1]
/** 模拟「加载完成并真正开始播放」 */
const beginPlay = (p, dur) => {
  const howl = latest()
  if (dur) howl._dur = dur
  howl.emit('load')
  howl.emit('play')
  return howl
}

describe('player store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    h.howlCtor.mockClear()
    h.instances.length = 0
    vi.useFakeTimers()
    getSongsBatch.mockReset()
    getSongsBatch.mockImplementation(async (ids) => ids.map((id) => song({ id, title: `恢复${id}` })))
  })
  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  /* ================= P01 / P02 状态与时长 ================= */

  it('play() 单曲入队，收到媒体 play 事件后才进入 playing，并读取真实片段时长', () => {
    const p = usePlayerStore()
    expect(p.play(song())).toBe('started')
    expect(p.queue).toHaveLength(1)
    expect(p.current.id).toBe(1)
    expect(p.state).toBe('loading')
    expect(p.isPlaying).toBe(false)

    const howl = beginPlay(p, 30)
    expect(h.howlCtor).toHaveBeenCalledTimes(1)
    expect(h.howlCtor.mock.calls[0][0]).toMatchObject({
      src: ['https://example.com/1.mp3'], html5: true, volume: 0.8,
    })
    expect(p.state).toBe('playing')
    expect(p.isPlaying).toBe(true)
    expect(p.mediaDuration).toBe(30)      // 试听片段 30 秒
    expect(p.current.duration).toBe(246)  // 完整曲长仍保留在资料上
    p.stop()
  })

  it('P01：无音源不启动模拟计时；点缺源歌曲不打断当前播放', () => {
    const p = usePlayerStore()
    expect(p.play(song({ id: 9, audioUrl: null, title: '缺源曲' }))).toBe('unplayable')
    expect(h.howlCtor).not.toHaveBeenCalled()
    expect(p.queue).toHaveLength(0)
    expect(p.state).toBe('idle')
    vi.advanceTimersByTime(2000)
    expect(p.position).toBe(0)

    // 正常播放一首后点缺源：原播放与队列不受影响
    p.playQueue([song({ id: 1 }), song({ id: 2, title: '歌2' })], 0)
    const howl = beginPlay(p)
    howl._seek = 12
    vi.advanceTimersByTime(250)
    expect(p.position).toBe(12)
    expect(p.play(song({ id: 9, audioUrl: null, title: '缺源曲' }))).toBe('unplayable')
    expect(p.current.id).toBe(1)
    expect(p.queue).toHaveLength(2)
    expect(p.state).toBe('playing')
    expect(h.howlCtor).toHaveBeenCalledTimes(1)
    p.stop()
  })

  it('P02：拖动按真实片段时长计算（30 秒片段拖到 50% 落在 15 秒）', () => {
    const p = usePlayerStore()
    p.play(song({ duration: 230 }))
    const howl = beginPlay(p)
    expect(p.mediaDuration).toBe(30)
    p.seek(50)
    expect(p.position).toBe(15)
    expect(howl._seek).toBe(15)
    expect(p.progressPct).toBe(50)

    // 暂停后保留位置、仍可拖动；恢复时重新进入加载态，等媒体 play 事件才回 playing
    p.toggle()
    expect(p.state).toBe('paused')
    expect(p.isPlaying).toBe(false)
    p.seek(100)
    expect(p.position).toBe(30)
    p.toggle()
    expect(p.state).toBe('loading')
    howl.emit('play')
    expect(p.state).toBe('playing')
    p.stop()
  })

  it('P02：媒体时长未知时禁止拖动，并显示未知（mediaDuration=0）', () => {
    const p = usePlayerStore()
    p.play(song())
    expect(p.mediaDuration).toBe(0)
    expect(p.hasMediaDuration).toBe(false)
    p.seek(50)
    expect(p.position).toBe(0)
    beginPlay(p)
    expect(p.hasMediaDuration).toBe(true)
    expect(p.canSeek).toBe(true)
    p.stop()
  })

  it('快速切歌：旧音源的迟到回调不改变新曲状态', () => {
    const p = usePlayerStore()
    p.playQueue([song({ id: 1 }), song({ id: 2 })], 0)
    const oldHowl = beginPlay(p)
    p.play(song({ id: 3, title: '新歌' }))
    const newHowl = latest()
    expect(newHowl).not.toBe(oldHowl)
    expect(p.current.id).toBe(3)
    expect(p.state).toBe('loading')
    // 旧实例迟到事件应被序号隔离
    oldHowl.emit('play')
    oldHowl.emit('end')
    oldHowl.emit('loaderror', null, 'boom')
    expect(p.current.id).toBe(3)
    expect(p.state).toBe('loading')
    newHowl.emit('play')
    expect(p.state).toBe('playing')
    p.stop()
  })

  it('自动播放被浏览器拦截：进入 waiting，保留当前项，不跳歌，点击可继续', () => {
    const p = usePlayerStore()
    p.playQueue([song({ id: 1 }), song({ id: 2 })], 0)
    const howl = latest()
    howl.emit('playerror', 0, 'Playback was unable to start. This is most commonly an issue on mobile devices and Chrome where playback was not within a user interaction.')
    expect(p.state).toBe('waiting')
    expect(p.current.id).toBe(1)
    expect(h.howlCtor).toHaveBeenCalledTimes(1)
    p.toggle()
    expect(p.state).toBe('loading')
    howl.emit('play')
    expect(p.state).toBe('playing')
    p.stop()
  })

  /* ================= P01 失败与跳过 ================= */

  it('用户主动点播加载失败：停在 error 态，可重试 / 跳过', () => {
    const p = usePlayerStore()
    p.playQueue([song({ id: 1 })], 0)
    latest().emit('loaderror', 0, 'decode failed')
    expect(p.state).toBe('error')
    expect(p.errorMessage).toBe('decode failed')
    expect(p.current.id).toBe(1)

    p.retry()
    expect(p.state).toBe('loading')
    expect(h.howlCtor).toHaveBeenCalledTimes(2)
    latest().emit('play')
    expect(p.state).toBe('playing')

    latest().emit('loaderror', 0, 'nope')
    expect(p.state).toBe('error')
    p.skip()
    expect(p.state).toBe('ended')
    expect(p.endReason).toBe('no-playable')
    p.stop()
  })

  it('T01：混合队列自动续播跨过缺源与加载失败，抵达下一首正常曲', () => {
    const p = usePlayerStore()
    const list = [
      song({ id: 1, title: '正常1' }),
      song({ id: 2, title: '缺源', audioUrl: null }),
      song({ id: 3, title: '加载失败' }),
      song({ id: 4, title: '正常2' }),
    ]
    expect(p.playQueue(list, 0, { label: '本页歌曲' })).toBe('replaced')
    const first = beginPlay(p)
    expect(p.current.id).toBe(1)
    expect(p.notice).toContain('正在试听本页歌曲')

    first.emit('end')                     // 正常播完 → 自动下一首
    // 缺源项不建 Howl：同步标记失败并跳过，直接推进到「加载失败」项
    expect(p.current.id).toBe(3)
    expect(p.state).toBe('loading')
    const second = latest()
    expect(h.howlCtor).toHaveBeenCalledTimes(2)
    second.emit('loaderror', 0, 'network')  // 自动跳过失败项
    expect(p.current.id).toBe(4)
    const third = latest()
    third.emit('play')
    expect(p.state).toBe('playing')
    expect(p.current.id).toBe(4)

    third.emit('end')                     // 顺序模式播到末尾 → 停止（不回队首）
    expect(p.state).toBe('ended')
    expect(p.endReason).toBe('finished')
    expect(p.queue).toHaveLength(4)
    expect(h.howlCtor).toHaveBeenCalledTimes(3)   // 正常1 / 加载失败 / 正常2；缺源未建实例
    p.stop()
  })

  it('T01：连续失败每项每轮最多尝试一次，全部失败后停止并提示', () => {
    const p = usePlayerStore()
    p.playQueue([
      song({ id: 1, title: '正常' }),
      song({ id: 2, title: '坏1' }),
      song({ id: 3, title: '坏2' }),
    ], 0)
    beginPlay(p).emit('end')
    expect(p.current.id).toBe(2)
    latest().emit('loaderror', 0, 'bad1')   // → 跳过到坏2
    expect(p.current.id).toBe(3)
    latest().emit('loaderror', 0, 'bad2')   // 顺序模式后面没有可播项 → 停止
    expect(p.state).toBe('ended')
    expect(p.endReason).toBe('no-playable')
    expect(p.queue).toHaveLength(3)
    expect(h.howlCtor).toHaveBeenCalledTimes(3)  // 正常 + 坏1 + 坏2，各一次
    p.stop()
  })

  it('playQueue 从缺源项开始时跳到下一首可播项；整页全缺源不替换现有队列', () => {
    const p = usePlayerStore()
    p.playQueue([song({ id: 1 }), song({ id: 2 })], 0)
    beginPlay(p)

    p.playQueue([
      song({ id: 10, audioUrl: null, title: '无源' }),
      song({ id: 11, title: '有源' }),
      song({ id: 12, audioUrl: null, title: '无源2' }),
    ], 0)
    expect(p.current.id).toBe(11)
    expect(p.queue).toHaveLength(3)
    expect(p.notice).toContain('跳过')

    // 全缺源：不替换原有队列、不打断当前
    const prevQueue = p.queue
    expect(p.playQueue([song({ id: 20, audioUrl: null }), song({ id: 21, audioUrl: null })], 0)).toBe('unplayable')
    expect(p.queue).toBe(prevQueue)
    expect(p.notice).toContain('暂无可试听歌曲')
    p.stop()
  })

  it('单曲循环遇到错误不无限重试，退出到其他可播项或停止', () => {
    const p = usePlayerStore()
    p.cycleMode()   // order → repeat
    p.cycleMode()   // repeat → one（单曲循环）
    expect(p.mode).toBe('one')
    p.playQueue([song({ id: 1 })], 0)
    const howl = beginPlay(p)
    howl.emit('end')                        // 正常情况下单曲循环重播
    expect(p.current.id).toBe(1)
    expect(h.howlCtor).toHaveBeenCalledTimes(2)
    latest().emit('loaderror', 0, 'gone')   // 重播失败 → 退出重试并停止
    expect(p.state).toBe('ended')
    expect(p.endReason).toBe('no-playable')
    expect(h.howlCtor).toHaveBeenCalledTimes(2)
    p.stop()
  })

  /* ================= P03 下一首播放 ================= */

  it('P03：队列内点「下一首播放」把目标移到当前项之后，手动与自然切换都先播它', () => {
    const p = usePlayerStore()
    const [A, B, C, D] = [1, 2, 3, 4].map((id) => song({ id, title: `歌${id}` }))
    p.playQueue([A, B, C, D], 0)
    const howl = beginPlay(p)

    expect(p.addToQueue(D, true)).toBe('moved')
    expect(p.queue.map((s) => s.id)).toEqual([1, 4, 2, 3])
    expect(p.current.id).toBe(1)
    expect(p.notice).toContain('下一首将播放《歌4》')
    expect(p.canUndo).toBe(true)
    expect(h.howlCtor).toHaveBeenCalledTimes(1)   // 不打断当前音频

    p.next()
    expect(p.current.id).toBe(4)
    expect(h.howlCtor).toHaveBeenCalledTimes(2)
    p.stop()

    // 自然播完同样先播指定项
    p.playQueue([A, B, C, D], 0)
    const h2 = beginPlay(p)
    p.addToQueue(D, true)
    h2.emit('end')
    expect(p.current.id).toBe(4)
    p.stop()
  })

  it('P03：目标位于当前项之前时移动后索引仍指向当前曲；可撤销恢复原顺序', () => {
    const p = usePlayerStore()
    const [A, B, C, D] = [1, 2, 3, 4].map((id) => song({ id, title: `歌${id}` }))
    p.playQueue([A, B, C, D], 3)            // 正播 D
    const howl = beginPlay(p)
    expect(p.addToQueue(A, true)).toBe('moved')
    expect(p.current.id).toBe(4)
    expect(p.currentIndex).toBe(2)
    expect(p.queue.map((s) => s.id)).toEqual([2, 3, 4, 1])
    expect(h.howlCtor).toHaveBeenCalledTimes(1)

    expect(p.undoQueueChange()).toBe(true)
    expect(p.queue.map((s) => s.id)).toEqual([1, 2, 3, 4])
    expect(p.current.id).toBe(4)
    expect(p.currentIndex).toBe(3)
    expect(p.state).toBe('playing')
    p.stop()
  })

  it('P03：单曲循环 / 随机模式下手动指定的下一首也优先执行', () => {
    const p = usePlayerStore()
    const [A, B, C, D] = [1, 2, 3, 4].map((id) => song({ id, title: `歌${id}` }))
    // 单曲循环
    p.mode = 'one'
    p.playQueue([A, B, C], 0)
    beginPlay(p)
    p.addToQueue(C, true)
    latest().emit('end')
    expect(p.current.id).toBe(3)
    p.stop()

    // 随机
    p.mode = 'shuffle'
    p.playQueue([A, B, C, D], 0)
    beginPlay(p)
    p.addToQueue(D, true)
    p.next()
    expect(p.current.id).toBe(4)
    p.stop()
  })

  /* ================= P04 单曲试听不替换队列 ================= */

  it('P04：单曲试听已在队列时定位，未入队时插到当前项之后并切换', () => {
    const p = usePlayerStore()
    const list = [1, 2, 3].map((id) => song({ id, title: `歌${id}` }))
    p.playQueue(list, 0)
    beginPlay(p)

    // 队列外的歌：插到当前项之后并切换，原队列保留
    expect(p.play(song({ id: 9, title: '外来歌' }))).toBe('inserted')
    expect(p.queue.map((s) => s.id)).toEqual([1, 9, 2, 3])
    expect(p.current.id).toBe(9)

    // 队列内已有的歌：定位，不重复入队
    expect(p.play(song({ id: 3, title: '歌3' }))).toBe('jumped')
    expect(p.queue.map((s) => s.id)).toEqual([1, 9, 2, 3])
    expect(p.current.id).toBe(3)

    // 再点当前曲：暂停/继续切换
    latest().emit('play')
    expect(p.play(song({ id: 3, title: '歌3' }))).toBe('toggled')
    expect(p.state).toBe('paused')
    expect(p.queue).toHaveLength(4)
    p.stop()
  })

  it('P04：从搜索/首页单曲试听不再把 20 首队列替换成 1 首', () => {
    const p = usePlayerStore()
    const big = Array.from({ length: 20 }, (_, i) => song({ id: i + 1, title: `曲${i + 1}` }))
    p.playQueue(big, 0)
    beginPlay(p)
    p.play(song({ id: 99, title: '影色舞' }))
    expect(p.queue).toHaveLength(21)
    expect(p.current.id).toBe(99)
    expect(p.queue[0].id).toBe(1)
    p.stop()
  })

  it('整组播放明确替换队列；与当前曲同曲时只更新队列与来源，不打断播放', () => {
    const p = usePlayerStore()
    p.playQueue([song({ id: 1 }), song({ id: 2 })], 0, { label: '歌单1' })
    const howl = beginPlay(p)
    howl._seek = 8
    vi.advanceTimersByTime(250)

    expect(p.playQueue([song({ id: 1 }), song({ id: 3 }), song({ id: 4 })], 0, { label: '歌单2' })).toBe('kept')
    expect(p.queue.map((s) => s.id)).toEqual([1, 3, 4])
    expect(p.queueSource).toBe('歌单2')
    expect(p.state).toBe('playing')
    expect(p.position).toBe(8)
    expect(h.howlCtor).toHaveBeenCalledTimes(1)   // 未重建 Howl，不触发暂停
    expect(p.notice).toContain('已更新队列：歌单2')
    p.stop()
  })

  it('替换正在收听的队列后可撤销：恢复旧队列并继续试听旧曲', () => {
    const p = usePlayerStore()
    p.playQueue([song({ id: 1 }), song({ id: 2 })], 0, { label: '旧队列' })
    beginPlay(p)
    expect(p.playQueue([song({ id: 3 }), song({ id: 4 })], 0, { label: '新队列' })).toBe('replaced')
    expect(p.current.id).toBe(3)
    expect(p.notice).toContain('正在试听新队列')
    expect(p.canUndo).toBe(true)
    const created = h.howlCtor.mock.calls.length
    expect(p.undoQueueChange()).toBe(true)
    expect(p.queue.map((s) => s.id)).toEqual([1, 2])
    expect(p.queueSource).toBe('旧队列')
    expect(p.current.id).toBe(1)
    expect(p.state).toBe('loading')
    expect(h.howlCtor.mock.calls.length).toBe(created + 1)
    p.stop()
  })

  /* ================= 队列边界与条目身份 ================= */

  it('播放本页/整张歌单替换后播放队列里的另一首', () => {
    const p = usePlayerStore()
    p.playQueue([song({ id: 1 }), song({ id: 5 })], 1)
    expect(p.current.id).toBe(5)
    expect(p.queue).toHaveLength(2)
    p.stop()
  })

  it('移除当前项优先续播后继项；移除当前末项后停止并保留其余条目', () => {
    const p = usePlayerStore()
    const list = [1, 2, 3].map((id) => song({ id, title: `歌${id}` }))
    p.playQueue(list, 1)                   // 播歌2
    beginPlay(p)
    p.removeAt(1)                          // 移除歌2 → 续播后继歌3
    expect(p.queue.map((s) => s.id)).toEqual([1, 3])
    expect(p.current.id).toBe(3)

    beginPlay(p)
    p.removeAt(1)                          // 移除当前末项歌3 → 停止并保留歌1
    expect(p.queue.map((s) => s.id)).toEqual([1])
    expect(p.state).toBe('idle')
    expect(p.current.id).toBe(1)
    expect(p.currentIndex).toBe(0)
    expect(p.position).toBe(0)

    p.removeAt(0)                          // 移除最后一个条目 → 空闲
    expect(p.queue).toHaveLength(0)
    expect(p.current).toBeNull()
    expect(p.stop()).toBeUndefined()
  })

  it('移除当前项之前的条目只调整索引，不打断播放', () => {
    const p = usePlayerStore()
    p.playQueue([1, 2, 3, 4].map((id) => song({ id })), 2)  // 播歌3
    beginPlay(p)
    p.removeAt(1)
    expect(p.current.id).toBe(3)
    expect(p.currentIndex).toBe(1)
    expect(p.state).toBe('playing')
    p.stop()
  })

  it('同一首歌在队列中多次出现时按条目定位（Live 曲表重复演奏）', () => {
    const p = usePlayerStore()
    const A = song({ id: 7, title: '同一首' })
    p.playQueue([A, song({ id: 8, title: '中间' }), A], 1)  // 当前是中间
    beginPlay(p)
    expect(p.queue.filter((s) => s.id === 7)).toHaveLength(2)
    expect(p.play(song({ id: 7 }))).toBe('jumped')
    // 选当前项之后最近的匹配项（index 2），而不是队首
    expect(p.currentIndex).toBe(2)
    expect(p.playAt(0))
    expect(p.currentIndex).toBe(0)
    expect(p.state).toBe('loading')
    p.stop()
  })

  it('顺序模式播到末尾停止；列表循环会回到队首', () => {
    const p = usePlayerStore()
    p.playQueue([song({ id: 1 }), song({ id: 2 })], 0)
    const h1 = beginPlay(p)
    h1.emit('end')
    expect(p.current.id).toBe(2)
    latest().emit('play')
    latest().emit('end')
    expect(p.state).toBe('ended')
    expect(p.endReason).toBe('finished')
    p.stop()

    p.mode = 'repeat'
    p.playQueue([song({ id: 1 }), song({ id: 2 })], 0)
    beginPlay(p).emit('end')
    expect(p.current.id).toBe(2)
    latest().emit('play')
    latest().emit('end')
    expect(p.current.id).toBe(1)
    expect(p.state).toBe('loading')
    p.stop()
  })

  it('场次曲序临时覆盖随机偏好；用户切换模式后按其新选择播放', () => {
    const p = usePlayerStore()
    p.mode = 'shuffle'
    p.playQueue(
      [song({ id: 1 }), song({ id: 2 }), song({ id: 3 })],
      0,
      { label: '本场曲序', mode: 'order' },
    )
    expect(p.mode).toBe('shuffle')
    expect(p.playbackMode).toBe('order')

    beginPlay(p).emit('end')
    expect(p.current.id).toBe(2)
    latest().emit('play')
    latest().emit('end')
    expect(p.current.id).toBe(3)

    p.cycleMode()
    expect(p.mode).toBe('repeat')
    expect(p.playbackMode).toBe('repeat')
    latest().emit('play')
    latest().emit('end')
    expect(p.current.id).toBe(1)
    p.playQueue([song({ id: 4 }), song({ id: 5 })], 0)
    expect(p.playbackMode).toBe('repeat')
    p.stop()
  })

  it('结束态可重新播放：从队列第一首可播项开始', () => {
    const p = usePlayerStore()
    p.playQueue([song({ id: 1, audioUrl: null }), song({ id: 2 }), song({ id: 3 })], 0)
    beginPlay(p)
    latest().emit('play')
    p.next()
    beginPlay(p)
    latest().emit('end')
    expect(p.state).toBe('ended')
    p.replay()
    expect(p.current.id).toBe(2)
    expect(p.state).toBe('loading')
    p.stop()
  })

  /* ================= 加入队列与其它 ================= */

  it('空队列「加入队列」只入队不自动播放，点播放开始', () => {
    const p = usePlayerStore()
    expect(p.addToQueue(song({ id: 1 }))).toBe('queued')
    expect(p.queue).toHaveLength(1)
    expect(p.state).toBe('idle')
    expect(h.howlCtor).not.toHaveBeenCalled()
    p.toggle()
    expect(p.state).toBe('loading')
    expect(h.howlCtor).toHaveBeenCalledTimes(1)
    expect(p.addToQueue(song({ id: 2 }))).toBe('added')
    expect(p.addToQueue(song({ id: 2 }))).toBe('exists')
    expect(p.addToQueue(song({ id: 1 }))).toBe('playing')
    p.stop()
  })

  it('toggle() 暂停后恢复（_paused 与状态同步）', () => {
    const p = usePlayerStore()
    p.play(song())
    const howl = beginPlay(p)
    p.toggle()
    expect(p.state).toBe('paused')
    p.toggle()
    howl.emit('play')
    expect(p.state).toBe('playing')
    p.stop()
  })

  it('设置音量与静音作用于当前 Howl 并写入 localStorage', () => {
    const p = usePlayerStore()
    p.play(song())
    const howl = latest()
    const vol = vi.spyOn(howl, 'volume')
    p.setVolume(0.35)
    expect(localStorage.getItem('player:volume')).toBe('0.35')
    expect(vol).toHaveBeenLastCalledWith(0.35)
    p.toggleMute()
    expect(vol).toHaveBeenLastCalledWith(0)
    expect(h.howlCtor.mock.calls[0][0].volume).toBe(0.8)
    p.stop()
  })

  it('播放模式持久化并迁移旧值：旧 repeat（单曲循环）映射为 one', () => {
    localStorage.setItem('player:mode', 'repeat')
    setActivePinia(createPinia())
    const p = usePlayerStore()
    expect(p.mode).toBe('one')
    expect(localStorage.getItem('player:mode:v2')).toBe('one')
    p.cycleMode()  // one → shuffle
    expect(p.mode).toBe('shuffle')
    expect(localStorage.getItem('player:mode:v2')).toBe('shuffle')
  })

  it('stop() 清空队列、归零并释放 Howl', () => {
    const p = usePlayerStore()
    p.play(song())
    const howl = beginPlay(p)
    p.stop()
    expect(p.queue).toHaveLength(0)
    expect(p.current).toBeNull()
    expect(p.state).toBe('idle')
    expect(p.position).toBe(0)
    expect(p.mediaDuration).toBe(0)
    expect(howl.unloaded).toBe(true)
  })

  it('最近播放只记实际开始出声的曲目；清除历史不影响当前队列', () => {
    const p = usePlayerStore()
    p.playQueue([song({ id: 1, title: '一曲' }), song({ id: 2, title: '二曲', audioUrl: null })], 0)
    expect(p.recent).toHaveLength(0)          // 尚未收到媒体 play 事件
    beginPlay(p)
    expect(p.recent.map((r) => r.id)).toEqual([1])
    p.next()                                  // 落到缺源项，不记录
    expect(p.recent.map((r) => r.id)).toEqual([1])
    p.play(song({ id: 1, title: '一曲' }))
    expect(p.recent.map((r) => r.id)).toEqual([1])
    expect(JSON.parse(localStorage.getItem('player:recent:v1:guest')).length).toBe(1)
    p.clearRecent()
    expect(p.recent).toHaveLength(0)
    expect(localStorage.getItem('player:recent:v1:guest')).toBeNull()
    expect(p.current.id).toBe(1)                 // 清历史不影响当前曲与队列
    expect(p.queue).toHaveLength(2)
    p.stop()
  })

  it('本机快照恢复：校验可见性（下架项剔除）、停在暂停态、继续时回到上次位置', async () => {
    const p = usePlayerStore()
    p.playQueue([song({ id: 1 }), song({ id: 2 }), song({ id: 3 })], 0)
    beginPlay(p)
    p.position = 4
    p._persistSnapshotNow()
    expect(JSON.parse(localStorage.getItem('player:snapshot:v1:guest')).queue).toHaveLength(3)

    // 模拟刷新：新 pinia 实例重新读快照；服务端只返回 1 和 3（2 已下架）
    setActivePinia(createPinia())
    getSongsBatch.mockResolvedValueOnce([song({ id: 1, title: '恢复1', audioUrl: 'https://example.com/1.mp3' }), song({ id: 3, title: '恢复3', audioUrl: 'https://example.com/3.mp3' })])
    h.instances.length = 0
    h.howlCtor.mockClear()
    const p2 = usePlayerStore()
    const ok = await p2.restoreSnapshot()
    expect(ok).toBe(true)
    expect(p2.queue.map((e) => e.id)).toEqual([1, 3])
    expect(p2.current.id).toBe(1)
    expect(p2.state).toBe('paused')
    expect(p2.position).toBe(4)
    expect(p2._resumeAt).toBe(4)
    expect(h.howlCtor).not.toHaveBeenCalled()  // 不自动播放

    p2.toggle()                                // 用户点继续试听
    const howl = latest()
    howl._dur = 30
    howl.emit('load')
    howl.emit('play')
    expect(p2.state).toBe('playing')
    expect(howl._seek).toBe(4)                 // 续播定位到上次位置
    p2.stop()
  })

  it('本机数据按账号隔离：游客/账号各自恢复；退出登录清除该账号本机快照与最近播放', async () => {
    const p = usePlayerStore()
    p.playQueue([song({ id: 1 })], 0)
    beginPlay(p)
    p._persistSnapshotNow()
    await p.setOwner('user-9')
    expect(p.queue).toHaveLength(0)            // 新账号没有快照
    expect(getSongsBatch).not.toHaveBeenCalled()

    p.playQueue([song({ id: 2 })], 0)
    beginPlay(p)
    p._persistSnapshotNow()
    expect(localStorage.getItem('player:snapshot:v1:user-9')).not.toBeNull()
    expect(localStorage.getItem('player:snapshot:v1:guest')).not.toBeNull()

    // 退出登录：清除 user-9 的本机播放数据并回到游客快照
    getSongsBatch.mockImplementation(async (ids) => ids.map((id) => song({ id })))
    await p.setOwner('guest', { discardPrevious: true })
    expect(localStorage.getItem('player:snapshot:v1:user-9')).toBeNull()
    expect(localStorage.getItem('player:recent:v1:user-9')).toBeNull()
    expect(p.owner).toBe('guest')
    expect(p.queue.map((e) => e.id)).toEqual([1])  // 游客快照仍在
    p.stop()
  })
})
