'use strict';

const { requireAdmin } = require('../../middleware');
const { transactionAsync } = require('../../db');
const { errors } = require('../../errors');
const { integer, string } = require('../../validate');
const { modules, permitted, lockModule, leaseFor, publicLease, assertLease, editLease } = require('./leases');
const { recordChange } = require('./mutations');
const { supports, snapshot, sameState, rollbackImpact, applyRollback } = require('./snapshots');

const moduleSql = `COALESCE(c.module_key, CASE
  WHEN l.action LIKE 'banner.%' OR l.action LIKE 'bike.%' OR l.action LIKE 'news.%' THEN 'content'
  WHEN l.action LIKE 'activity.%' THEN 'activity'
  WHEN l.action LIKE 'user.%' THEN 'users'
  WHEN l.action LIKE 'analytics.%' THEN 'analytics'
  WHEN l.action LIKE 'admin.%' THEN 'admins' ELSE 'other' END)`;
const source = ' FROM audit_log l LEFT JOIN admin_change c ON c.audit_id = l.id LEFT JOIN admin_user a ON a.id = l.actor_id';
const columns = `l.id, l.actor_id, l.action, l.target_type, l.target_id, l.detail, l.created_at,
  COALESCE(c.actor_name, a.display_name, a.username) AS actor_name, ${moduleSql} AS module_key,
  c.reversible, c.rollback_of,
  EXISTS (SELECT 1 FROM admin_change r WHERE r.rollback_of = l.id) AS reverted`;

function operationView(row, includeSnapshots = false) {
  return {
    id: row.id, actorId: row.actor_id, actorName: row.actor_name,
    action: row.action, target: row.target_type, targetId: row.target_id,
    createdAt: row.created_at, module: row.module_key, moduleLabel: modules[row.module_key]?.label || '其他',
    canPreview: Boolean(row.reversible && !row.reverted), reverted: Boolean(row.reverted), rollbackOf: row.rollback_of,
    result: row.action.endsWith('.failed') ? 'failed' : 'completed',
    ...(includeSnapshots ? { detail: JSON.parse(row.detail), before: JSON.parse(row.before_state), after: JSON.parse(row.after_state) } : {}),
  };
}

async function loadOperation(db, id) {
  const row = await db.prepare(`SELECT ${columns}, c.before_state, c.after_state${source} WHERE l.actor_type = 'admin' AND l.id = ?`).get(id);
  if (!row) throw errors.notFound('操作记录不存在');
  return row;
}

async function readRollback(db, row) {
  const before = JSON.parse(row.before_state);
  const after = JSON.parse(row.after_state);
  if (row.reverted) return { reason: '该操作已回退' };
  if (!row.reversible || !supports(row.target_type) || !row.target_id) {
    return { reason: JSON.parse(row.detail)?.rollbackReason || '该记录仅支持查询' };
  }
  const later = await db.prepare(`SELECT l.id FROM audit_log l JOIN admin_change c ON c.audit_id = l.id
    WHERE l.id > ? AND l.target_type = ? AND l.target_id = ? AND (c.reversible = 1 OR c.rollback_of IS NOT NULL OR l.action = 'bike.delete') LIMIT 1`)
    .get(row.id, row.target_type, row.target_id);
  const current = await snapshot(db, row.target_type, row.target_id);
  if (later || !sameState(current, after)) return { reason: '对象在此操作后已变更，请先处理较新的操作' };
  const reason = await rollbackImpact(db, row, before, after);
  return { before, after, current, reason };
}

function dayFilter(value, name) {
  const day = string(value, name, { max: 10 });
  if (day && (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day)) {
    throw errors.badRequest(`${name}须为有效日期`);
  }
  return day && new Date(`${day}T00:00:00+08:00`).getTime();
}

function register(router) {
  router.get('/api/admin/edit-leases/:module', requireAdmin(), async (ctx) => {
    const key = ctx.params.module;
    if (!permitted(ctx.admin, key)) throw errors.forbidden('没有该模块的访问权限');
    ctx.ok(publicLease(key, await leaseFor(ctx.db, key), ctx.admin));
  });
  for (const [method, mode] of [['post', 'acquire'], ['put', 'renew'], ['delete', 'release'], ['patch', 'takeover']]) {
    router[method]('/api/admin/edit-leases/:module', requireAdmin(), async (ctx) => {
      const key = ctx.params.module;
      if (mode === 'takeover' && ctx.admin.role !== 'super_admin') throw errors.forbidden('仅超级管理员可接管');
      const result = await editLease(ctx, key, mode, ctx.req.headers['x-edit-lease'], (tx, previous) => recordChange(tx, ctx, key, {
        action: 'module.takeover', targetType: 'module', detail: { previousOwnerId: previous.owner_id, previousOwnerName: previous.display_name },
      }));
      ctx.ok(result);
    });
  }

  router.get('/api/admin/operations', requireAdmin('audit:read'), async (ctx) => {
    const actor = string(ctx.query.actor, '成员', { max: 64 });
    const moduleKey = string(ctx.query.module, '模块', { max: 24 });
    const from = dayFilter(ctx.query.from, '开始日期');
    const to = dayFilter(ctx.query.to, '结束日期');
    if (from && to && from > to) throw errors.badRequest('结束日期不能早于开始日期');
    const page = integer(ctx.query.page, '页码', { min: 1, max: 10000 }) || 1;
    const filters = ["l.actor_type = 'admin'"];
    const values = [];
    if (actor) {
      filters.push(`(COALESCE(c.actor_name, a.display_name, '') LIKE ? OR a.username LIKE ? OR ${ctx.db.__dialect === 'mysql' ? 'CAST(l.actor_id AS CHAR)' : 'CAST(l.actor_id AS TEXT)'} = ?)`);
      values.push(`%${actor}%`, `%${actor}%`, actor);
    }
    if (moduleKey) { filters.push(`${moduleSql} = ?`); values.push(moduleKey); }
    if (from) { filters.push('l.created_at >= ?'); values.push(new Date(from).toISOString()); }
    if (to) { filters.push('l.created_at < ?'); values.push(new Date(to + 86400000).toISOString()); }
    const where = ' WHERE ' + filters.join(' AND ');
    const total = await ctx.db.prepare('SELECT COUNT(*) AS total' + source + where).get(...values);
    const rows = await ctx.db.prepare(`SELECT ${columns}${source}${where} ORDER BY l.id DESC LIMIT 20 OFFSET ?`).all(...values, (page - 1) * 20);
    ctx.ok({ list: rows.map((row) => operationView(row)), total: Number(total.total), page, pageSize: 20 });
  });

  router.get('/api/admin/operations/:id', requireAdmin('audit:read'), async (ctx) => {
    const id = integer(ctx.params.id, '操作记录', { required: true, min: 1 });
    const initial = await loadOperation(ctx.db, id);
    const operation = await transactionAsync(ctx.db, async (tx) => {
      if (initial.reversible) await lockModule(tx, initial.module_key);
      const fresh = await loadOperation(tx, id);
      const { reason } = await readRollback(tx, fresh);
      return { ...operationView(fresh, true), rollbackReason: reason };
    });
    ctx.ok(operation);
  });

  router.post('/api/admin/operations/:id/rollback', requireAdmin('audit:read'), async (ctx) => {
    const id = integer(ctx.params.id, '操作记录', { required: true, min: 1 });
    const initial = await loadOperation(ctx.db, id);
    if (!initial.reversible) throw errors.conflict('该记录仅支持查询');
    const auditId = await transactionAsync(ctx.db, async (tx) => {
      const lease = await lockModule(tx, initial.module_key);
      const admin = await tx.prepare('SELECT * FROM admin_user WHERE id = ?').get(ctx.admin.id);
      if (!admin || admin.status !== 'active' || admin.role !== 'super_admin') throw errors.forbidden('仅超级管理员可回退');
      ctx.admin = admin;
      assertLease(ctx, initial.module_key, lease);
      const row = await loadOperation(tx, id);
      const { before, current, reason } = await readRollback(tx, row);
      if (reason) throw errors.conflict(reason);
      await applyRollback(tx, row.target_type, row.target_id, before, current);
      const restored = await snapshot(tx, row.target_type, row.target_id);
      return recordChange(tx, ctx, row.module_key, {
        action: 'operation.rollback', targetType: row.target_type, targetId: row.target_id, detail: { originalAuditId: id },
      }, { before: current, after: restored, rollbackOf: id });
    });
    ctx.ok({ auditId }, '已回退');
  });
}

module.exports = { register };
