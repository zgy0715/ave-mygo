import request from './request'

/** 歌曲库接口（对应后端 SongController） */
export const listSongs = (params) => request.get('/songs', { params })
export const getSong = (id) => request.get(`/songs/${id}`)
/** 批量按 id 取可见歌曲（保持传入顺序；本机队列恢复用） */
export const getSongsBatch = (ids) => request.get('/songs/batch', { params: { ids: ids.join(',') } })
/** 相关推荐（同专辑 / 同场演出 / 同标签，每条带 reason） */
export const getRecommendations = (id) => request.get(`/songs/${id}/recommendations`)

/** 专辑接口 */
export const listAlbums = (bandId) => request.get('/albums', { params: { bandId } })
export const getAlbum = (id) => request.get(`/albums/${id}`)

/** 乐队接口（对应后端 BandController） */
export const listBands = () => request.get('/bands')
export const getBand = (id) => request.get(`/bands/${id}`)
