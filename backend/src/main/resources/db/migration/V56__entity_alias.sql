-- 已核实别名（docs/22 阶段 E / docs/17 §3.3 的最小落地）：
-- 只有 verified = 1 的别名才参与搜索；未核实的提案/猜测不得进入此表。
CREATE TABLE entity_alias (
    id BIGINT NOT NULL AUTO_INCREMENT,
    entity_type VARCHAR(20) NOT NULL COMMENT 'SONG / ALBUM / BAND / EVENT',
    entity_id BIGINT NOT NULL,
    alias VARCHAR(200) NOT NULL,
    normalized VARCHAR(200) NOT NULL,
    verified TINYINT NOT NULL DEFAULT 0,
    source_url VARCHAR(500) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    is_deleted TINYINT NOT NULL DEFAULT 0,
    PRIMARY KEY (id),
    UNIQUE KEY uk_entity_alias (entity_type, entity_id, alias),
    KEY idx_entity_alias_normalized (normalized),
    KEY idx_entity_alias_entity (entity_type, entity_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='已核实别名表（仅 verified=1 参与搜索）';
