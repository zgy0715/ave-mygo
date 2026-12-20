package com.avemygo.playlist;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.avemygo.auth.AuthService;
import com.avemygo.auth.JwtService;
import com.avemygo.auth.dto.RegisterRequest;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import tools.jackson.databind.ObjectMapper;

/** 歌单扩展（docs/22 阶段 C/D/E）：排序落库、场次曲表保存为歌单、AI 候选歌单预览 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class PlaylistExtrasApiTest {

    @Autowired private MockMvc mvc;
    @Autowired private JwtService jwtService;
    @Autowired private AuthService authService;
    @Autowired private JdbcTemplate jdbc;

    private String token;
    private final ObjectMapper mapper = new ObjectMapper();

    @BeforeEach
    void setUp() {
        String username = "px_" + System.currentTimeMillis() % 1000000;
        Long userId = authService.register(new RegisterRequest(username, "pass1234", null));
        token = "Bearer " + jwtService.generate(userId, "USER");
        jdbc.update("DELETE FROM playlist_item WHERE playlist_id IN (SELECT id FROM playlist WHERE user_id = ?)", userId);
        jdbc.update("DELETE FROM playlist WHERE user_id = ?", userId);
    }

    @AfterEach
    void cleanup() {
        jdbc.update("DELETE FROM setlist_item WHERE session_id IN (SELECT id FROM live_session WHERE name LIKE '[PX]%')");
        jdbc.update("DELETE FROM live_session WHERE name LIKE '[PX]%'");
        jdbc.update("DELETE FROM live_event WHERE title LIKE '[PX]%'");
        jdbc.update("DELETE FROM playlist_item WHERE playlist_id IN (SELECT id FROM playlist WHERE user_id IN (SELECT id FROM user WHERE username LIKE 'px_%'))");
        jdbc.update("DELETE FROM playlist WHERE user_id IN (SELECT id FROM user WHERE username LIKE 'px_%')");
        jdbc.update("DELETE FROM user WHERE username LIKE 'px_%'");
    }

    private long createPlaylist(String name) throws Exception {
        MvcResult r = mvc.perform(post("/api/v1/playlists").header("Authorization", token)
                .contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"" + name + "\"}")).andReturn();
        return mapper.readTree(r.getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8))
                .path("data").path("id").asLong();
    }

    private void addSong(long pid, long songId) throws Exception {
        mvc.perform(post("/api/v1/playlists/" + pid + "/songs").header("Authorization", token)
                .contentType(MediaType.APPLICATION_JSON).content("{\"songId\":" + songId + "}"))
                .andExpect(jsonPath("$.code").value(0));
    }

    @Test
    @DisplayName("歌单排序：提交完整排列后按新顺序返回；缺项/重复→40001；未登录 40101")
    void reorder() throws Exception {
        long pid = createPlaylist("排序测试");
        addSong(pid, 1);
        addSong(pid, 2);
        addSong(pid, 3);

        mvc.perform(patch("/api/v1/playlists/" + pid + "/order").header("Authorization", token)
                .contentType(MediaType.APPLICATION_JSON).content("{\"songIds\":[3,1,2]}"))
                .andExpect(jsonPath("$.code").value(0))
                .andExpect(jsonPath("$.data.songs[0].id").value(3))
                .andExpect(jsonPath("$.data.songs[1].id").value(1))
                .andExpect(jsonPath("$.data.songs[2].id").value(2));

        mvc.perform(patch("/api/v1/playlists/" + pid + "/order").header("Authorization", token)
                .contentType(MediaType.APPLICATION_JSON).content("{\"songIds\":[1,2]}"))
                .andExpect(jsonPath("$.code").value(40001));
        mvc.perform(patch("/api/v1/playlists/" + pid + "/order").header("Authorization", token)
                .contentType(MediaType.APPLICATION_JSON).content("{\"songIds\":[1,1,2]}"))
                .andExpect(jsonPath("$.code").value(40001));
        mvc.perform(patch("/api/v1/playlists/" + pid + "/order")
                .contentType(MediaType.APPLICATION_JSON).content("{\"songIds\":[1,2,3]}"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    @DisplayName("场次曲表保存为我的歌单：去重收录并返回计数；同名自动加后缀")
    void fromSetlist() throws Exception {
        jdbc.update("INSERT INTO live_event(title,band_id,venue,status,is_deleted,created_at,updated_at) "
                + "VALUES('[PX] 曲表演出',1,'测试场馆','PUBLISHED',0,NOW(),NOW())");
        long eventId = jdbc.queryForObject("SELECT MAX(id) FROM live_event", Long.class);
        jdbc.update("INSERT INTO live_session(event_id,name,start_time,end_time,sale_start_time,status,is_deleted,created_at,updated_at) "
                + "VALUES(?,'[PX] 昼场',DATE_ADD(NOW(),INTERVAL 2 DAY),DATE_ADD(NOW(),INTERVAL 2 DAY),DATE_SUB(NOW(),INTERVAL 1 DAY),'ONSALE',0,NOW(),NOW())", eventId);
        long sessionId = jdbc.queryForObject("SELECT MAX(id) FROM live_session", Long.class);
        jdbc.update("INSERT INTO setlist_item(session_id,song_id,order_no,is_encore) VALUES(?,1,1,0)", sessionId);
        jdbc.update("INSERT INTO setlist_item(session_id,song_id,order_no,is_encore) VALUES(?,2,2,0)", sessionId);
        jdbc.update("INSERT INTO setlist_item(session_id,song_id,order_no,is_encore) VALUES(?,1,3,1)", sessionId);

        MvcResult first = mvc.perform(post("/api/v1/playlists/from-setlist").header("Authorization", token)
                .contentType(MediaType.APPLICATION_JSON).content("{\"sessionId\":" + sessionId + "}"))
                .andExpect(jsonPath("$.code").value(0))
                .andExpect(jsonPath("$.data.addedCount").value(2))
                .andExpect(jsonPath("$.data.skippedDuplicateCount").value(1))
                .andExpect(jsonPath("$.data.unavailableCount").value(0))
                .andExpect(jsonPath("$.data.playlist.songs.length()").value(2))
                .andExpect(jsonPath("$.data.playlist.songs[0].id").value(1))
                .andExpect(jsonPath("$.data.playlist.songs[1].id").value(2))
                .andReturn();
        String name = mapper.readTree(first.getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8))
                .path("data").path("playlist").path("name").asText();
        assertThat(name).isNotBlank();

        mvc.perform(post("/api/v1/playlists/from-setlist").header("Authorization", token)
                .contentType(MediaType.APPLICATION_JSON).content("{\"sessionId\":" + sessionId + "}"))
                .andExpect(jsonPath("$.code").value(0))
                .andExpect(jsonPath("$.data.playlist.name").value(name + " (2)"));
    }

    @Test
    @DisplayName("AI 候选歌单预览：只读返回候选（模型不可用时规则兜底），不创建歌单")
    void draftDoesNotWrite() throws Exception {
        mvc.perform(post("/api/v1/playlists/draft").header("Authorization", token)
                .contentType(MediaType.APPLICATION_JSON).content("{\"prompt\":\"MyGO\"}"))
                .andExpect(jsonPath("$.code").value(0))
                .andExpect(jsonPath("$.data.name").isNotEmpty())
                .andExpect(jsonPath("$.data.source").isNotEmpty())
                .andExpect(jsonPath("$.data.items.length()").value(org.hamcrest.Matchers.greaterThan(0)))
                .andExpect(jsonPath("$.data.items[0].reason").isNotEmpty());

        mvc.perform(get("/api/v1/playlists").header("Authorization", token))
                .andExpect(jsonPath("$.data.length()").value(0));
    }
}
