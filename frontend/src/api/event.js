import request from './request'

/** 演出接口（对应后端 EventController） */
export const listEvents = (params) => request.get('/events', { params })
export const getEvent = (id) => request.get(`/events/${id}`)
/** 某场次的演出歌单（setlist + song 联取） */
export const getSetlist = (sessionId) => request.get(`/events/sessions/${sessionId}/setlist`)
/** 歌曲反查演出场次（歌曲详情「演出现场」） */
export const getSongLive = (songId) => request.get(`/events/by-song/${songId}`)
