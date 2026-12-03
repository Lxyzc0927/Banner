'use strict';

/**
 * 任务3演示数据：20 条车型（含 bike_image）、3 条 banner、3 条 news。
 * 用法：node server/scripts/seed-bikes.js（可重复执行，幂等补齐）
 */
const { config } = require('../src/config');
const { openDatabase } = require('../src/db');
const { nowIso } = require('../src/time');

const BIKES = [
  { name: '川崎 Ninja 400', category: '跑车', cc: 399, price: 4980000, tags: ['新手友好', '运动'], specs: { power: 45, torque: 38, weight: 168, seatHeight: 785, tank: 14 } },
  { name: '雅马哈 YZF-R3', category: '跑车', cc: 321, price: 4680000, tags: ['新手友好', '运动'], specs: { power: 42, torque: 30, weight: 167, seatHeight: 780, tank: 14 } },
  { name: '本田 CBR500R', category: '跑车', cc: 471, price: 6880000, tags: ['运动', '通勤'], specs: { power: 50, torque: 43, weight: 192, seatHeight: 785, tank: 15 } },
  { name: '宝马 S1000RR', category: '跑车', cc: 999, price: 21800000, tags: ['运动', '大座高'], specs: { power: 152, torque: 113, weight: 197, seatHeight: 824, tank: 17 } },
  { name: '春风 250SR', category: '跑车', cc: 248, price: 2380000, tags: ['新手友好'], specs: { power: 20, torque: 22, weight: 165, seatHeight: 780, tank: 12 } },
  { name: '哈雷 Davidson Iron 883', category: '巡航', cc: 883, price: 12800000, tags: ['巡航', '大座高'], specs: { power: 51, torque: 68, weight: 252, seatHeight: 735, tank: 12 } },
  { name: '印第安 Scout', category: '巡航', cc: 1133, price: 15800000, tags: ['巡航'], specs: { power: 78, torque: 98, weight: 243, seatHeight: 720, tank: 12 } },
  { name: '奔达 金吉拉300', category: '巡航', cc: 298, price: 2980000, tags: ['巡航', '新手友好'], specs: { power: 25, torque: 25, weight: 195, seatHeight: 690, tank: 14 } },
  { name: '川崎 Vulcan S', category: '巡航', cc: 649, price: 7980000, tags: ['巡航', '通勤'], specs: { power: 45, torque: 63, weight: 226, seatHeight: 705, tank: 14 } },
  { name: '宝马 R1250GS', category: '旅行', cc: 1254, price: 20800000, tags: ['旅行', '大座高'], specs: { power: 100, torque: 130, weight: 249, seatHeight: 850, tank: 20 } },
  { name: '本田 Gold Wing', category: '旅行', cc: 1833, price: 32800000, tags: ['旅行', '巡航'], specs: { power: 93, torque: 170, weight: 365, seatHeight: 745, tank: 21 } },
  { name: '雅马哈 TMAX 530', category: '踏板', cc: 530, price: 12800000, tags: ['通勤', '大座高'], specs: { power: 35, torque: 51, weight: 220, seatHeight: 800, tank: 15 } },
  { name: '本田 PCX160', category: '踏板', cc: 157, price: 2680000, tags: ['通勤', '新手友好'], specs: { power: 12, torque: 15, weight: 133, seatHeight: 764, tank: 8 } },
  { name: '五羊本田 NX125', category: '踏板', cc: 124, price: 1180000, tags: ['通勤', '新手友好'], specs: { power: 7, torque: 10, weight: 108, seatHeight: 735, tank: 6 } },
  { name: 'KTM 390 Duke', category: '街车', cc: 373, price: 4780000, tags: ['运动', '大座高'], specs: { power: 32, torque: 37, weight: 149, seatHeight: 820, tank: 13 } },
  { name: '川崎 Z400', category: '街车', cc: 399, price: 4580000, tags: ['新手友好', '运动'], specs: { power: 45, torque: 38, weight: 167, seatHeight: 785, tank: 14 } },
  { name: '春风 650NK', category: '街车', cc: 649, price: 4380000, tags: ['运动', '通勤'], specs: { power: 45, torque: 56, weight: 196, seatHeight: 790, tank: 15 } },
  { name: '宝马 G310R', category: '街车', cc: 313, price: 4280000, tags: ['新手友好', '通勤'], specs: { power: 25, torque: 28, weight: 158, seatHeight: 785, tank: 11 } },
  { name: '豪爵 TR300', category: '复古', cc: 298, price: 2680000, tags: ['复古', '巡航'], specs: { power: 22, torque: 25, weight: 190, seatHeight: 720, tank: 13 } },
  { name: '复古 与现代 GB350', category: '复古', cc: 348, price: 3580000, tags: ['复古', '新手友好'], specs: { power: 19, torque: 30, weight: 180, seatHeight: 800, tank: 13 } },
];

const BANNERS = [
  { title: '春季试驾季', image: '/admin/assets/cover-testride.svg', linkType: 'activity', linkUrl: '1', sort: 1 },
  { title: '新手友好车型推荐', image: '/admin/assets/cover-gs.svg', linkType: 'bike', linkUrl: '1', sort: 2 },
  { title: '骑士安全训练营', image: '/admin/assets/cover-safety.svg', linkType: 'none', linkUrl: null, sort: 3 },
];

const NEWS = [
  { title: '2026 春季新车发布', summary: '多款入门车型焕新上市。', content: '春季发布会带来多款入门级车型，配置全面升级，欢迎到店品鉴。', cover: '/admin/assets/cover-gs.svg', date: '2026-03-01' },
  { title: '夏日骑行安全指南', summary: '高温天气骑行注意事项。', content: '夏季骑行请注意补水与防晒，检查胎压与刹车系统，避免长时间暴晒。', cover: '/admin/assets/cover-safety.svg', date: '2026-06-15' },
  { title: '门店装备特惠活动', summary: '头盔骑行服限时折扣。', content: '到店可享头盔、骑行服限时折扣，数量有限，先到先得。', cover: '/admin/assets/cover-gear.svg', date: '2026-09-20' },
];

function tierOf(cc) {
  if (cc === null || cc === undefined) return null;
  if (cc <= 250) return 'entry';
  if (cc >= 300 && cc <= 499) return 'mid';
  return 'big';
}

function seed() {
  const db = openDatabase();
  const now = nowIso();

  for (const bike of BIKES) {
    const existing = db.prepare('SELECT id FROM bike WHERE name = ?').get(bike.name);
    if (existing) continue;
    const info = db
      .prepare(
        `INSERT INTO bike(name, category, cc, tier, tags, price, specs, intro, cover, status, sort, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(
        bike.name,
        bike.category,
        bike.cc,
        tierOf(bike.cc),
        JSON.stringify(bike.tags),
        bike.price,
        JSON.stringify(bike.specs),
        `${bike.name} 是一款${bike.category}，适合${bike.tags.join('、')}的场景。`,
        '/admin/assets/cover-gear.svg',
        bike.sort || 0,
        now,
      );
    const bikeId = Number(info.lastInsertRowid);
    const insertImage = db.prepare(
      'INSERT INTO bike_image(bike_id, url, type, sort, created_at) VALUES (?, ?, 1, ?, ?)',
    );
    insertImage.run(bikeId, `/admin/assets/cover-gs.svg`, 0, now);
    insertImage.run(bikeId, `/admin/assets/cover-coast.svg`, 1, now);
    if (bike.price > 5000000) {
      insertImage.run(bikeId, `/admin/assets/cover-coffee.svg`, 2, now);
    }
  }

  for (const banner of BANNERS) {
    const existing = db.prepare('SELECT id FROM banner WHERE title = ?').get(banner.title);
    if (existing) continue;
    db.prepare(
      `INSERT INTO banner(title, image, link_type, link_url, sort, status, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?)`,
    ).run(banner.title, banner.image, banner.linkType, banner.linkUrl, banner.sort, now);
  }

  for (const news of NEWS) {
    const existing = db.prepare('SELECT id FROM news WHERE title = ?').get(news.title);
    if (existing) continue;
    db.prepare(
      `INSERT INTO news(title, summary, content, cover, date, status, sort, created_at)
       VALUES (?, ?, ?, ?, ?, 1, 0, ?)`,
    ).run(news.title, news.summary, news.content, news.cover, news.date, now);
  }

  const counts = {
    bikes: db.prepare('SELECT COUNT(*) AS c FROM bike').get().c,
    bikeImages: db.prepare('SELECT COUNT(*) AS c FROM bike_image').get().c,
    banners: db.prepare('SELECT COUNT(*) AS c FROM banner').get().c,
    news: db.prepare('SELECT COUNT(*) AS c FROM news').get().c,
  };
  console.log('✔ 任务3演示数据初始化完成');
  console.log(`  数据库: ${config.dbPath}`);
  console.log(`  车型 ${counts.bikes} · 车型图 ${counts.bikeImages} · 轮播图 ${counts.banners} · 资讯 ${counts.news}`);
  db.close();
}

try {
  seed();
} catch (error) {
  console.error(`\n✖ ${error.message}`);
  process.exit(1);
}
