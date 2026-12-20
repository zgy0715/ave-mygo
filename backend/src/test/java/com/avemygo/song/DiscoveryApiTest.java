package com.avemygo.song;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

/** docs/22 阶段 C/D/E 公开接口：批量取歌、专辑详情、相关推荐、歌曲反查演出、搜索扩展与已核实别名 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class DiscoveryApiTest {

    @Autowired private MockMvc mvc;
    @Autowired private JdbcTemplate jdbc;

    @AfterEach
    void cleanup() {
        jdbc.update("DELETE FROM entity_alias WHERE alias = 'E2E_ALIAS_XYZ'");
        jdbc.update("DELETE FROM setlist_item WHERE session_id IN (SELECT id FROM live_session WHERE name LIKE '[DX]%')");
        jdbc.update("DELETE FROM live_session WHERE name LIKE '[DX]%'");
        jdbc.update("DELETE FROM live_event WHERE title LIKE '[DX]%'");
    }

    private long seedEventWithSong(long songId) {
        jdbc.update("INSERT INTO live_event(title,band_id,venue,status,is_deleted,created_at,updated_at) "
                + "VALUES('[DX] 反查演出',1,'测试场馆','PUBLISHED',0,NOW(),NOW())");
        long eventId = jdbc.queryForObject("SELECT MAX(id) FROM live_event", Long.class);
        jdbc.update("INSERT INTO live_session(event_id,name,start_time,end_time,sale_start_time,status,is_deleted,created_at,updated_at) "
                + "VALUES(?,'[DX] 夜场',DATE_ADD(NOW(),INTERVAL 3 DAY),DATE_ADD(NOW(),INTERVAL 3 DAY),DATE_SUB(NOW(),INTERVAL 1 DAY),'ONSALE',0,NOW(),NOW())", eventId);
        long sessionId = jdbc.queryForObject("SELECT MAX(id) FROM live_session", Long.class);
        jdbc.update("INSERT INTO setlist_item(session_id,song_id,order_no,is_encore) VALUES(?,?,1,1)", sessionId, songId);
        return sessionId;
    }

    @Test
    @DisplayName("批量取歌：保持传入顺序，静默跳过失效 id，非法参数 40001")
    void batchSongs() throws Exception {
        mvc.perform(get("/api/v1/songs/batch").param("ids", "2,1,999999"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.code").value(0))
                .andExpect(jsonPath("$.data.length()").value(2))
                .andExpect(jsonPath("$.data[0].id").value(2))
                .andExpect(jsonPath("$.data[1].id").value(1));

        mvc.perform(get("/api/v1/songs/batch").param("ids", "1,abc"))
                .andExpect(jsonPath("$.code").value(40001));
        mvc.perform(get("/api/v1/songs/batch").param("ids", ""))
                .andExpect(jsonPath("$.code").value(40001));
    }

    @Test
    @DisplayName("专辑详情：返回专辑信息与按曲序排列的曲目")
    void albumDetail() throws Exception {
        Long albumId = jdbc.queryForObject(
                "SELECT album_id FROM song WHERE status = 1 AND album_id IS NOT NULL AND is_deleted = 0 LIMIT 1", Long.class);
        mvc.perform(get("/api/v1/albums/" + albumId))
                .andExpect(jsonPath("$.code").value(0))
                .andExpect(jsonPath("$.data.id").value(albumId))
                .andExpect(jsonPath("$.data.name").isNotEmpty())
                .andExpect(jsonPath("$.data.songs").isArray())
                .andExpect(jsonPath("$.data.songs.length()").value(org.hamcrest.Matchers.greaterThan(0)));

        mvc.perform(get("/api/v1/albums/999999"))
                .andExpect(jsonPath("$.code").value(40401));
    }

    @Test
    @DisplayName("相关推荐：每条带可解释 reason；无效歌曲 40401")
    void recommendations() throws Exception {
        var picked = jdbc.queryForList(
                "SELECT s.id FROM song s WHERE s.status = 1 AND s.is_deleted = 0 AND s.album_id IS NOT NULL "
                        + "AND (SELECT COUNT(*) FROM song x WHERE x.album_id = s.album_id AND x.status = 1 AND x.is_deleted = 0) >= 2 "
                        + "ORDER BY s.id LIMIT 1");
        org.junit.jupiter.api.Assumptions.assumeFalse(picked.isEmpty(), "测试库没有含多首可见曲目的专辑");
        Long songId = ((Number) picked.get(0).get("id")).longValue();
        String body = mvc.perform(get("/api/v1/songs/" + songId + "/recommendations"))
                .andExpect(jsonPath("$.code").value(0))
                .andExpect(jsonPath("$.data.items").isArray())
                .andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        assertThat(body).contains("reason");
        assertThat(body).contains("同专辑");

        mvc.perform(get("/api/v1/songs/999999/recommendations"))
                .andExpect(jsonPath("$.code").value(40401));
    }

    @Test
    @DisplayName("歌曲反查演出：存在曲表时返回场次与安可标记")
    void songLiveRefs() throws Exception {
        long sessionId = seedEventWithSong(1);
        mvc.perform(get("/api/v1/events/by-song/1"))
                .andExpect(jsonPath("$.code").value(0))
                .andExpect(jsonPath("$.data").isArray())
                .andExpect(jsonPath("$.data[0].eventId").isNumber())
                .andExpect(jsonPath("$.data[0].sessionId").value(sessionId))
                .andExpect(jsonPath("$.data[0].sessionName").value("[DX] 夜场"))
                .andExpect(jsonPath("$.data[0].encore").value(true));

        mvc.perform(get("/api/v1/events/by-song/999999"))
                .andExpect(jsonPath("$.code").value(40401));
    }

    @Test
    @DisplayName("全局搜索：返回乐队/专辑分组，且只认已核实别名")
    void searchExpandedAndAlias() throws Exception {
        mvc.perform(get("/api/v1/search").param("keyword", "MyGO"))
                .andExpect(jsonPath("$.code").value(0))
                .andExpect(jsonPath("$.data.bands").isArray())
                .andExpect(jsonPath("$.data.bands.length()").value(org.hamcrest.Matchers.greaterThan(0)))
                .andExpect(jsonPath("$.data.albums").isArray())
                .andExpect(jsonPath("$.data.events").isArray());

        String albumName = jdbc.queryForObject(
                "SELECT name FROM album WHERE is_deleted = 0 ORDER BY id LIMIT 1", String.class);
        mvc.perform(get("/api/v1/search").param("keyword", albumName))
                .andExpect(jsonPath("$.data.albums.length()").value(org.hamcrest.Matchers.greaterThan(0)));

        jdbc.update("INSERT INTO entity_alias(entity_type, entity_id, alias, normalized, verified, source_url, created_at, updated_at, is_deleted) "
                + "VALUES('SONG', 1, 'E2E_ALIAS_XYZ', 'e2e_alias_xyz', 0, 'https://example.test', NOW(), NOW(), 0)");
        // verified=0 不参与搜索
        mvc.perform(get("/api/v1/search").param("keyword", "E2E_ALIAS_XYZ"))
                .andExpect(jsonPath("$.data.songs.length()").value(0));
        jdbc.update("UPDATE entity_alias SET verified = 1 WHERE alias = 'E2E_ALIAS_XYZ'");
        mvc.perform(get("/api/v1/search").param("keyword", "e2e_alias_xyz"))
                .andExpect(jsonPath("$.data.songs[0].id").value(1));
    }
}
