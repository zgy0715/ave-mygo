package com.avemygo.song;

import com.avemygo.common.ApiResponse;
import com.avemygo.song.dto.SongDtos.AlbumDetail;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 专辑接口：列表（筛选下拉/乐队页）与专辑详情。 */
@RestController
@RequestMapping("/api/v1/albums")
@RequiredArgsConstructor
public class AlbumController {

    private final AlbumRepository albumRepository;
    private final SongService songService;

    @GetMapping
    public ApiResponse<List<Album>> list(@RequestParam(required = false) Short bandId) {
        List<Album> list = bandId == null
                ? albumRepository.findAll()
                : albumRepository.findByBandIdOrderByIdAsc(bandId);
        return ApiResponse.ok(list);
    }

    /** 专辑详情：专辑信息 + 按曲序排列的可见曲目 */
    @GetMapping("/{id}")
    public ApiResponse<AlbumDetail> detail(@PathVariable Long id) {
        return ApiResponse.ok(songService.albumDetail(id));
    }
}
