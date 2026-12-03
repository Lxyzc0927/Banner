'use strict';

const { nowIso } = require('./time');

function writeAudit(db, ctx, action, { targetType = null, targetId = null, detail = null } = {}) {
  const actorType = ctx.admin ? 'admin' : ctx.user ? 'user' : 'anonymous';
  const actorId = ctx.admin?.id ?? ctx.user?.id ?? null;
  return db.prepare(
    `INSERT INTO audit_log(actor_type, actor_id, action, target_type, target_id, detail, ip, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(actorType, actorId, action, targetType, targetId, detail === null ? null : JSON.stringify(detail), ctx.ip || null, nowIso());
}

/** 编辑操作的审计由业务事务提交，其他已有调用保留异步审计。 */
function audit(ctx, action, options = {}) {
  if (ctx.auditEvents) {
    ctx.auditEvents.push({ action, ...options });
    return;
  }
  try {
    Promise.resolve(writeAudit(ctx.db, ctx, action, options)).catch((error) => console.warn('[audit] failed:', error.message));
  } catch (error) {
    console.warn('[audit] failed:', error.message);
  }
}

module.exports = { audit, writeAudit };
