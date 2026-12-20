package com.avemygo.song;

import com.avemygo.common.ApiResponse;
import com.avemygo.common.BizException;
import com.avemygo.song.dto.SongDtos.RecommendationResult;
import com.avemygo.song.dto.SongDtos.SongDetail;
import com.avemygo.song.dto.SongDtos.SongItem;
import java.util.ArrayList;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * 歌曲库接口（公开，游客可浏览）。
 * GET /api/v1/songs       列表：bandId/keyword/tag/sort/page/pageSize 全部可选
 * GET /api/v1/songs/{id}  详情
 */
@RestController
@RequestMapping("/api/v1/songs")
@RequiredArgsConstructor
public class SongController {

    private final SongService songService;
    private final RecommendationService recommendationService;

    @GetMapping
    public ApiResponse<Page<SongItem>> list(
            @RequestParam(required = false) Short bandId,
            @RequestParam(required = false) String keyword,
            @RequestParam(required = false) String tag,
            @RequestParam(defaultValue = "release_desc") String sort,
            @RequestParam(defaultValue = "1") int page,
            @RequestParam(defaultValue = "12") int pageSize) {
        return ApiResponse.ok(songService.list(bandId, keyword, tag, sort, page, pageSize));
    }

    /** 批量按 id 取可见歌曲（本机队列/最近播放恢复用，保持传入顺序、静默跳过失效项） */
    @GetMapping("/batch")
    public ApiResponse<List<SongItem>> batch(@RequestParam String ids) {
        if (ids == null || ids.isBlank()) throw new BizException(40001, "ids 不能为空");
        List<Long> parsed = new ArrayList<>();
        for (String part : ids.split(",")) {
            String t = part.trim();
            if (t.isEmpty()) continue;
            try {
                parsed.add(Long.parseLong(t));
            } catch (NumberFormatException e) {
                throw new BizException(40001, "ids 参数不合法");
            }
        }
        if (parsed.isEmpty()) throw new BizException(40001, "ids 不能为空");
        if (parsed.size() > 100) parsed = parsed.subList(0, 100);
        return ApiResponse.ok(songService.itemsByIds(parsed));
    }

    @GetMapping("/{id}")
    public ApiResponse<SongDetail> detail(@PathVariable Long id) {
        return ApiResponse.ok(songService.detail(id));
    }

    /** 相关推荐（同专辑 / 同场演出 / 同标签，每条带可解释 reason） */
    @GetMapping("/{id}/recommendations")
    public ApiResponse<RecommendationResult> recommendations(@PathVariable Long id) {
        return ApiResponse.ok(recommendationService.recommend(id));
    }
}
