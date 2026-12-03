'use strict';

const { writeAudit } = require('../../audit');
const { transactionAsync } = require('../../db');
const { adminHasPermission } = require('../../auth');
const { errors } = require('../../errors');
const { mutationFor, lockModule, assertLease } = require('./leases');
const { supports, snapshot, deletedBikeWouldLoseFavorites } = require('./snapshots');

async function recordChange(db, ctx, moduleKey, event, { before = null, after = null, reversible = false, rollbackOf = null } = {}) {
  const log = await writeAudit(db, ctx, event.action, event);
  await db.prepare(`INSERT INTO admin_change(audit_id, module_key, actor_name, before_state, after_state, reversible, rollback_of)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(log.insertId, moduleKey, ctx.admin.display_name || ctx.admin.username,
    before && JSON.stringify(before), after && JSON.stringify(after), Number(reversible), rollbackOf);
  return log.insertId;
}

async function guardMutation(ctx, permission, next) {
  const mutation = mutationFor(ctx);
  if (!mutation) return next();
  const db = ctx.db;
  const json = ctx.json;
  const requestedId = Number(ctx.params.id);
  const id = Number.isSafeInteger(requestedId) && requestedId > 0 ? requestedId : null;
  // 先读取网络上传流，再进入模块事务，避免慢速上传阻塞接管。
  const upload = ctx.readUpload ? await ctx.readUpload() : null;
  if (upload) ctx.readUpload = async () => upload;
  let response;
  let passedLease = false;
  try {
    await transactionAsync(db, async (tx) => {
      const lease = await lockModule(tx, mutation.module);
      const admin = await tx.prepare('SELECT * FROM admin_user WHERE id = ?').get(ctx.admin.id);
      if (!admin || admin.status !== 'active' || !adminHasPermission(admin, permission)) throw errors.forbidden('没有该操作权限');
      ctx.admin = admin;
      assertLease(ctx, mutation.module, lease);
      passedLease = true;
      const before = await snapshot(tx, mutation.target, id);
      const cascade = await deletedBikeWouldLoseFavorites(tx, mutation.target, ctx.method, id);
      ctx.db = tx;
      ctx.json = (...args) => { response = args; };
      ctx.auditEvents = [];
      await next();
      if (!ctx.auditEvents.length && (mutation.target === 'admin_user' || !mutation.target)) {
        ctx.auditEvents.push({ action: mutation.target ? 'admin.change' : 'content.upload', targetType: mutation.target, targetId: id });
      }
      for (const event of ctx.auditEvents) {
        const tracked = event.targetType === mutation.target && supports(mutation.target)
          && (event.targetId === id || (!id && ctx.method === 'POST' && event.action.endsWith('.create')));
        const after = tracked ? await snapshot(tx, event.targetType, event.targetId) : null;
        const reason = cascade ? { ...(event.detail || {}), rollbackReason: '删除时已有用户收藏，回退无法恢复关联记录' } : event.detail;
        await recordChange(tx, ctx, mutation.module, { ...event, detail: reason }, {
          before: tracked ? before : null,
          after,
          reversible: tracked && !cascade && Boolean(before || after),
        });
      }
    });
  } catch (error) {
    // 业务事务失败后另记结果，避免把表单值、令牌或数据库错误写入审计。
    if (passedLease) {
      try {
        await transactionAsync(db, (tx) => recordChange(tx, ctx, mutation.module, {
          action: `${mutation.target ?? 'content'}.failed`, targetType: mutation.target, targetId: id,
          detail: { method: ctx.method, code: error.code && Number.isInteger(error.code) ? error.code : 500 },
        }));
      } catch (auditError) {
        console.warn('[audit] failed:', auditError.message);
      }
    }
    throw error;
  } finally {
    ctx.db = db;
    ctx.json = json;
    delete ctx.auditEvents;
  }
  if (response) json(...response);
}

module.exports = { recordChange, guardMutation };
