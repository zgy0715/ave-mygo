/**
 * 试听相关的小工具（曲库、详情、搜索、歌单共用同一套判断，避免入口行为不一致）。
 */

/** 是否有可用官方试听外链（空串/空白视为无音源） */
export const hasSource = (song) => !!(song && typeof song.audioUrl === 'string' && song.audioUrl.trim())

/** 秒 → m:ss；空值/未知返回 '--:--' */
export const formatDuration = (sec) => {
  if (sec === null || sec === undefined || sec === '' || !Number.isFinite(Number(sec)) || Number(sec) < 0) return '--:--'
  const s = Math.floor(Number(sec))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
