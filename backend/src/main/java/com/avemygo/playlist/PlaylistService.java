package com.avemygo.playlist;

import com.avemygo.common.BizException;
import com.avemygo.playlist.PlaylistDtos.PlaylistDetail;
import com.avemygo.playlist.PlaylistDtos.PlaylistSummary;
import com.avemygo.event.EventRepository;
import com.avemygo.event.LiveEvent;
import com.avemygo.event.LiveSession;
import com.avemygo.event.LiveSessionRepository;
import com.avemygo.event.SetlistItem;
import com.avemygo.event.SetlistItemRepository;
import com.avemygo.playlist.PlaylistDtos.FromSetlistResult;
import com.avemygo.song.Song;
import com.avemygo.song.SongRepository;
import com.avemygo.song.SongService;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.Map;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 歌单业务：所有操作先做归属校验（找不到 = 别人的歌单 = 40401，不泄露存在性）。
 * 添加曲目幂等（同一首歌重复加入不报错）；取消曲目幂等。
 */
@Service
@RequiredArgsConstructor
public class PlaylistService {

    private static final int MAX_PLAYLISTS_PER_USER = 50;

    private final PlaylistRepository playlistRepository;
    private final PlaylistItemRepository itemRepository;
    private final SongRepository songRepository;
    private final SongService songService;
    private final LiveSessionRepository sessionRepository;
    private final EventRepository eventRepository;
    private final SetlistItemRepository setlistItemRepository;

    @Transactional(readOnly = true)
    public List<PlaylistSummary> list(Long userId) {
        List<Playlist> playlists = playlistRepository.findByUserIdOrderByUpdatedAtDesc(userId);
        if (playlists.isEmpty()) return List.of();

        // 一次批量查询，同时统计可见曲目数和第一首可见曲目的封面。
        Map<Long, Integer> counts = new HashMap<>();
        Map<Long, String> covers = new HashMap<>();
        for (Object[] row : itemRepository.visibleSummaryRows(playlists.stream().map(Playlist::getId).toList())) {
            Long playlistId = (Long) row[0];
            counts.merge(playlistId, 1, Integer::sum);
            if (!covers.containsKey(playlistId)) covers.put(playlistId, (String) row[1]);
        }

        return playlists.stream()
                .map(p -> new PlaylistSummary(p.getId(), p.getName(), p.getDescription(),
                        counts.getOrDefault(p.getId(), 0), covers.get(p.getId()), p.getUpdatedAt()))
                .toList();
    }

    @Transactional
    public PlaylistSummary create(Long userId, String name, String description) {
        String trimmed = name == null ? "" : name.trim();
        if (trimmed.isEmpty()) throw new BizException(40001, "歌单名不能为空");
        if (playlistRepository.countByUserId(userId) >= MAX_PLAYLISTS_PER_USER) {
            throw new BizException(40001, "歌单数量已达上限（" + MAX_PLAYLISTS_PER_USER + " 个）");
        }
        if (playlistRepository.existsByUserIdAndName(userId, trimmed)) {
            throw new BizException(40001, "已有同名歌单");
        }
        Playlist p = new Playlist();
        p.setUserId(userId);
        p.setName(trimmed);
        p.setDescription(description == null || description.isBlank() ? null : description.trim());
        p = playlistRepository.save(p);
        return new PlaylistSummary(p.getId(), p.getName(), p.getDescription(), 0, null, p.getUpdatedAt());
    }

    @Transactional
    public PlaylistSummary rename(Long userId, Long playlistId, String name, String description) {
        Playlist p = owned(userId, playlistId);
        if (name != null && !name.isBlank()) {
            String trimmed = name.trim();
            if (!trimmed.equals(p.getName()) && playlistRepository.existsByUserIdAndName(userId, trimmed)) {
                throw new BizException(40001, "已有同名歌单");
            }
            p.setName(trimmed);
        }
        if (description != null) {
            p.setDescription(description.isBlank() ? null : description.trim());
        }
        p = playlistRepository.save(p);
        return new PlaylistSummary(p.getId(), p.getName(), p.getDescription(),
                (int) itemRepository.countByPlaylistId(playlistId), null, p.getUpdatedAt());
    }

    @Transactional
    public void delete(Long userId, Long playlistId) {
        Playlist p = owned(userId, playlistId);
        itemRepository.deleteByPlaylistId(playlistId);
        playlistRepository.delete(p);
    }

    @Transactional(readOnly = true)
    public PlaylistDetail detail(Long userId, Long playlistId) {
        Playlist p = owned(userId, playlistId);
        List<Long> songIds = itemRepository.findByPlaylistIdOrderBySortAscIdAsc(playlistId)
                .stream().map(PlaylistItem::getSongId).toList();
        return new PlaylistDetail(p.getId(), p.getName(), p.getDescription(),
                songService.itemsByIds(songIds), p.getUpdatedAt());
    }

    /** 加入歌单：幂等；歌曲必须存在且未下架 */
    @Transactional
    public PlaylistDetail addSong(Long userId, Long playlistId, Long songId) {
        owned(userId, playlistId);
        songRepository.findByIdAndStatus(songId, (byte) 1)
                .orElseThrow(() -> new BizException(40401, "歌曲不存在或已下架"));
        if (itemRepository.findByPlaylistIdAndSongId(playlistId, songId).isEmpty()) {
            Integer max = itemRepository.maxSort(playlistId);
            PlaylistItem item = new PlaylistItem();
            item.setPlaylistId(playlistId);
            item.setSongId(songId);
            item.setSort(max == null ? 0 : max + 1);
            itemRepository.save(item);
        }
        return detail(userId, playlistId);
    }

    /** 移出歌单：幂等（不存在也成功） */
    @Transactional
    public PlaylistDetail removeSong(Long userId, Long playlistId, Long songId) {
        owned(userId, playlistId);
        itemRepository.deleteByPlaylistIdAndSongId(playlistId, songId);
        return detail(userId, playlistId);
    }

    /** 调整歌单曲目顺序：请求必须是当前曲目的完整排列，否则 40001 */
    @Transactional
    public PlaylistDetail reorder(Long userId, Long playlistId, List<Long> songIds) {
        owned(userId, playlistId);
        List<PlaylistItem> items = itemRepository.findByPlaylistIdOrderBySortAscIdAsc(playlistId);
        if (songIds == null || songIds.size() != items.size()) {
            throw new BizException(40001, "曲目列表与歌单不一致");
        }
        Map<Long, PlaylistItem> bySong = items.stream()
                .collect(Collectors.toMap(PlaylistItem::getSongId, Function.identity()));
        Set<Long> wanted = new HashSet<>(songIds);
        if (bySong.size() != items.size() || wanted.size() != songIds.size() || !bySong.keySet().equals(wanted)) {
            throw new BizException(40001, "曲目列表与歌单不一致");
        }
        for (int i = 0; i < songIds.size(); i++) {
            bySong.get(songIds.get(i)).setSort(i);
        }
        itemRepository.saveAll(items);
        return detail(userId, playlistId);
    }

    /**
     * 把某场次曲表保存为个人歌单（docs/22 阶段 D）：
     * 按曲序去重收录可见歌曲；返回跳过重复项与不可用项的数量供前端提示。
     */
    @Transactional
    public FromSetlistResult createFromSetlist(Long userId, Long sessionId, String requestedName) {
        LiveSession session = sessionRepository.findById(sessionId)
                .orElseThrow(() -> new BizException(40401, "场次不存在"));
        LiveEvent event = eventRepository.findById(session.getEventId())
                .filter(e -> !"DRAFT".equals(e.getStatus()))
                .orElseThrow(() -> new BizException(40401, "演出不存在"));
        List<SetlistItem> items = setlistItemRepository.findBySessionIdOrderByOrderNoAsc(sessionId);
        if (items.isEmpty()) throw new BizException(40001, "本场暂无可保存的曲目");
        if (playlistRepository.countByUserId(userId) >= MAX_PLAYLISTS_PER_USER) {
            throw new BizException(40001, "歌单数量已达上限（" + MAX_PLAYLISTS_PER_USER + " 个）");
        }
        List<Long> distinctIds = items.stream().map(SetlistItem::getSongId).distinct().toList();
        Set<Long> visible = songRepository.findByIdInAndStatus(distinctIds, (byte) 1).stream()
                .map(Song::getId).collect(Collectors.toSet());

        Set<Long> seen = new HashSet<>();
        List<Long> ordered = new ArrayList<>();
        int duplicates = 0;
        int unavailable = 0;
        for (SetlistItem it : items) {
            if (!seen.add(it.getSongId())) { duplicates++; continue; }
            if (!visible.contains(it.getSongId())) { unavailable++; continue; }
            ordered.add(it.getSongId());
        }
        if (ordered.isEmpty()) throw new BizException(40001, "本场曲目均不可用，未创建歌单");

        String base = requestedName != null && !requestedName.isBlank()
                ? requestedName.trim()
                : event.getTitle() + " · " + session.getName() + " 曲序";
        String name = uniquePlaylistName(userId, base);
        String description = trimTo(("来自演出「" + event.getTitle() + "」场次「" + session.getName()
                + "」曲序；站内使用官方试听片段，非现场录音"), 200);

        Playlist p = new Playlist();
        p.setUserId(userId);
        p.setName(name);
        p.setDescription(description);
        p = playlistRepository.save(p);

        List<PlaylistItem> rows = new ArrayList<>();
        for (int i = 0; i < ordered.size(); i++) {
            PlaylistItem row = new PlaylistItem();
            row.setPlaylistId(p.getId());
            row.setSongId(ordered.get(i));
            row.setSort(i);
            rows.add(row);
        }
        itemRepository.saveAll(rows);
        PlaylistDetail detail = new PlaylistDetail(p.getId(), p.getName(), p.getDescription(),
                songService.itemsByIds(ordered), p.getUpdatedAt());
        return new FromSetlistResult(detail, ordered.size(), duplicates, unavailable);
    }

    private String uniquePlaylistName(Long userId, String base) {
        String trimmed = trimTo(base, 50);
        if (trimmed.isEmpty()) trimmed = "演出曲目歌单";
        String candidate = trimmed;
        int n = 2;
        while (playlistRepository.existsByUserIdAndName(userId, candidate)) {
            String suffix = " (" + n + ")";
            String prefix = trimmed.length() + suffix.length() > 50
                    ? trimmed.substring(0, 50 - suffix.length()).trim() : trimmed;
            candidate = prefix + suffix;
            if (++n > 50) throw new BizException(40001, "同名歌单过多，请手动指定歌单名");
        }
        return candidate;
    }

    private static String trimTo(String s, int max) {
        if (s == null) return "";
        String t = s.trim();
        return t.length() <= max ? t : t.substring(0, max).trim();
    }

    private Playlist owned(Long userId, Long playlistId) {
        return playlistRepository.findByIdAndUserId(playlistId, userId)
                .orElseThrow(() -> new BizException(40401, "歌单不存在"));
    }
}
