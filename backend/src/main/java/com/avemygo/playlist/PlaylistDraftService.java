package com.avemygo.playlist;

import com.avemygo.assistant.LlmClient;
import com.avemygo.common.BizException;
import com.avemygo.playlist.PlaylistDtos.DraftItem;
import com.avemygo.playlist.PlaylistDtos.PlaylistDraft;
import com.avemygo.song.SongService;
import com.avemygo.song.dto.SongDtos.SongItem;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.domain.Page;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * AI 候选歌单（docs/22 阶段 E）：只读预览，不写库。
 * - 先尝试 LLM（从真实曲库里按 id 选歌，要求返回 JSON）
 * - 模型不可用/解析失败/返回空 → 规则引擎按关键词匹配曲名/乐队/专辑/标签
 * - 仅供前端预览，用户确认后由现有 create/addSong 接口落库
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class PlaylistDraftService {

    private final SongService songService;
    private final LlmClient llmClient;
    private final ObjectMapper mapper = new ObjectMapper();

    @Transactional(readOnly = true)
    public PlaylistDraft draft(Long userId, String prompt) {
        String text = prompt == null ? "" : prompt.trim();
        if (text.isEmpty()) throw new BizException(40001, "说说想听什么（例如：MyGO 的燃曲）");
        List<SongItem> catalog = loadCatalog();
        if (catalog.isEmpty()) throw new BizException(40001, "曲库暂时没有可用歌曲");
        PlaylistDraft llm = tryLlm(text, catalog);
        if (llm != null && !llm.items().isEmpty()) return llm;
        return ruleDraft(text, catalog);
    }

    private List<SongItem> loadCatalog() {
        List<SongItem> all = new ArrayList<>();
        for (int page = 1; page <= 4; page++) {
            Page<SongItem> p = songService.list(null, null, null, "release_desc", page, 50);
            all.addAll(p.getContent());
            if (!p.hasNext()) break;
        }
        return all;
    }

    private PlaylistDraft tryLlm(String prompt, List<SongItem> catalog) {
        try {
            StringBuilder sb = new StringBuilder("曲库（仅可使用下列 id）：\n");
            for (SongItem s : catalog) {
                sb.append(s.id()).append(" | ").append(s.title())
                        .append(" | ").append(nullToEmpty(s.bandName()))
                        .append(" | ").append(nullToEmpty(s.albumName()))
                        .append(" | ").append(nullToEmpty(s.tags())).append('\n');
            }
            String answer = llmClient.chat(List.of(
                    Map.of("role", "system", "content",
                            "你是粉丝站的选歌助手。只输出 JSON："
                                    + "{\"name\":\"歌单名(<=24字)\",\"picks\":[{\"id\":数字,\"reason\":\"推荐理由(<=20字)\"}]}。"
                                    + "只能选曲库里出现的 id，不要编造；选 5-8 首。"),
                    Map.of("role", "user", "content", "用户需求：" + prompt + "\n" + sb)));
            return parseLlm(answer, catalog);
        } catch (Exception e) {
            log.info("AI 候选歌单走规则兜底: {}", e.getMessage());
            return null;
        }
    }

    private PlaylistDraft parseLlm(String answer, List<SongItem> catalog) {
        if (answer == null) return null;
        int l = answer.indexOf('{');
        int r = answer.lastIndexOf('}');
        if (l < 0 || r <= l) return null;
        try {
            JsonNode root = mapper.readTree(answer.substring(l, r + 1));
            Map<Long, SongItem> byId = new HashMap<>();
            catalog.forEach(s -> byId.put(s.id(), s));
            List<DraftItem> picks = new ArrayList<>();
            Set<Long> seen = new LinkedHashSet<>();
            for (JsonNode n : root.path("picks")) {
                long id = n.path("id").asLong(-1);
                SongItem s = byId.get(id);
                if (s == null || !seen.add(id)) continue;
                String reason = n.path("reason").asText("");
                if (reason.isBlank() || reason.length() > 40) reason = "模型按你的描述推荐";
                picks.add(toItem(s, reason));
                if (picks.size() >= 10) break;
            }
            if (picks.isEmpty()) return null;
            String name = root.path("name").asText("");
            return new PlaylistDraft(trimName(name.isBlank() ? "AI 候选歌单" : name, 50), "llm", picks);
        } catch (Exception e) {
            return null;
        }
    }

    private PlaylistDraft ruleDraft(String prompt, List<SongItem> catalog) {
        String lower = prompt.toLowerCase(Locale.ROOT);
        Set<String> tokens = new LinkedHashSet<>();
        for (String part : lower.split("[\\s,，。、;；/|]+")) {
            if (part.length() >= 2 && part.length() <= 20) tokens.add(part);
        }
        // 中文 2-gram：无空格中文也能命中曲名/标签片段
        for (int i = 0; i + 1 < lower.length(); i++) {
            char c1 = lower.charAt(i);
            char c2 = lower.charAt(i + 1);
            if (c1 > 0x2e80 && c2 > 0x2e80) tokens.add("" + c1 + c2);
        }
        if (tokens.isEmpty()) tokens.add(lower.trim());

        Map<Long, Integer> scores = new LinkedHashMap<>();
        Map<Long, String> reasons = new HashMap<>();
        for (SongItem s : catalog) {
            String hay = (nullToEmpty(s.title()) + " " + nullToEmpty(s.bandName()) + " "
                    + nullToEmpty(s.albumName()) + " " + nullToEmpty(s.tags())).toLowerCase(Locale.ROOT);
            int score = 0;
            String reason = null;
            for (String t : tokens) {
                if (t.isBlank() || !hay.contains(t)) continue;
                score += t.length() * 2;
                if (reason == null) {
                    if (nullToEmpty(s.tags()).toLowerCase(Locale.ROOT).contains(t)) reason = "标签匹配「" + t + "」";
                    else if (nullToEmpty(s.bandName()).toLowerCase(Locale.ROOT).contains(t)) reason = "乐队 " + s.bandName();
                    else if (nullToEmpty(s.albumName()).toLowerCase(Locale.ROOT).contains(t)) reason = "专辑《" + s.albumName() + "》";
                    else reason = "曲名含「" + t + "」";
                }
            }
            if (score > 0) {
                scores.put(s.id(), score);
                reasons.put(s.id(), reason);
            }
        }
        List<SongItem> ordered = catalog.stream()
                .filter(s -> scores.containsKey(s.id()))
                .sorted(Comparator.comparingInt((SongItem s) -> scores.get(s.id())).reversed()
                        .thenComparing(SongItem::id))
                .limit(8)
                .toList();
        if (ordered.isEmpty()) {
            // 关键词未命中：给带试听外链的新曲（曲库本身按发行日倒序），保证能直接试听
            ordered = catalog.stream().filter(s -> s.audioUrl() != null && !s.audioUrl().isBlank()).limit(5).toList();
            if (ordered.isEmpty()) ordered = catalog.stream().limit(5).toList();
            List<DraftItem> items = ordered.stream().map(s -> toItem(s, "曲库精选（未匹配具体关键词）")).toList();
            return new PlaylistDraft(trimName(prompt, 24) + " · 候选歌单", "rule", items);
        }
        List<DraftItem> items = ordered.stream()
                .map(s -> toItem(s, reasons.getOrDefault(s.id(), "按关键词匹配")))
                .toList();
        return new PlaylistDraft(trimName(prompt, 24) + " · 候选歌单", "rule", items);
    }

    private static DraftItem toItem(SongItem s, String reason) {
        return new DraftItem(s.id(), s.title(), s.bandName(), s.albumName(),
                s.coverUrl(), s.duration(), s.audioUrl(), reason);
    }

    private static String nullToEmpty(String s) {
        return s == null ? "" : s;
    }

    private static String trimName(String s, int max) {
        String t = s == null ? "" : s.trim();
        return t.length() <= max ? t : t.substring(0, max).trim();
    }
}
