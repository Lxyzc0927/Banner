---
version: 1
slug: "admin"
primary_target: "admin"
related_targets: []
---

# Surface: 管理后台（两个控制台）

Mode: operate。管理员在桌前处理内容上下架、活动发布、用户禁用与数据复盘；屏幕 1280–1920，密度高于小程序，操作频繁。B 的内容后台 `admin/` 与 D 的运营台 `server/public/admin/` 是同一产品的两张后台面孔，视觉必须一致。

Audience: 内部管理员与运营；答辩现场由 B、D 演示。Constraints: 不改接口、业务逻辑与权限；沿用 DESIGN.md 的号码牌世界，不新增品牌色；无真实照片，缩略图仍是占位。

## Direction contract

THESIS: 后台是一块计时台——每行记录先给出它的关键数字（排量、日期、名额、PV），数字用压窄号码牌字；拒绝彩色左边条的仪表盘卡片与投影。

OWN-WORLD: 白纸底、黑墨侧栏，1px 粉笔细线分割；唯一色块是号码牌与选中反相，黄色只给选中和警示状态；数字用 Archivo 900 等宽，单位缩小。

STORY: 管理员扫一屏就知道哪个模块最热、哪条活动快满、哪些用户被禁用；点开一行能立刻操作。

FIRST VIEWPORT: 左侧 232px 黑侧栏（品牌牌、四项导航、环境行），右侧白底页头一行标题与说明，下面一条细线分隔的数字带，再下面是带号码牌的行列表或图表。

FORM: 在既有世界中新开一个面；seed: none (pinned) 「统一到号码牌系统」。

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
