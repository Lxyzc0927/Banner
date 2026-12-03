-- ===== XX 摩托销售管理系统 · MySQL 8.0 建表脚本 =====
-- 由 schema.sql(SQLite) 转换：AUTOINCREMENT→AUTO_INCREMENT；PRAGMA 移除；
-- 部分索引改为生成列唯一索引；时间字段沿用 UTC ISO8601 字符串 VARCHAR(32)
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS app_meta (
  `key`   VARCHAR(64) NOT NULL,
  `value` TEXT NOT NULL,
  PRIMARY KEY (`key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS admin_user (
  id            INT NOT NULL AUTO_INCREMENT,
  username      VARCHAR(64) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  display_name  VARCHAR(64) NOT NULL,
  role          VARCHAR(16) NOT NULL,
  permissions   TEXT DEFAULT NULL,
  status        VARCHAR(16) NOT NULL DEFAULT 'active',
  last_login_at VARCHAR(32) DEFAULT NULL,
  created_at    VARCHAR(32) NOT NULL,
  updated_at    VARCHAR(32) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY ux_admin_username (username),
  KEY ix_admin_role_status (role, status),
  CONSTRAINT ck_admin_role   CHECK (role IN ('super_admin','operator')),
  CONSTRAINT ck_admin_status CHECK (status IN ('active','disabled'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS c_user (
  id              INT NOT NULL AUTO_INCREMENT,
  openid          VARCHAR(64) NOT NULL,
  unionid         VARCHAR(64) DEFAULT NULL,
  nickname        VARCHAR(64) NOT NULL DEFAULT '微信用户',
  avatar_url      VARCHAR(512) DEFAULT NULL,
  phone           VARCHAR(20) DEFAULT NULL,
  status          VARCHAR(16) NOT NULL DEFAULT 'active',
  disabled_reason VARCHAR(255) DEFAULT NULL,
  disabled_at     VARCHAR(32) DEFAULT NULL,
  last_login_at   VARCHAR(32) DEFAULT NULL,
  created_at      VARCHAR(32) NOT NULL,
  updated_at      VARCHAR(32) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY ux_c_user_openid (openid),
  UNIQUE KEY ux_c_user_phone (phone),
  KEY ix_c_user_status_created (status, created_at DESC),
  KEY ix_c_user_nickname (nickname),
  CONSTRAINT ck_c_user_status CHECK (status IN ('active','disabled'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS activity (
  id              INT NOT NULL AUTO_INCREMENT,
  title           VARCHAR(128) NOT NULL,
  subtitle        VARCHAR(255) DEFAULT NULL,
  cover           VARCHAR(512) DEFAULT NULL,
  description     TEXT DEFAULT NULL,
  location        VARCHAR(255) DEFAULT NULL,
  start_at        VARCHAR(32) NOT NULL,
  end_at          VARCHAR(32) NOT NULL,
  signup_start_at VARCHAR(32) NOT NULL,
  signup_end_at   VARCHAR(32) NOT NULL,
  quota           INT NOT NULL,
  status          VARCHAR(16) NOT NULL DEFAULT 'draft',
  version         INT NOT NULL DEFAULT 1,
  created_by      INT DEFAULT NULL,
  created_at      VARCHAR(32) NOT NULL,
  updated_at      VARCHAR(32) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_activity_status_start (status, start_at DESC),
  KEY ix_activity_signup_window (signup_start_at, signup_end_at),
  CONSTRAINT ck_activity_quota  CHECK (quota > 0),
  CONSTRAINT ck_activity_status CHECK (status IN ('draft','published','offline')),
  CONSTRAINT ck_activity_time   CHECK (end_at > start_at),
  CONSTRAINT ck_activity_signup CHECK (signup_end_at > signup_start_at),
  CONSTRAINT fk_activity_creator FOREIGN KEY (created_by) REFERENCES admin_user(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS signup (
  id                INT NOT NULL AUTO_INCREMENT,
  signup_no         VARCHAR(64) NOT NULL,
  activity_id       INT NOT NULL,
  user_id           INT NOT NULL,
  phone             VARCHAR(20) NOT NULL,
  remark            VARCHAR(255) DEFAULT NULL,
  status            VARCHAR(16) NOT NULL DEFAULT 'confirmed',
  is_mock           TINYINT NOT NULL DEFAULT 0,
  created_at        VARCHAR(32) NOT NULL,
  cancelled_at      VARCHAR(32) DEFAULT NULL,
  confirmed_user_id INT GENERATED ALWAYS AS (CASE WHEN status = 'confirmed' THEN user_id ELSE NULL END) STORED,
  PRIMARY KEY (id),
  UNIQUE KEY ux_signup_no (signup_no),
  UNIQUE KEY ux_signup_active (activity_id, confirmed_user_id),
  KEY ix_signup_activity_status (activity_id, status, created_at DESC),
  KEY ix_signup_user_created (user_id, created_at DESC),
  KEY ix_signup_phone (phone),
  CONSTRAINT ck_signup_status CHECK (status IN ('confirmed','cancelled')),
  CONSTRAINT fk_signup_activity FOREIGN KEY (activity_id) REFERENCES activity(id),
  CONSTRAINT fk_signup_user     FOREIGN KEY (user_id) REFERENCES c_user(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS visit_event (
  id          INT NOT NULL AUTO_INCREMENT,
  event_id    VARCHAR(64) NOT NULL,
  visitor_id  VARCHAR(64) NOT NULL,
  user_id     INT DEFAULT NULL,
  session_id  VARCHAR(64) NOT NULL,
  module      VARCHAR(64) NOT NULL,
  `action`    VARCHAR(64) NOT NULL,
  `page`      VARCHAR(255) DEFAULT NULL,
  target_id   INT DEFAULT NULL,
  channel     VARCHAR(64) DEFAULT NULL,
  duration_ms INT NOT NULL DEFAULT 0,
  created_at  VARCHAR(32) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY ux_visit_event_id (event_id),
  KEY ix_visit_created (created_at),
  KEY ix_visit_module_created (module, created_at),
  KEY ix_visit_action_created (`action`, created_at),
  KEY ix_visit_session_created (session_id, created_at),
  KEY ix_visit_user_created (user_id, created_at),
  CONSTRAINT ck_visit_duration CHECK (duration_ms >= 0),
  CONSTRAINT fk_visit_user FOREIGN KEY (user_id) REFERENCES c_user(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ai_insight (
  id             INT NOT NULL AUTO_INCREMENT,
  range_from     VARCHAR(32) NOT NULL,
  range_to       VARCHAR(32) NOT NULL,
  `source`       VARCHAR(16) NOT NULL,
  model          VARCHAR(64) DEFAULT NULL,
  prompt_version VARCHAR(32) NOT NULL,
  summary        TEXT NOT NULL,
  payload        MEDIUMTEXT NOT NULL,
  created_by     INT DEFAULT NULL,
  created_at     VARCHAR(32) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_ai_insight_range (range_from, range_to, created_at DESC),
  CONSTRAINT ck_insight_source CHECK (`source` IN ('llm','fallback')),
  CONSTRAINT fk_insight_creator FOREIGN KEY (created_by) REFERENCES admin_user(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_log (
  id          INT NOT NULL AUTO_INCREMENT,
  actor_type  VARCHAR(32) NOT NULL,
  actor_id    INT DEFAULT NULL,
  `action`    VARCHAR(64) NOT NULL,
  target_type VARCHAR(64) DEFAULT NULL,
  target_id   INT DEFAULT NULL,
  detail      TEXT DEFAULT NULL,
  ip          VARCHAR(64) DEFAULT NULL,
  created_at  VARCHAR(32) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_audit_created (created_at DESC),
  KEY ix_audit_actor (actor_type, actor_id, created_at DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS banner (
  id         INT NOT NULL AUTO_INCREMENT,
  title      VARCHAR(128) NOT NULL,
  image      VARCHAR(512) NOT NULL,
  link_type  VARCHAR(16) NOT NULL DEFAULT 'none',
  link_url   VARCHAR(512) DEFAULT NULL,
  sort       INT NOT NULL DEFAULT 0,
  status     TINYINT NOT NULL DEFAULT 1,
  created_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_banner_status_sort (status, sort),
  CONSTRAINT ck_banner_link   CHECK (link_type IN ('bike','activity','news','none')),
  CONSTRAINT ck_banner_status CHECK (status IN (0,1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS news (
  id         INT NOT NULL AUTO_INCREMENT,
  title      VARCHAR(128) NOT NULL,
  summary    VARCHAR(512) DEFAULT NULL,
  content    MEDIUMTEXT NOT NULL,
  cover      VARCHAR(512) DEFAULT NULL,
  `date`     VARCHAR(32) DEFAULT NULL,
  status     TINYINT NOT NULL DEFAULT 1,
  sort       INT NOT NULL DEFAULT 0,
  created_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_news_status_sort (status, sort),
  CONSTRAINT ck_news_status CHECK (status IN (0,1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS bike (
  id         INT NOT NULL AUTO_INCREMENT,
  name       VARCHAR(128) NOT NULL,
  category   VARCHAR(64) NOT NULL,
  cc         INT DEFAULT NULL,
  tier       VARCHAR(8) DEFAULT NULL,
  tags       VARCHAR(512) DEFAULT NULL,
  price      BIGINT NOT NULL,
  specs      TEXT DEFAULT NULL,
  intro      TEXT DEFAULT NULL,
  cover      VARCHAR(512) DEFAULT NULL,
  status     TINYINT NOT NULL DEFAULT 1,
  sort       INT NOT NULL DEFAULT 0,
  created_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_bike_status_sort (status, sort),
  KEY ix_bike_category (category),
  KEY ix_bike_name (name),
  CONSTRAINT ck_bike_tier   CHECK (tier IN ('entry','mid','big')),
  CONSTRAINT ck_bike_price  CHECK (price >= 0),
  CONSTRAINT ck_bike_status CHECK (status IN (0,1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS bike_image (
  id         INT NOT NULL AUTO_INCREMENT,
  bike_id    INT NOT NULL,
  url        VARCHAR(512) NOT NULL,
  `type`     TINYINT NOT NULL DEFAULT 1,
  sort       INT NOT NULL DEFAULT 0,
  created_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_bike_image_bike (bike_id, sort),
  CONSTRAINT ck_bike_image_type CHECK (`type` IN (1,2)),
  CONSTRAINT fk_bike_image_bike FOREIGN KEY (bike_id) REFERENCES bike(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS favorite (
  id         INT NOT NULL AUTO_INCREMENT,
  user_id    INT NOT NULL,
  bike_id    INT NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY ux_favorite_user_bike (user_id, bike_id),
  CONSTRAINT fk_favorite_user FOREIGN KEY (user_id) REFERENCES c_user(id) ON DELETE CASCADE,
  CONSTRAINT fk_favorite_bike FOREIGN KEY (bike_id) REFERENCES bike(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS chat_log (
  id         INT NOT NULL AUTO_INCREMENT,
  user_id    INT NOT NULL,
  session_id VARCHAR(64) NOT NULL,
  question   TEXT NOT NULL,
  answer     TEXT NOT NULL,
  created_at VARCHAR(32) NOT NULL,
  PRIMARY KEY (id),
  KEY ix_chat_log_user (user_id, created_at DESC),
  KEY ix_chat_log_session (session_id, created_at DESC),
  CONSTRAINT fk_chat_log_user FOREIGN KEY (user_id) REFERENCES c_user(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO app_meta(`key`, `value`) VALUES ('schema_version', '1')
ON DUPLICATE KEY UPDATE `value` = VALUES(`value`);

-- 后台编辑租约与可审计变更随业务事务提交。
CREATE TABLE IF NOT EXISTS admin_edit_lease (
  module_key VARCHAR(24) NOT NULL PRIMARY KEY,
  owner_id INT DEFAULT NULL,
  lease_token VARCHAR(36) DEFAULT NULL,
  expires_at BIGINT DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS admin_change (
  audit_id INT NOT NULL PRIMARY KEY,
  module_key VARCHAR(24) NOT NULL,
  actor_name VARCHAR(128) NOT NULL,
  before_state MEDIUMTEXT DEFAULT NULL,
  after_state MEDIUMTEXT DEFAULT NULL,
  reversible TINYINT NOT NULL DEFAULT 0,
  rollback_of INT DEFAULT NULL UNIQUE,
  KEY ix_admin_change_module (module_key, audit_id),
  CONSTRAINT fk_admin_change_audit FOREIGN KEY (audit_id) REFERENCES audit_log(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
