package com.avemygo.event;

import com.avemygo.common.BizException;
import com.avemygo.event.dto.EventDtos.EventDetail;
import com.avemygo.event.dto.EventDtos.EventItem;
import com.avemygo.event.dto.EventDtos.SessionView;
import com.avemygo.event.dto.EventDtos.SetlistItemView;
import com.avemygo.event.dto.EventDtos.SongLiveRef;
import com.avemygo.event.dto.EventDtos.TicketTypeView;
import com.avemygo.song.Band;
import com.avemygo.song.BandRepository;
import com.avemygo.song.Song;
import com.avemygo.song.SongRepository;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 演出业务层。
 * 列表页用两次 IN 批量查询取场次和票档，防 N+1；
 * minPrice / availableStock / 售罄 全部实时派生，绝不落库。
 */
@Service
@RequiredArgsConstructor
public class EventService {

    private final EventRepository eventRepository;
    private final LiveSessionRepository sessionRepository;
    private final TicketTypeRepository ticketTypeRepository;
    private final BandRepository bandRepository;
    private final SongRepository songRepository;
    private final SetlistItemRepository setlistItemRepository;

    /** 前台演出列表（DRAFT 永远不可见） */
    public Page<EventItem> list(String status, Short bandId, int page, int pageSize) {
        Page<LiveEvent> events = eventRepository.search(status, bandId,
                PageRequest.of(Math.max(page - 1, 0), Math.min(Math.max(pageSize, 1), 50),
                        Sort.by(Sort.Direction.DESC, "id")));

        // 两次 IN 批量查询：本页所有场次 + 所有票档
        List<Long> eventIds = events.map(LiveEvent::getId).getContent();
        Map<Long, List<LiveSession>> sessionsByEvent = group(
                sessionRepository.findByEventIdIn(eventIds), LiveSession::getEventId);
        Map<Long, List<TicketType>> typesBySession = group(
                ticketTypeRepository.findBySessionIdIn(
                        sessionsByEvent.values().stream().flatMap(List::stream).map(LiveSession::getId).toList()),
                TicketType::getSessionId);

        Map<Short, String> bandNames = bandRepository.findAll().stream()
                .collect(Collectors.toMap(Band::getId, Band::getName));

        return events.map(e -> {
            List<TicketType> types = sessionsByEvent.getOrDefault(e.getId(), List.of()).stream()
                    .flatMap(s -> typesBySession.getOrDefault(s.getId(), List.of()).stream())
                    .filter(t -> t.getStatus() == 1)
                    .toList();
            BigDecimal minPrice = types.stream().map(TicketType::getPrice)
                    .min(BigDecimal::compareTo).orElse(null);
            LocalDateTime nextTime = sessionsByEvent.getOrDefault(e.getId(), List.of()).stream()
                    .map(LiveSession::getStartTime)
                    .filter(t -> t.isAfter(LocalDateTime.now()))
                    .min(LocalDateTime::compareTo).orElse(null);
            return new EventItem(e.getId(), e.getTitle(), bandNames.get(e.getBandId()),
                    e.getPosterUrl(), e.getVenue(), e.getStatus(), minPrice, nextTime);
        });
    }

    /** 演出详情：场次 + 票档 + 实时余票 */
    @Transactional(readOnly = true)
    public EventDetail detail(Long id) {
        LiveEvent e = visibleEvent(id);

        String bandName = bandRepository.findById(e.getBandId()).map(Band::getName).orElse(null);
        List<LiveSession> sessionList = sessionRepository.findByEventIdOrderByStartTimeAsc(id);
        // 一次取回全部票档再按场次分组（原实现每场次一次查询，场次多时 N+1）
        var typesBySession = sessionList.isEmpty() ? java.util.Map.<Long, java.util.List<TicketType>>of()
                : ticketTypeRepository.findBySessionIdIn(
                        sessionList.stream().map(LiveSession::getId).toList())
                .stream().filter(t -> t.getStatus() == 1)
                .collect(java.util.stream.Collectors.groupingBy(TicketType::getSessionId));
        List<SessionView> sessions = sessionList.stream()
                .map(s -> new SessionView(
                        s.getId(), s.getEventId(), s.getName(), s.getStartTime(), s.getEndTime(),
                        s.getStatus(), s.getSaleStartTime(),
                        typesBySession.getOrDefault(s.getId(), java.util.List.of())
                                .stream().map(this::toView).toList()))
                .toList();

        return new EventDetail(e.getId(), e.getTitle(), bandName, e.getDescription(),
                e.getPosterUrl(), e.getVenue(), e.getStatus(), sessions);
    }

    private TicketTypeView toView(TicketType t) {
        return new TicketTypeView(t.getId(), t.getName(), t.getPrice(),
                t.availableStock(), t.getTotalStock(), t.getMaxPerUser(), t.getStatus());
    }

    private static <T, K> Map<K, List<T>> group(List<T> list, Function<T, K> key) {
        return list.stream().collect(Collectors.groupingBy(key));
    }

    private LiveEvent visibleEvent(Long id) {
        return eventRepository.findById(id).filter(event -> !"DRAFT".equals(event.getStatus()))
                .orElseThrow(() -> new BizException(40401, "演出不存在"));
    }

    /** 某场次的演出歌单：setlist 关联 song 取标题/时长，安可曲排最后由 order_no 天然保证 */
    @Transactional(readOnly = true)
    public List<SetlistItemView> setlist(Long sessionId) {
        LiveSession session = sessionRepository.findById(sessionId)
                .orElseThrow(() -> new BizException(40401, "场次不存在"));
        visibleEvent(session.getEventId());
        List<SetlistItem> items = setlistItemRepository.findBySessionIdOrderByOrderNoAsc(sessionId);
        if (items.isEmpty()) {
            return List.of();
        }
        Map<Short, String> bandNames = bandRepository.findAll().stream()
                .collect(Collectors.toMap(Band::getId, Band::getName));
        Map<Long, Song> songsById = songRepository.findByIdInAndStatus(
                        items.stream().map(SetlistItem::getSongId).toList(), (byte) 1)
                .stream().collect(Collectors.toMap(Song::getId, Function.identity()));
        return items.stream()
                .filter(item -> songsById.containsKey(item.getSongId()))
                .map(i -> {
                    Song song = songsById.get(i.getSongId());
                    return new SetlistItemView(
                            i.getOrderNo(), i.getIsEncore() == (byte) 1,
                            i.getSongId(),
                            song.getTitle(), song.getDuration(),
                            bandNames.get(song.getBandId()), song.getCoverUrl(), song.getAudioUrl(),
                            song.getStreamUrl(), song.getMvUrl(), song.getMvPlatform());
                })
                .toList();
    }

    /**
     * 歌曲反查演出场次（docs/22 阶段 D）：按开演时间倒序，只返回非草稿演出的场次；
     * 歌曲不存在/已下架 40401。
     */
    @Transactional(readOnly = true)
    public List<SongLiveRef> songAppearances(Long songId) {
        songRepository.findByIdAndStatus(songId, (byte) 1)
                .orElseThrow(() -> new BizException(40401, "歌曲不存在"));
        List<SetlistItem> items = setlistItemRepository.findBySongId(songId);
        if (items.isEmpty()) return List.of();
        Map<Long, LiveSession> sessions = sessionRepository.findAllById(
                        items.stream().map(SetlistItem::getSessionId).distinct().toList())
                .stream().collect(Collectors.toMap(LiveSession::getId, Function.identity()));
        Map<Long, LiveEvent> events = eventRepository.findAllById(
                        sessions.values().stream().map(LiveSession::getEventId).distinct().toList())
                .stream().filter(e -> !"DRAFT".equals(e.getStatus()))
                .collect(Collectors.toMap(LiveEvent::getId, Function.identity()));
        return items.stream()
                .filter(i -> {
                    LiveSession s = sessions.get(i.getSessionId());
                    return s != null && events.containsKey(s.getEventId());
                })
                .map(i -> {
                    LiveSession s = sessions.get(i.getSessionId());
                    LiveEvent e = events.get(s.getEventId());
                    return new SongLiveRef(e.getId(), e.getTitle(), e.getVenue(), e.getPosterUrl(), e.getStatus(),
                            s.getId(), s.getName(), s.getStartTime(), i.getIsEncore() == (byte) 1, i.getOrderNo());
                })
                .sorted(java.util.Comparator
                        .comparing(SongLiveRef::startTime, java.util.Comparator.nullsLast(java.util.Comparator.reverseOrder()))
                        .thenComparing(SongLiveRef::orderNo))
                .toList();
    }
}
