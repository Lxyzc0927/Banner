'use strict';

/**
 * 生成可复现的模拟访问行为与报名数据（双驱动版：按 .env 的 DB_DRIVER 选 MySQL 或 SQLite）
 * 用法：node server/src/scripts/generate-mock-mysql.js --clear [--days 30] [--sessions 1800] [--seed 42]
 */
const db = require('../db');
const { nowIso, localDay, addDays, eachDay } = require('../time');

function parseArgs() {
  const args = process.argv.slice(2);
  const get = (name, fallback) => {
    const index = args.indexOf(`--${name}`);
    if (index === -1) return fallback;
    const value = args[index + 1];
    return value && !value.startsWith('--') ? value : true;
  };
  return {
    clear: args.includes('--clear'),
    days: Math.min(90, Math.max(7, Number(get('days', 30)))),
    sessions: Math.min(20000, Math.max(50, Number(get('sessions', 1800)))),
    seed: Number(get('seed', 42)),
  };
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeRandom(seed) {
  const random = mulberry32(seed);
  return {
    next: random,
    int(min, max) { return Math.floor(random() * (max - min + 1)) + min; },
    pick(array) { return array.length ? array[Math.floor(random() * array.length)] : null; },
    weighted(items) {
      const total = items.reduce((sum, item) => sum + item.weight, 0);
      let cursor = random() * total;
      for (const item of items) {
        cursor -= item.weight;
        if (cursor <= 0) return item.value;
      }
      return items[items.length - 1].value;
    },
  };
}

function dayStartIso(day) {
  return new Date(`${day}T00:00:00+08:00`).toISOString();
}

function timeInDay(day, hourFloat) {
  return new Date(Date.parse(dayStartIso(day)) + hourFloat * 3600 * 1000).toISOString();
}

async function ensureMockUsers(get, run, random) {
  const row = await get("SELECT COUNT(*) AS c FROM c_user WHERE openid LIKE 'mock_gen_%'", []);
  if (row.c >= 120) return 0;
  const names = ['逐风', '海盐', '老周', '小北', '阿泽', 'Mia', '山猫', '豆包', '大鹏', '七喜'];
  const now = nowIso();
  let created = 0;
  for (let i = row.c; i < 120; i += 1) {
    const suffix = String(i + 1).padStart(3, '0');
    const openid = `mock_gen_${suffix}`;
    const exists = await get('SELECT id FROM c_user WHERE openid = ?', [openid]);
    if (exists) continue;
    const nickname = `${names[i % names.length]}${random.int(10, 99)}`;
    const phone = i % 19 === 0 ? null : `1390000${String(i + 1).padStart(4, '0').slice(-4)}`;
    const createdDay = addDays(localDay(), -random.int(3, 45));
    const info = await run(
      "INSERT INTO c_user(openid, nickname, phone, status, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?)",
      [openid, nickname, phone, timeInDay(createdDay, random.int(8, 21)), now],
    );
    if (info.changes) created += 1;
  }
  return created;
}

async function ensureHistoricalActivities(get, run, adminId) {
  const themes = [
    ['模拟 · 往期海岸线骑行', '历史活动（模拟数据）', '/admin/assets/cover-coast.svg', '大连 · 滨海路'],
    ['模拟 · 往期门店开放日', '历史活动（模拟数据）', '/admin/assets/cover-coffee.svg', '大连 · 中山店'],
    ['模拟 · 往期安驾公开课', '历史活动（模拟数据）', '/admin/assets/cover-safety.svg', '大连 · 星海广场'],
  ];
  const today = localDay();
  const now = nowIso();
  let created = 0;
  for (let i = 0; i < themes.length; i += 1) {
    const [title, subtitle, cover, location] = themes[i];
    const exists = await get('SELECT id FROM activity WHERE title = ?', [title]);
    if (exists) continue;
    const startOffset = -25 + i * 8;
    const info = await run(
      `INSERT INTO activity(title, subtitle, cover, description, location,
                            start_at, end_at, signup_start_at, signup_end_at,
                            quota, status, version, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'published', 1, ?, ?, ?)`,
      [title, subtitle, cover, '由模拟数据脚本生成，用于补齐历史趋势，不参与 C 端默认列表。',
        location,
        timeInDay(addDays(today, startOffset), 9),
        timeInDay(addDays(today, startOffset + 1), 17),
        timeInDay(addDays(today, startOffset - 12), 9),
        timeInDay(addDays(today, startOffset - 1), 18),
        400, adminId, now, now],
    );
    if (info.changes) created += 1;
  }
  return created;
}

async function generate() {
  const options = parseArgs();
  if (!Number.isFinite(options.seed)) options.seed = 42;
  const random = makeRandom(options.seed);
  const today = localDay();
  const days = eachDay(addDays(today, -(options.days - 1)), today);
  const nowStr = nowIso();

  const admin = await db.queryOne("SELECT id FROM admin_user WHERE role = 'super_admin' ORDER BY id LIMIT 1");
  if (!admin) throw new Error('请先初始化账号：node server/src/scripts/seed-mysql.js');

  const stats = await db.transactionAsync(async (tx) => {
    const get = (sql, p = []) => tx.prepare(sql).get(...p);
    const all = (sql, p = []) => tx.prepare(sql).all(...p);
    const run = (sql, p = []) => tx.prepare(sql).run(...p);

    if (options.clear) {
      await run('DELETE FROM signup WHERE is_mock = 1', []);
      await run('DELETE FROM visit_event', []);
      await run('DELETE FROM ai_insight', []);
    }

    const createdUsers = await ensureMockUsers(get, run, random);
    const createdActivities = await ensureHistoricalActivities(get, run, admin.id);

    const users = await all("SELECT * FROM c_user WHERE status = 'active'", []);
    const activities = await all("SELECT * FROM activity WHERE status = 'published'", []);
    if (!users.length) throw new Error('没有可用的 C 端用户，请先执行 seed 脚本');
    if (!activities.length) throw new Error('没有已发布活动，请先执行 seed 脚本');

    const devices = Array.from({ length: 260 }, (_, i) => `device_${String(i + 1).padStart(3, '0')}`);
    const channels = [
      { value: 'wechat_search', weight: 34 },
      { value: 'share', weight: 26 },
      { value: 'qr', weight: 18 },
      { value: 'ad', weight: 12 },
      { value: 'direct', weight: 10 },
    ];

    let eventCount = 0;
    let signupCount = 0;
    let sessionCount = 0;

    const weights = days.map((day) => {
      const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
      let weight = weekday === 0 || weekday === 6 ? 1.28 : 1;
      const distance = days.length - 1 - days.indexOf(day);
      if (distance <= 2) weight *= 1.22;
      if (distance === 9) weight *= 1.75;
      return weight;
    });
    const weightSum = weights.reduce((sum, value) => sum + value, 0);

    for (let dayIndex = 0; dayIndex < days.length; dayIndex += 1) {
      const day = days[dayIndex];
      const daySessions = Math.max(1, Math.round((options.sessions * weights[dayIndex]) / weightSum));
      for (let s = 0; s < daySessions; s += 1) {
        sessionCount += 1;
        const loggedIn = random.next() < 0.72;
        const user = loggedIn ? random.pick(users) : null;
        const visitorId = user ? `device_u${user.id}` : random.pick(devices);
        const sessionId = `sess_${day}_${s + 1}_${Math.floor(random.next() * 1e6).toString(36)}`;
        const channel = random.weighted(channels);
        let time = Date.parse(timeInDay(day, random.int(8, 21) + random.next()));
        const sessionEvents = [];
        const addEvent = (module, action, page, durationMs = 0, targetId = null) => {
          time += random.int(5, 75) * 1000;
          sessionEvents.push({
            eventId: `evt_${sessionId}_${sessionEvents.length + 1}`,
            module, action, page, targetId, durationMs,
            createdAt: new Date(time).toISOString(),
          });
        };

        addEvent('home', 'view', 'home', random.int(8, 90) * 1000);

        if (random.next() < 0.56) {
          addEvent('bike', 'view', 'bike_list', random.int(12, 120) * 1000);
          if (random.next() < 0.58) {
            const bikeId = random.int(1, 20);
            addEvent('bike', 'view', 'bike_detail', random.int(20, 200) * 1000, bikeId);
            if (random.next() < 0.13) addEvent('bike', 'favorite', 'bike_detail', 0, bikeId);
          }
        }

        if (random.next() < 0.52) {
          addEvent('activity', 'view', 'activity_list', random.int(10, 100) * 1000);
          if (random.next() < 0.66) {
            const sessionIso = new Date(time).toISOString();
            const eligibleActivities = activities.filter(
              (item) => item.signup_start_at <= sessionIso &&
                item.signup_end_at >= sessionIso && item.end_at >= sessionIso,
            );
            let available = eligibleActivities;
            if (user) {
              available = [];
              for (const item of eligibleActivities) {
                const dup = await get("SELECT id FROM signup WHERE activity_id = ? AND user_id = ? AND status = 'confirmed'", [item.id, user.id]);
                if (!dup) available.push(item);
              }
            }
            const pool = available.length ? available : (eligibleActivities.length ? eligibleActivities : activities);
            const activity = random.weighted(pool.map((item) => ({ value: item, weight: item.end_at < nowStr ? 1 : 3 })));
            addEvent('activity', 'view', 'activity_detail', random.int(25, 220) * 1000, activity.id);
            if (random.next() < 0.46) {
              addEvent('activity', 'signup_click', 'activity_detail', 0, activity.id);
              const lastIso = sessionEvents[sessionEvents.length - 1].createdAt;
              const eligible = await get(
                "SELECT id FROM activity WHERE id = ? AND status = 'published' AND signup_start_at <= ? AND signup_end_at >= ? AND end_at >= ?",
                [activity.id, lastIso, lastIso, lastIso],
              );
              let failReason = null;
              if (!user) failReason = 'login_required';
              else if (!user.phone) failReason = 'phone_required';
              else if (!eligible) failReason = 'not_in_signup_window';
              else if (await get("SELECT id FROM signup WHERE activity_id = ? AND user_id = ? AND status = 'confirmed'", [activity.id, user.id])) failReason = 'already_signed_up';
              else if ((await get("SELECT COUNT(*) AS c FROM signup WHERE activity_id = ? AND status = 'confirmed'", [activity.id])).c >= activity.quota) failReason = 'quota_full';

              if (!failReason && random.next() < 0.74) {
                try {
                  const info = await run(
                    "INSERT INTO signup(signup_no, activity_id, user_id, phone, remark, status, is_mock, created_at) VALUES (?, ?, ?, ?, ?, 'confirmed', 1, ?)",
                    [`M${activity.id}-${Date.now().toString(36)}${random.int(1000, 9999)}`, activity.id, user.id, user.phone, random.next() < 0.18 ? '希望安排试驾' : null, new Date(time).toISOString()],
                  );
                  if (info.changes) {
                    signupCount += 1;
                    addEvent('activity', 'signup_success', 'activity_detail', 0, activity.id);
                  }
                } catch (error) {
                  if (!/UNIQUE constraint failed|Duplicate entry/i.test(error.message)) throw error;
                  failReason = 'already_signed_up';
                }
              } else if (!failReason) {
                failReason = 'user_abandoned';
              }
              if (failReason) addEvent('activity', 'signup_fail', 'activity_detail', 0, activity.id);
            }
          }
        }

        if (random.next() < 0.20) addEvent('mine', 'view', 'mine', random.int(8, 60) * 1000);
        if (random.next() < 0.12) addEvent('chat', 'view', 'chat', random.int(20, 180) * 1000);

        for (const event of sessionEvents) {
          await run(
            "INSERT INTO visit_event(event_id, visitor_id, user_id, session_id, module, action, page, target_id, channel, duration_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [event.eventId, visitorId, user ? user.id : null, sessionId, event.module, event.action, event.page, event.targetId, channel, event.durationMs, event.createdAt],
          );
          eventCount += 1;
        }
      }
      console.log(`  ${day} 完成（累计事件 ${eventCount}）`);
    }
    return { eventCount, signupCount, sessionCount, createdUsers, createdActivities };
  });

  console.log('✅ 模拟数据生成完成');
  console.log(`  随机种子: ${options.seed}`);
  console.log(`  时间范围: ${days[0]} ~ ${days[days.length - 1]}（${options.days} 天）`);
  console.log(`  新增用户: ${stats.createdUsers} · 新增历史活动: ${stats.createdActivities}`);
  console.log(`  会话: ${stats.sessionCount} · 行为事件: ${stats.eventCount} · 报名: ${stats.signupCount}`);
  console.log(`  数据库驱动: ${db.DRIVER}`);
  if (db.DRIVER === 'mysql') await db.closePool();
  else db.closeDb();
}

generate().catch((error) => {
  console.error(`\n❌ ${error.message}`);
  process.exit(1);
});
