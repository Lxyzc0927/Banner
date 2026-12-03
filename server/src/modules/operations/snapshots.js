'use strict';

const { nowIso } = require('../../time');
const { errors } = require('../../errors');
const { lockClause } = require('./leases');

// 白名单限制快照字段与允许恢复的表，用户快照仅记录启禁用状态。
const fields = {
  banner: 'title image link_type link_url sort status created_at',
  news: 'title summary content cover date status sort created_at',
  bike: 'name category cc tier tags price specs intro cover status sort created_at',
  activity: 'title subtitle cover description location start_at end_at signup_start_at signup_end_at quota status version created_by created_at updated_at',
  c_user: 'status disabled_reason disabled_at',
};
const imageFields = 'id bike_id url type sort created_at'.split(' ');
const quote = (column) => '`' + column + '`';

function supports(target) {
  return Object.hasOwn(fields, target);
}

async function snapshot(db, target, id) {
  if (!supports(target) || !id) return null;
  const columns = fields[target].split(' ').map(quote).join(', ');
  const row = await db.prepare(`SELECT ${columns} FROM ${target} WHERE id = ?` + lockClause(db)).get(id);
  if (!row) return null;
  const images = target === 'bike' ? await db.prepare(`SELECT ${imageFields.map(quote).join(', ')} FROM bike_image WHERE bike_id = ? ORDER BY sort, id` + lockClause(db)).all(id) : null;
  return { row, ...(images ? { images } : {}) };
}

async function referenceExists(db, table, column, id, condition = '') {
  const suffix = ` WHERE ${column} = ? ${condition} LIMIT 1` + lockClause(db);
  return Boolean(await db.prepare(`SELECT id FROM ${table}` + suffix).get(id));
}

async function deletedBikeWouldLoseFavorites(db, target, method, id) {
  return target === 'bike' && method === 'DELETE' && id && await referenceExists(db, 'favorite', 'bike_id', id);
}

async function rollbackImpact(db, entry, before, after) {
  const id = entry.target_id;
  const target = entry.target_type;
  if (!before) {
    if (target === 'activity' && await referenceExists(db, 'signup', 'activity_id', id)) return '活动已有报名记录';
    if (target === 'bike' && await referenceExists(db, 'favorite', 'bike_id', id)) return '已有用户收藏该车型';
    if (['activity', 'bike', 'news'].includes(target)) {
      const linked = await db.prepare('SELECT id FROM banner WHERE link_type = ? AND link_url = ? LIMIT 1' + lockClause(db)).get(target, String(id));
      if (linked) return '仍有轮播图链接到该记录';
    }
  }
  if (target === 'activity' && before && after) {
    const protectedFields = ['status', 'start_at', 'end_at', 'signup_start_at', 'signup_end_at'];
    const affectsExisting = protectedFields.some((name) => before.row[name] !== after.row[name]);
    if (affectsExisting || before.row.quota < after.row.quota) {
      const signups = await db.prepare("SELECT id FROM signup WHERE activity_id = ? AND status = 'confirmed'" + lockClause(db)).all(id);
      if (signups.length && (affectsExisting || signups.length > before.row.quota)) return '回退会影响已确认的活动报名';
    }
  }
  if (target === 'activity' && before?.row.created_by) {
    const creator = await db.prepare('SELECT id FROM admin_user WHERE id = ?').get(before.row.created_by);
    if (!creator) return '活动原关联的后台账号已删除';
  }
  return null;
}

function sameState(a, b) {
  if (!a || !b) return a === b;
  return Object.keys(a.row).every((column) => a.row[column] === b.row[column])
    && JSON.stringify(a.images) === JSON.stringify(b.images);
}

async function insertRow(db, table, columns, row) {
  await db.prepare(`INSERT INTO ${table} (${columns.map(quote).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    .run(...columns.map((column) => row[column]));
}

async function applyRollback(db, target, id, before, current) {
  if (!supports(target)) throw errors.badRequest('该对象不支持回退');
  if (!before) {
    await db.prepare(`DELETE FROM ${target} WHERE id = ?`).run(id);
    return;
  }
  const columns = fields[target].split(' ');
  const row = { ...before.row, id };
  if (target === 'activity') {
    row.version = Number(current?.row.version ?? row.version) + 1;
    row.updated_at = nowIso();
  }
  if (target === 'c_user') {
    columns.push('updated_at');
    row.updated_at = nowIso();
  }
  if (current) {
    await db.prepare(`UPDATE ${target} SET ${columns.map((c) => `${quote(c)} = ?`).join(', ')} WHERE id = ?`)
      .run(...columns.map((c) => row[c]), id);
  } else {
    await insertRow(db, target, ['id', ...columns], row);
  }
  if (target === 'bike') {
    await db.prepare('DELETE FROM bike_image WHERE bike_id = ?').run(id);
    for (const image of before.images) await insertRow(db, 'bike_image', imageFields, image);
  }
}

module.exports = { supports, snapshot, sameState, deletedBikeWouldLoseFavorites, rollbackImpact, applyRollback };
