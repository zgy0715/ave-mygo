package com.avemygo.event;

import com.avemygo.common.ApiResponse;
import com.avemygo.event.dto.EventDtos.EventDetail;
import com.avemygo.event.dto.EventDtos.EventItem;
import com.avemygo.event.dto.EventDtos.SetlistItemView;
import com.avemygo.event.dto.EventDtos.SongLiveRef;
import lombok.RequiredArgsConstructor;
import java.util.List;
import org.springframework.data.domain.Page;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * 演出接口（公开，游客可浏览）。
 * GET /api/v1/events      列表：status/bandId 可选筛选
 * GET /api/v1/events/{id} 详情：场次 + 票档 + 实时余票
 */
@RestController
@RequestMapping("/api/v1/events")
@RequiredArgsConstructor
public class EventController {

    private final EventService eventService;

    @GetMapping
    public ApiResponse<Page<EventItem>> list(
            @RequestParam(required = false) String status,
            @RequestParam(required = false) Short bandId,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "12") int pageSize) {
        return ApiResponse.ok(eventService.list(status, bandId, page, pageSize));
    }

    @GetMapping("/{id}")
    public ApiResponse<EventDetail> detail(@PathVariable Long id) {
        return ApiResponse.ok(eventService.detail(id));
    }

    /** 歌曲反查演出场次（歌曲详情页「演出现场」，公开可看） */
    @GetMapping("/by-song/{songId}")
    public ApiResponse<List<SongLiveRef>> bySong(@PathVariable Long songId) {
        return ApiResponse.ok(eventService.songAppearances(songId));
    }

    /** 某场次的演出歌单（setlist_item + song 联取，公开可看） */
    @GetMapping("/sessions/{sessionId}/setlist")
    public ApiResponse<List<SetlistItemView>> setlist(@PathVariable Long sessionId) {
        return ApiResponse.ok(eventService.setlist(sessionId));
    }
}
