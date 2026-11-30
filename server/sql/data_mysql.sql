SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- app_meta: 1 行
TRUNCATE TABLE `app_meta`;
INSERT INTO `app_meta` (`key`, `value`) VALUES ('schema_version', '1');

-- admin_user: 0 行
TRUNCATE TABLE `admin_user`;

-- c_user: 1 行
TRUNCATE TABLE `c_user`;
INSERT INTO `c_user` (`id`, `openid`, `unionid`, `nickname`, `avatar_url`, `phone`, `status`, `disabled_reason`, `disabled_at`, `last_login_at`, `created_at`, `updated_at`) VALUES (1, 'mock_b38822fffc4a30129a2a3752', NULL, '微信用户', NULL, NULL, 'active', NULL, NULL, '2026-11-28T14:00:22.351Z', '2026-11-28T14:00:05.637Z', '2026-11-28T14:00:22.351Z');

-- activity: 0 行
TRUNCATE TABLE `activity`;

-- signup: 0 行
TRUNCATE TABLE `signup`;

-- visit_event: 0 行
TRUNCATE TABLE `visit_event`;

-- ai_insight: 0 行
TRUNCATE TABLE `ai_insight`;

-- audit_log: 0 行
TRUNCATE TABLE `audit_log`;

-- banner: 3 行
TRUNCATE TABLE `banner`;
INSERT INTO `banner` (`id`, `title`, `image`, `link_type`, `link_url`, `sort`, `status`, `created_at`) VALUES (1, '春季试驾季', '/admin/assets/cover-testride.svg', 'activity', '1', 1, 1, '2026-11-28T13:59:37.826Z');
INSERT INTO `banner` (`id`, `title`, `image`, `link_type`, `link_url`, `sort`, `status`, `created_at`) VALUES (2, '新手友好车型推荐', '/admin/assets/cover-gs.svg', 'bike', '1', 2, 1, '2026-11-28T13:59:37.826Z');
INSERT INTO `banner` (`id`, `title`, `image`, `link_type`, `link_url`, `sort`, `status`, `created_at`) VALUES (3, '骑士安全训练营', '/admin/assets/cover-safety.svg', 'none', NULL, 3, 1, '2026-11-28T13:59:37.826Z');

-- news: 3 行
TRUNCATE TABLE `news`;
INSERT INTO `news` (`id`, `title`, `summary`, `content`, `cover`, `date`, `status`, `sort`, `created_at`) VALUES (1, '2026 春季新车发布', '多款入门车型焕新上市。', '春季发布会带来多款入门级车型，配置全面升级，欢迎到店品鉴。', '/admin/assets/cover-gs.svg', '2026-03-01', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `news` (`id`, `title`, `summary`, `content`, `cover`, `date`, `status`, `sort`, `created_at`) VALUES (2, '夏日骑行安全指南', '高温天气骑行注意事项。', '夏季骑行请注意补水与防晒，检查胎压与刹车系统，避免长时间暴晒。', '/admin/assets/cover-safety.svg', '2026-06-15', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `news` (`id`, `title`, `summary`, `content`, `cover`, `date`, `status`, `sort`, `created_at`) VALUES (3, '门店装备特惠活动', '头盔骑行服限时折扣。', '到店可享头盔、骑行服限时折扣，数量有限，先到先得。', '/admin/assets/cover-gear.svg', '2026-09-20', 1, 0, '2026-11-28T13:59:37.826Z');

-- bike: 20 行
TRUNCATE TABLE `bike`;
INSERT INTO `bike` (`id`, `name`, `category`, `cc`, `tier`, `tags`, `price`, `specs`, `intro`, `cover`, `status`, `sort`, `created_at`) VALUES (1, '川崎 Ninja 400', '跑车', 399, 'mid', '["新手友好","运动"]', 4980000, '{"power":45,"torque":38,"weight":168,"seatHeight":785,"tank":14}', '川崎 Ninja 400 是一款跑车，适合新手友好、运动的场景。', '/admin/assets/cover-gear.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike` (`id`, `name`, `category`, `cc`, `tier`, `tags`, `price`, `specs`, `intro`, `cover`, `status`, `sort`, `created_at`) VALUES (2, '雅马哈 YZF-R3', '跑车', 321, 'mid', '["新手友好","运动"]', 4680000, '{"power":42,"torque":30,"weight":167,"seatHeight":780,"tank":14}', '雅马哈 YZF-R3 是一款跑车，适合新手友好、运动的场景。', '/admin/assets/cover-gear.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike` (`id`, `name`, `category`, `cc`, `tier`, `tags`, `price`, `specs`, `intro`, `cover`, `status`, `sort`, `created_at`) VALUES (3, '本田 CBR500R', '跑车', 471, 'mid', '["运动","通勤"]', 6880000, '{"power":50,"torque":43,"weight":192,"seatHeight":785,"tank":15}', '本田 CBR500R 是一款跑车，适合运动、通勤的场景。', '/admin/assets/cover-gear.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike` (`id`, `name`, `category`, `cc`, `tier`, `tags`, `price`, `specs`, `intro`, `cover`, `status`, `sort`, `created_at`) VALUES (4, '宝马 S1000RR', '跑车', 999, 'big', '["运动","大座高"]', 21800000, '{"power":152,"torque":113,"weight":197,"seatHeight":824,"tank":17}', '宝马 S1000RR 是一款跑车，适合运动、大座高的场景。', '/admin/assets/cover-gear.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike` (`id`, `name`, `category`, `cc`, `tier`, `tags`, `price`, `specs`, `intro`, `cover`, `status`, `sort`, `created_at`) VALUES (5, '春风 250SR', '跑车', 248, 'entry', '["新手友好"]', 2380000, '{"power":20,"torque":22,"weight":165,"seatHeight":780,"tank":12}', '春风 250SR 是一款跑车，适合新手友好的场景。', '/admin/assets/cover-gear.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike` (`id`, `name`, `category`, `cc`, `tier`, `tags`, `price`, `specs`, `intro`, `cover`, `status`, `sort`, `created_at`) VALUES (6, '哈雷 Davidson Iron 883', '巡航', 883, 'big', '["巡航","大座高"]', 12800000, '{"power":51,"torque":68,"weight":252,"seatHeight":735,"tank":12}', '哈雷 Davidson Iron 883 是一款巡航，适合巡航、大座高的场景。', '/admin/assets/cover-gear.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike` (`id`, `name`, `category`, `cc`, `tier`, `tags`, `price`, `specs`, `intro`, `cover`, `status`, `sort`, `created_at`) VALUES (7, '印第安 Scout', '巡航', 1133, 'big', '["巡航"]', 15800000, '{"power":78,"torque":98,"weight":243,"seatHeight":720,"tank":12}', '印第安 Scout 是一款巡航，适合巡航的场景。', '/admin/assets/cover-gear.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike` (`id`, `name`, `category`, `cc`, `tier`, `tags`, `price`, `specs`, `intro`, `cover`, `status`, `sort`, `created_at`) VALUES (8, '奔达 金吉拉300', '巡航', 298, 'big', '["巡航","新手友好"]', 2980000, '{"power":25,"torque":25,"weight":195,"seatHeight":690,"tank":14}', '奔达 金吉拉300 是一款巡航，适合巡航、新手友好的场景。', '/admin/assets/cover-gear.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike` (`id`, `name`, `category`, `cc`, `tier`, `tags`, `price`, `specs`, `intro`, `cover`, `status`, `sort`, `created_at`) VALUES (9, '川崎 Vulcan S', '巡航', 649, 'big', '["巡航","通勤"]', 7980000, '{"power":45,"torque":63,"weight":226,"seatHeight":705,"tank":14}', '川崎 Vulcan S 是一款巡航，适合巡航、通勤的场景。', '/admin/assets/cover-gear.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike` (`id`, `name`, `category`, `cc`, `tier`, `tags`, `price`, `specs`, `intro`, `cover`, `status`, `sort`, `created_at`) VALUES (10, '宝马 R1250GS', '旅行', 1254, 'big', '["旅行","大座高"]', 20800000, '{"power":100,"torque":130,"weight":249,"seatHeight":850,"tank":20}', '宝马 R1250GS 是一款旅行，适合旅行、大座高的场景。', '/admin/assets/cover-gear.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike` (`id`, `name`, `category`, `cc`, `tier`, `tags`, `price`, `specs`, `intro`, `cover`, `status`, `sort`, `created_at`) VALUES (11, '本田 Gold Wing', '旅行', 1833, 'big', '["旅行","巡航"]', 32800000, '{"power":93,"torque":170,"weight":365,"seatHeight":745,"tank":21}', '本田 Gold Wing 是一款旅行，适合旅行、巡航的场景。', '/admin/assets/cover-gear.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike` (`id`, `name`, `category`, `cc`, `tier`, `tags`, `price`, `specs`, `intro`, `cover`, `status`, `sort`, `created_at`) VALUES (12, '雅马哈 TMAX 530', '踏板', 530, 'big', '["通勤","大座高"]', 12800000, '{"power":35,"torque":51,"weight":220,"seatHeight":800,"tank":15}', '雅马哈 TMAX 530 是一款踏板，适合通勤、大座高的场景。', '/admin/assets/cover-gear.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike` (`id`, `name`, `category`, `cc`, `tier`, `tags`, `price`, `specs`, `intro`, `cover`, `status`, `sort`, `created_at`) VALUES (13, '本田 PCX160', '踏板', 157, 'entry', '["通勤","新手友好"]', 2680000, '{"power":12,"torque":15,"weight":133,"seatHeight":764,"tank":8}', '本田 PCX160 是一款踏板，适合通勤、新手友好的场景。', '/admin/assets/cover-gear.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike` (`id`, `name`, `category`, `cc`, `tier`, `tags`, `price`, `specs`, `intro`, `cover`, `status`, `sort`, `created_at`) VALUES (14, '五羊本田 NX125', '踏板', 124, 'entry', '["通勤","新手友好"]', 1180000, '{"power":7,"torque":10,"weight":108,"seatHeight":735,"tank":6}', '五羊本田 NX125 是一款踏板，适合通勤、新手友好的场景。', '/admin/assets/cover-gear.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike` (`id`, `name`, `category`, `cc`, `tier`, `tags`, `price`, `specs`, `intro`, `cover`, `status`, `sort`, `created_at`) VALUES (15, 'KTM 390 Duke', '街车', 373, 'mid', '["运动","大座高"]', 4780000, '{"power":32,"torque":37,"weight":149,"seatHeight":820,"tank":13}', 'KTM 390 Duke 是一款街车，适合运动、大座高的场景。', '/admin/assets/cover-gear.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike` (`id`, `name`, `category`, `cc`, `tier`, `tags`, `price`, `specs`, `intro`, `cover`, `status`, `sort`, `created_at`) VALUES (16, '川崎 Z400', '街车', 399, 'mid', '["新手友好","运动"]', 4580000, '{"power":45,"torque":38,"weight":167,"seatHeight":785,"tank":14}', '川崎 Z400 是一款街车，适合新手友好、运动的场景。', '/admin/assets/cover-gear.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike` (`id`, `name`, `category`, `cc`, `tier`, `tags`, `price`, `specs`, `intro`, `cover`, `status`, `sort`, `created_at`) VALUES (17, '春风 650NK', '街车', 649, 'big', '["运动","通勤"]', 4380000, '{"power":45,"torque":56,"weight":196,"seatHeight":790,"tank":15}', '春风 650NK 是一款街车，适合运动、通勤的场景。', '/admin/assets/cover-gear.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike` (`id`, `name`, `category`, `cc`, `tier`, `tags`, `price`, `specs`, `intro`, `cover`, `status`, `sort`, `created_at`) VALUES (18, '宝马 G310R', '街车', 313, 'mid', '["新手友好","通勤"]', 4280000, '{"power":25,"torque":28,"weight":158,"seatHeight":785,"tank":11}', '宝马 G310R 是一款街车，适合新手友好、通勤的场景。', '/admin/assets/cover-gear.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike` (`id`, `name`, `category`, `cc`, `tier`, `tags`, `price`, `specs`, `intro`, `cover`, `status`, `sort`, `created_at`) VALUES (19, '豪爵 TR300', '复古', 298, 'big', '["复古","巡航"]', 2680000, '{"power":22,"torque":25,"weight":190,"seatHeight":720,"tank":13}', '豪爵 TR300 是一款复古，适合复古、巡航的场景。', '/admin/assets/cover-gear.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike` (`id`, `name`, `category`, `cc`, `tier`, `tags`, `price`, `specs`, `intro`, `cover`, `status`, `sort`, `created_at`) VALUES (20, '复古 与现代 GB350', '复古', 348, 'mid', '["复古","新手友好"]', 3580000, '{"power":19,"torque":30,"weight":180,"seatHeight":800,"tank":13}', '复古 与现代 GB350 是一款复古，适合复古、新手友好的场景。', '/admin/assets/cover-gear.svg', 1, 0, '2026-11-28T13:59:37.826Z');

-- bike_image: 48 行
TRUNCATE TABLE `bike_image`;
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (1, 1, '/admin/assets/cover-gs.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (2, 1, '/admin/assets/cover-coast.svg', 1, 1, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (3, 2, '/admin/assets/cover-gs.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (4, 2, '/admin/assets/cover-coast.svg', 1, 1, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (5, 3, '/admin/assets/cover-gs.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (6, 3, '/admin/assets/cover-coast.svg', 1, 1, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (7, 3, '/admin/assets/cover-coffee.svg', 1, 2, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (8, 4, '/admin/assets/cover-gs.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (9, 4, '/admin/assets/cover-coast.svg', 1, 1, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (10, 4, '/admin/assets/cover-coffee.svg', 1, 2, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (11, 5, '/admin/assets/cover-gs.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (12, 5, '/admin/assets/cover-coast.svg', 1, 1, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (13, 6, '/admin/assets/cover-gs.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (14, 6, '/admin/assets/cover-coast.svg', 1, 1, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (15, 6, '/admin/assets/cover-coffee.svg', 1, 2, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (16, 7, '/admin/assets/cover-gs.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (17, 7, '/admin/assets/cover-coast.svg', 1, 1, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (18, 7, '/admin/assets/cover-coffee.svg', 1, 2, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (19, 8, '/admin/assets/cover-gs.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (20, 8, '/admin/assets/cover-coast.svg', 1, 1, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (21, 9, '/admin/assets/cover-gs.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (22, 9, '/admin/assets/cover-coast.svg', 1, 1, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (23, 9, '/admin/assets/cover-coffee.svg', 1, 2, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (24, 10, '/admin/assets/cover-gs.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (25, 10, '/admin/assets/cover-coast.svg', 1, 1, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (26, 10, '/admin/assets/cover-coffee.svg', 1, 2, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (27, 11, '/admin/assets/cover-gs.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (28, 11, '/admin/assets/cover-coast.svg', 1, 1, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (29, 11, '/admin/assets/cover-coffee.svg', 1, 2, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (30, 12, '/admin/assets/cover-gs.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (31, 12, '/admin/assets/cover-coast.svg', 1, 1, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (32, 12, '/admin/assets/cover-coffee.svg', 1, 2, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (33, 13, '/admin/assets/cover-gs.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (34, 13, '/admin/assets/cover-coast.svg', 1, 1, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (35, 14, '/admin/assets/cover-gs.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (36, 14, '/admin/assets/cover-coast.svg', 1, 1, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (37, 15, '/admin/assets/cover-gs.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (38, 15, '/admin/assets/cover-coast.svg', 1, 1, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (39, 16, '/admin/assets/cover-gs.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (40, 16, '/admin/assets/cover-coast.svg', 1, 1, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (41, 17, '/admin/assets/cover-gs.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (42, 17, '/admin/assets/cover-coast.svg', 1, 1, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (43, 18, '/admin/assets/cover-gs.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (44, 18, '/admin/assets/cover-coast.svg', 1, 1, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (45, 19, '/admin/assets/cover-gs.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (46, 19, '/admin/assets/cover-coast.svg', 1, 1, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (47, 20, '/admin/assets/cover-gs.svg', 1, 0, '2026-11-28T13:59:37.826Z');
INSERT INTO `bike_image` (`id`, `bike_id`, `url`, `type`, `sort`, `created_at`) VALUES (48, 20, '/admin/assets/cover-coast.svg', 1, 1, '2026-11-28T13:59:37.826Z');

-- favorite: 0 行
TRUNCATE TABLE `favorite`;

-- chat_log: 2 行
TRUNCATE TABLE `chat_log`;
INSERT INTO `chat_log` (`id`, `user_id`, `session_id`, `question`, `answer`, `created_at`) VALUES (1, 1, '1795874410000-61e0827f', '????????????', '暂无相关车型信息，您可以浏览车型列表', '2026-11-28T14:00:10.001Z');
INSERT INTO `chat_log` (`id`, `user_id`, `session_id`, `question`, `answer`, `created_at`) VALUES (2, 1, '1795874422395-2143c55b', '有没有新手友好的跑车推荐', '为您找到以下相关车型：川崎 Ninja 400、雅马哈 YZF-R3、春风 250SR、奔达 金吉拉300、本田 PCX160', '2026-11-28T14:00:22.395Z');

SET FOREIGN_KEY_CHECKS = 1;