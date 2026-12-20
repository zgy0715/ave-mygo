package com.avemygo.playlist;

import com.avemygo.song.dto.SongDtos.SongItem;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.LocalDateTime;
import java.util.List;

/** 歌单 DTO。 */
public class PlaylistDtos {

    /** 列表卡片：曲目数 + 封面（取第一首） */
    public record PlaylistSummary(
            Long id, String name, String description,
            Integer songCount, String coverUrl, LocalDateTime updatedAt
    ) {
    }

    /** 歌单详情：按 sort 顺序返回完整歌曲项（可直接喂给播放器 playQueue） */
    public record PlaylistDetail(
            Long id, String name, String description,
            List<SongItem> songs, LocalDateTime updatedAt
    ) {
    }

    public record CreateRequest(
            @NotBlank(message = "歌单名不能为空") @Size(max = 50, message = "歌单名最多 50 字") String name,
            @Size(max = 200, message = "简介最多 200 字") String description
    ) {
    }

    public record UpdateRequest(
            @Size(max = 50, message = "歌单名最多 50 字") String name,
            @Size(max = 200, message = "简介最多 200 字") String description
    ) {
    }

    public record AddSongRequest(
            @NotNull(message = "歌曲不能为空") Long songId
    ) {
    }

    /** 歌单排序：songIds 必须是当前歌单曲目的完整排列 */
    public record ReorderRequest(
            @NotEmpty(message = "曲目不能为空") List<Long> songIds
    ) {
    }

    /** 从演出场次曲表保存为歌单 */
    public record FromSetlistRequest(
            @NotNull(message = "场次不能为空") Long sessionId,
            @Size(max = 50, message = "歌单名最多 50 字") String name
    ) {
    }

    /** 保存结果：新建歌单 + 实际收录数 + 跳过的重复项/不可用项数量（用于前端提示） */
    public record FromSetlistResult(
            PlaylistDetail playlist,
            int addedCount,
            int skippedDuplicateCount,
            int unavailableCount
    ) {
    }

    /** AI 候选歌单：仅生成预览，不写库；用户确认后由现有创建歌单接口落库 */
    public record DraftRequest(
            @NotBlank(message = "说说想听什么") @Size(max = 80, message = "最多 80 字") String prompt
    ) {
    }

    public record DraftItem(
            Long songId, String title, String bandName, String albumName,
            String coverUrl, Integer duration, String audioUrl, String reason
    ) {
    }

    public record PlaylistDraft(
            String name, String source, List<DraftItem> items
    ) {
    }
}
