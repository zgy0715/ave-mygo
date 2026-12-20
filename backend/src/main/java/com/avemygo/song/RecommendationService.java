package com.avemygo.song;

import com.avemygo.common.BizException;
import com.avemygo.event.EventRepository;
import com.avemygo.event.LiveEvent;
import com.avemygo.event.LiveSession;
import com.avemygo.event.LiveSessionRepository;
import com.avemygo.event.SetlistItem;
import com.avemygo.event.SetlistItemRepository;
import com.avemygo.song.dto.SongDtos.RecommendationItem;
import com.avemygo.song.dto.SongDtos.RecommendationResult;
import com.avemygo.song.dto.SongDtos.SongItem;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 可解释相关推荐（docs/22 阶段 E）：
 * 1) 同专辑其他曲目（按曲序）
 * 2) 同一场 Live 曲表里的其他曲目（取最近 3 场）
 * 3) 同标签（最多取 3 个标签）
 * 每条结果都带 reason，模型不可用时也能找歌；最多 8 首，按上述优先级去重。
 */
@Service
@RequiredArgsConstructor
public class RecommendationService {

    private static final int MAX_ITEMS = 8;

    private final SongRepository songRepository;
    private final SongService songService;
    private final AlbumRepository albumRepository;
    private final SetlistItemRepository setlistItemRepository;
    private final LiveSessionRepository sessionRepository;
    private final EventRepository eventRepository;

    @Transactional(readOnly = true)
    public RecommendationResult recommend(Long songId) {
        Song target = songRepository.findByIdAndStatus(songId, (byte) 1)
                .orElseThrow(() -> new BizException(40401, "歌曲不存在"));

        Map<Long, String> picked = new LinkedHashMap<>();

        // 1) 同专辑
        if (target.getAlbumId() != null && picked.size() < MAX_ITEMS) {
            String albumName = albumRepository.findById(target.getAlbumId()).map(Album::getName).orElse(null);
            String reason = albumName == null ? "同专辑收录" : "同专辑《" + albumName + "》";
            for (Song s : songRepository.findByAlbumIdAndStatusOrderByTrackNoAscIdAsc(target.getAlbumId(), (byte) 1)) {
                if (!s.getId().equals(songId)) picked.putIfAbsent(s.getId(), reason);
            }
        }

        // 2) 同场 Live 曲表
        if (picked.size() < MAX_ITEMS) {
            List<SetlistItem> targetItems = setlistItemRepository.findBySongId(songId);
            if (!targetItems.isEmpty()) {
                List<Long> sessionIds = targetItems.stream().map(SetlistItem::getSessionId).distinct().toList();
                Map<Long, LiveSession> sessions = sessionRepository.findAllById(sessionIds).stream()
                        .collect(Collectors.toMap(LiveSession::getId, Function.identity()));
                Map<Long, LiveEvent> events = eventRepository.findAllById(
                                sessions.values().stream().map(LiveSession::getEventId).distinct().toList())
                        .stream().filter(e -> !"DRAFT".equals(e.getStatus()))
                        .collect(Collectors.toMap(LiveEvent::getId, Function.identity()));
                sessions.values().stream()
                        .filter(s -> events.containsKey(s.getEventId()))
                        .sorted(Comparator.comparing(LiveSession::getStartTime, Comparator.nullsLast(Comparator.reverseOrder())))
                        .limit(3)
                        .forEach(session -> {
                            if (picked.size() >= MAX_ITEMS) return;
                            String reason = "同场演出「" + events.get(session.getEventId()).getTitle() + "」";
                            for (SetlistItem item : setlistItemRepository.findBySessionIdOrderByOrderNoAsc(session.getId())) {
                                if (!item.getSongId().equals(songId)) picked.putIfAbsent(item.getSongId(), reason);
                            }
                        });
            }
        }

        // 3) 同标签（SongService.list 已做上架过滤 + 标签精确匹配）
        if (picked.size() < MAX_ITEMS && target.getTags() != null && !target.getTags().isBlank()) {
            for (String raw : target.getTags().split(",")) {
                if (picked.size() >= MAX_ITEMS) break;
                String tag = raw.trim();
                if (tag.isEmpty()) continue;
                try {
                    Page<SongItem> page = songService.list(null, null, tag, "release_desc", 1, 5);
                    for (SongItem item : page.getContent()) {
                        if (!item.id().equals(songId)) picked.putIfAbsent(item.id(), "同标签 #" + tag);
                        if (picked.size() >= MAX_ITEMS) break;
                    }
                } catch (RuntimeException ignored) {
                    // 单个脏标签不影响其它推荐来源
                }
            }
        }

        List<Long> ids = picked.keySet().stream().limit(MAX_ITEMS).toList();
        if (ids.isEmpty()) return new RecommendationResult(List.of());
        Map<Long, SongItem> byId = new HashMap<>();
        songService.itemsByIds(ids).forEach(i -> byId.put(i.id(), i));
        List<RecommendationItem> items = new ArrayList<>();
        for (Long id : ids) {
            SongItem song = byId.get(id);
            if (song != null) items.add(new RecommendationItem(song, picked.get(id)));
        }
        return new RecommendationResult(items);
    }
}
