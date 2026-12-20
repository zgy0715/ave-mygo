import request from './request'

/** 歌单接口（需登录） */
export const listPlaylists = () => request.get('/playlists')
export const createPlaylist = (body) => request.post('/playlists', body)      // {name, description?}
export const updatePlaylist = (id, body) => request.patch(`/playlists/${id}`, body)
export const deletePlaylist = (id) => request.delete(`/playlists/${id}`)
export const getPlaylist = (id) => request.get(`/playlists/${id}`)
export const addSongToPlaylist = (id, songId) => request.post(`/playlists/${id}/songs`, { songId })
export const removeSongFromPlaylist = (id, songId) => request.delete(`/playlists/${id}/songs/${songId}`)

/** 调整歌单曲目顺序（songIds 必须是完整排列） */
export const reorderPlaylist = (id, songIds) => request.patch(`/playlists/${id}/order`, { songIds })
/** 把演出场次曲表保存为我的歌单（返回 playlist + added/skippedDuplicate/unavailable 计数） */
export const createPlaylistFromSetlist = (sessionId, name) =>
  request.post('/playlists/from-setlist', { sessionId, ...(name ? { name } : {}) })
/** AI 候选歌单预览（只读，不写库；用户确认后再用 createPlaylist / addSongToPlaylist 落库） */
export const draftPlaylist = (prompt) => request.post('/playlists/draft', { prompt })
