package com.avemygo.song;

import java.util.List;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/** 专辑数据访问。给歌曲筛选下拉框和详情页用。 */
public interface AlbumRepository extends JpaRepository<Album, Long> {

    /** 按乐队查专辑（前端筛选下拉用） */
    List<Album> findByBandIdOrderByIdAsc(Short bandId);

    /** 全局搜索：专辑名或所属乐队名命中（排除软删除由实体限制） */
    @Query("""
            SELECT a FROM Album a
            WHERE LOWER(a.name) LIKE LOWER(CONCAT('%', :kw, '%'))
               OR EXISTS (SELECT 1 FROM Band b WHERE b.id = a.bandId
                          AND LOWER(b.name) LIKE LOWER(CONCAT('%', :kw, '%')))
            ORDER BY a.releaseDate DESC, a.id DESC
            """)
    List<Album> searchByKeyword(@Param("kw") String kw, Pageable pageable);
}
