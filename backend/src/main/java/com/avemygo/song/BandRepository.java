package com.avemygo.song;

import java.util.List;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/** 乐队数据访问。列表接口只需全查（band 总共就几行），无自定义方法。 */
public interface BandRepository extends JpaRepository<Band, Short> {

    /** 全局搜索：乐队名 / slug 命中 */
    @Query("""
            SELECT b FROM Band b
            WHERE LOWER(b.name) LIKE LOWER(CONCAT('%', :kw, '%'))
               OR LOWER(b.slug) LIKE LOWER(CONCAT('%', :kw, '%'))
            ORDER BY b.id ASC
            """)
    List<Band> searchByKeyword(@Param("kw") String kw, Pageable pageable);
}
