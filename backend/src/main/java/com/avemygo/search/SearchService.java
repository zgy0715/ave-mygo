package com.avemygo.search;

import com.avemygo.common.BizException;
import com.avemygo.event.EventRepository;
import com.avemygo.event.LiveEvent;
import com.avemygo.event.LiveSessionRepository;
import com.avemygo.search.SearchResult.AlbumBrief;
import com.avemygo.search.SearchResult.BandBrief;
import com.avemygo.search.SearchResult.EventBrief;
import com.avemygo.song.Album;
import com.avemygo.song.AlbumRepository;
import com.avemygo.song.Band;
import com.avemygo.song.BandRepository;
import com.avemygo.song.SongService;
import com.avemygo.song.dto.SongDtos.SongItem;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 全局搜索（docs/22 阶段 E）：
 * - 歌曲：曲名 / 乐队名 / 专辑名（SongRepository.search） + 已核实别名
 * - 演出：标题 + 已核实别名（排除草稿）
 * - 专辑：专辑名 / 乐队名 + 已核实别名
 * - 乐队：名称 / slug + 已核实别名
 * 每组各取 limit 条；别名只认 entity_alias.verified = 1。
 */
@Service
@RequiredArgsConstructor
public class SearchService {

    private static final int MAX_LIMIT = 20;

    private final SongService songService;
    private final EventRepository eventRepository;
    private final LiveSessionRepository sessionRepository;
    private final AlbumRepository albumRepository;
    private final BandRepository bandRepository;
    private final EntityAliasRepository aliasRepository;

    @Transactional(readOnly = true)
    public SearchResult search(String keyword, int limit) {
        String kw = keyword == null ? "" : keyword.trim();
        if (kw.isEmpty()) {
            throw new BizException(40001, "搜索关键词不能为空");
        }
        int size = Math.min(Math.max(limit, 1), MAX_LIMIT);
        String normalized = kw.toLowerCase(Locale.ROOT);

        // 已核实别名 → 按实体类型分组的 id
        Map<String, List<Long>> aliasIds = new HashMap<>();
        for (EntityAlias a : aliasRepository.searchVerified(normalized, PageRequest.of(0, 40))) {
            aliasIds.computeIfAbsent(a.getEntityType(), k -> new ArrayList<>()).add(a.getEntityId());
        }

        // 1) 歌曲：常规匹配在前，别名命中补足
        Map<Long, SongItem> songMap = new LinkedHashMap<>();
        for (SongItem s : songService.list(null, kw, null, "release_desc", 1, size).getContent()) {
            songMap.putIfAbsent(s.id(), s);
        }
        List<Long> aliasSongIds = aliasIds.getOrDefault("SONG", List.of());
        if (!aliasSongIds.isEmpty() && songMap.size() < size) {
            for (SongItem s : songService.itemsByIds(aliasSongIds)) {
                if (songMap.size() >= size) break;
                songMap.putIfAbsent(s.id(), s);
            }
        }
        List<SongItem> songs = new ArrayList<>(songMap.values());
        if (songs.size() > size) songs = songs.subList(0, size);

        // 2) 演出：标题匹配 + 别名
        Map<Long, LiveEvent> eventMap = new LinkedHashMap<>();
        for (LiveEvent e : eventRepository.searchByTitle(kw, PageRequest.of(0, size))) {
            eventMap.putIfAbsent(e.getId(), e);
        }
        List<Long> aliasEventIds = aliasIds.getOrDefault("EVENT", List.of());
        if (!aliasEventIds.isEmpty() && eventMap.size() < size) {
            for (LiveEvent e : eventRepository.findByIdInAndStatusNot(aliasEventIds, "DRAFT")) {
                if (eventMap.size() >= size) break;
                eventMap.putIfAbsent(e.getId(), e);
            }
        }
        Map<Long, LocalDateTime> nextStarts = new HashMap<>();
        if (!eventMap.isEmpty()) {
            for (Object[] row : sessionRepository.nextStartByEvent(
                    eventMap.keySet(), LocalDateTime.now())) {
                nextStarts.put(((Number) row[0]).longValue(), (LocalDateTime) row[1]);
            }
        }
        List<EventBrief> eventBriefs = eventMap.values().stream()
                .limit(size)
                .map(e -> new EventBrief(e.getId(), e.getTitle(), e.getVenue(), e.getStatus(),
                        e.getPosterUrl(), nextStarts.get(e.getId())))
                .toList();

        // 3) 专辑：专辑名/乐队名匹配 + 别名，补齐乐队名
        Map<Short, String> bandNames = bandRepository.findAll().stream()
                .collect(Collectors.toMap(Band::getId, Band::getName));
        Map<Long, Album> albumMap = new LinkedHashMap<>();
        for (Album a : albumRepository.searchByKeyword(kw, PageRequest.of(0, size))) {
            albumMap.putIfAbsent(a.getId(), a);
        }
        Set<Long> albumSeen = new HashSet<>(albumMap.keySet());
        for (Long id : aliasIds.getOrDefault("ALBUM", List.of())) {
            if (albumMap.size() >= size) break;
            if (!albumSeen.add(id)) continue;
            albumRepository.findById(id).ifPresent(a -> albumMap.putIfAbsent(a.getId(), a));
        }
        List<AlbumBrief> albums = albumMap.values().stream().limit(size)
                .map(a -> new AlbumBrief(a.getId(), a.getName(), a.getType(), a.getCoverUrl(),
                        a.getReleaseDate(), a.getBandId(), bandNames.get(a.getBandId())))
                .toList();

        // 4) 乐队：名称/slug 匹配 + 别名
        Map<Short, Band> bandMap = new LinkedHashMap<>();
        for (Band b : bandRepository.searchByKeyword(kw, PageRequest.of(0, size))) {
            bandMap.putIfAbsent(b.getId(), b);
        }
        Set<Short> bandSeen = new HashSet<>(bandMap.keySet());
        for (Long id : aliasIds.getOrDefault("BAND", List.of())) {
            if (bandMap.size() >= size) break;
            Short sid = id.shortValue();
            if (!bandSeen.add(sid)) continue;
            bandRepository.findById(sid).ifPresent(b -> bandMap.putIfAbsent(b.getId(), b));
        }
        List<BandBrief> bands = bandMap.values().stream().limit(size)
                .map(b -> new BandBrief(b.getId(), b.getName(), b.getSlug(), b.getLogoUrl()))
                .toList();

        return new SearchResult(songs, eventBriefs, albums, bands);
    }
}
