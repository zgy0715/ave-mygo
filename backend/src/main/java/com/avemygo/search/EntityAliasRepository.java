package com.avemygo.search;

import java.util.List;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/** 已核实别名查询：只查 verified = 1（软删除由实体 @SQLRestriction 过滤）。 */
public interface EntityAliasRepository extends JpaRepository<EntityAlias, Long> {

    @Query("""
            SELECT a FROM EntityAlias a
            WHERE a.verified = 1 AND a.normalized LIKE CONCAT('%', :kw, '%')
            ORDER BY a.entityType ASC, a.id ASC
            """)
    List<EntityAlias> searchVerified(@Param("kw") String kw, Pageable pageable);
}
