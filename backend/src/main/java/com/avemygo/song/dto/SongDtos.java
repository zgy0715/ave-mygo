package com.avemygo.song.dto;

import java.time.LocalDate;
import java.util.List;

/** 歌曲相关响应 DTO：实体 → 前端视图的翻译层 */
public class SongDtos {

    /** 列表项 */
    public record SongItem(
            Long id, String title,
            Short bandId, String bandName,
            Long albumId, String albumName,
            Integer duration, String coverUrl,
            String audioUrl, String streamUrl, String mvUrl, String mvPlatform,
            String tags, LocalDate releaseDate
    ) {
    }

    /** 详情（比列表多专辑类型与 embed 可用性标记） */
    public record SongDetail(
            Long id, String title,
            Short bandId, String bandName,
            Long albumId, String albumName, String albumType,
            Integer trackNo, LocalDate releaseDate, Integer duration,
            String coverUrl, String audioUrl, String streamUrl,
            String mvUrl, String mvPlatform, Boolean mvEmbedReady,
            String tags
    ) {
    }

    /** 专辑详情：专辑信息 + 按曲序排列的可见曲目 */
    public record AlbumDetail(
            Long id, String name, String type, String coverUrl, LocalDate releaseDate,
            Short bandId, String bandName, List<SongItem> songs
    ) {
    }

    /** 相关推荐：每首歌都给出可解释的关联原因（同专辑 / 同场演出 / 同标签） */
    public record RecommendationItem(SongItem song, String reason) {
    }

    /** 相关推荐响应 */
    public record RecommendationResult(List<RecommendationItem> items) {
    }
}
