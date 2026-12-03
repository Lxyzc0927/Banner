'use strict';

const { isRetiredDemoPassword } = require('../../security');

const { CODES, errors } = require('../../errors');
const { requireAdmin } = require('../../middleware');
const {
  hashPassword,
  verifyToken,
  ROLE_LABELS,
  PERMISSION_LABELS,
  PERMISSION_PRESETS,
  SUPER_ONLY_PERMISSIONS,
  ALL_PERMISSIONS,
  permissionsForAdmin,
  roleLabelFor,
} = require('../../auth');
const { asObject, string, integer, enumValue, pagination } = require('../../validate');
const { nowIso } = require('../../time');
const { audit } = require('../../audit');
const { transactionAsync } = require('../../db');

function samePermissionSet(a, b) {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((value, index) => value === right[index]);
}

function presetKeyFor(row) {
  if (row.role === 'super_admin') return 'all';
  const permissions = permissionsForAdmin(row);
  const preset = PERMISSION_PRESETS.find(
    (item) => item.key !== 'custom' && samePermissionSet(permissions, item.permissions),
  );
  return preset ? preset.key : 'custom';
}

function adminView(row) {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    roleLabel: roleLabelFor(row),
    status: row.status,
    permissions: permissionsForAdmin(row),
    permissionPreset: presetKeyFor(row),
    lastLoginAt: row.last_login_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function activeSuperAdmins(db, excludeId = 0) {
  return (await (db
    .prepare("SELECT COUNT(*) AS c FROM admin_user WHERE role = 'super_admin' AND status = 'active' AND id <> ?")
    .get(excludeId))).c;
}

// 统一锁定账号行，串行执行删除、降级和禁用，保护最后一名启用的超管。
async function lockAdmins(db, actorId) {
  const rows = await db.prepare("SELECT * FROM admin_user ORDER BY id" + (db.__dialect === 'mysql' ? ' FOR UPDATE' : '')).all();
  const actor = rows.find((row) => row.id === actorId);
  if (!actor || actor.status !== 'active' || actor.role !== 'super_admin') {
    throw errors.forbidden('仅超级管理员可管理后台账号');
  }
  return rows;
}

function permissionMeta() {
  return {
    roles: ROLE_LABELS,
    permissions: Object.entries(PERMISSION_LABELS).map(([key, label]) => ({
      key,
      label,
      superOnly: SUPER_ONLY_PERMISSIONS.has(key),
    })),
    presets: PERMISSION_PRESETS,
  };
}

/**
 * 非 super_admin 只能拿到普通权限；admin / 完整手机号 / AI 解读为超管专属。
 * 返回 null 表示“沿用角色默认权限”，空数组表示“显式没有任何权限”。
 */
function normalizePermissions(value, role) {
  if (value === undefined) return null;
  if (!Array.isArray(value)) throw errors.badRequest('permissions 必须是数组');
  if (role === 'super_admin') return null;

  const raw = [...new Set(value.map((item) => String(item)))];
  for (const permission of raw) {
    if (!ALL_PERMISSIONS.includes(permission)) {
      throw errors.badRequest(`未知权限: ${permission}`);
    }
    if (SUPER_ONLY_PERMISSIONS.has(permission)) {
      throw errors.forbidden(`权限 ${PERMISSION_LABELS[permission]} 仅超级管理员可分配`);
    }
  }
  return ALL_PERMISSIONS.filter((permission) => raw.includes(permission));
}

function register(router) {
  router.get('/api/admin/admins', requireAdmin('admin:read'), async (ctx) => {
    const { page, pageSize, offset } = pagination(ctx.query);
    const keyword = string(ctx.query.keyword, 'keyword', { max: 50 });
    const role = enumValue(ctx.query.role, 'role', ['super_admin', 'operator'], { defaultValue: null });
    const status = enumValue(ctx.query.status, 'status', ['active', 'disabled'], { defaultValue: null });
    const where = [];
    const params = [];
    if (keyword) {
      where.push('(username LIKE ? OR display_name LIKE ?)');
      params.push(`%${keyword}%`, `%${keyword}%`);
    }
    if (role) {
      where.push('role = ?');
      params.push(role);
    }
    if (status) {
      where.push('status = ?');
      params.push(status);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (await (ctx.db.prepare(`SELECT COUNT(*) AS count FROM admin_user ${whereSql}`).get(...params))).count;
    const rows = await (ctx.db
      .prepare(`SELECT * FROM admin_user ${whereSql} ORDER BY id ASC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, offset));
    ctx.ok({ list: rows.map(adminView), total, page, pageSize, ...permissionMeta() });
  });

  router.post('/api/admin/admins', requireAdmin('admin:write'), async (ctx) => {
    const body = asObject(ctx.body || {});
    const username = string(body.username, '用户名', { required: true, min: 3, max: 40, pattern: /^[a-zA-Z0-9_.-]+$/ });
    const password = string(body.password, '密码', { required: true, min: 8, max: 128, trim: false });
    if (isRetiredDemoPassword(password)) throw errors.badRequest('请使用新的后台密码');
    const displayName = string(body.displayName, '显示名称', { required: true, min: 1, max: 40 });
    const role = enumValue(body.role, '角色', ['super_admin', 'operator'], { required: true });
    const permissions = normalizePermissions(body.permissions, role);

    const exists = await (ctx.db.prepare('SELECT id FROM admin_user WHERE username = ?').get(username));
    if (exists) throw errors.business(CODES.DUPLICATE_ACCOUNT, '用户名已存在');

    const now = nowIso();
    const info = await (ctx.db
      .prepare(
        `INSERT INTO admin_user(username, password_hash, display_name, role, permissions, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
      )
      .run(
        username,
        hashPassword(password),
        displayName,
        role,
        permissions === null ? null : JSON.stringify(permissions),
        now,
        now,
      ));
    const row = await (ctx.db.prepare('SELECT * FROM admin_user WHERE id = ?').get(Number(info.lastInsertRowid)));
    audit(ctx, 'admin.create', {
      targetType: 'admin_user',
      targetId: row.id,
      detail: { username, role, permissions: permissionsForAdmin(row) },
    });
    ctx.json({ code: 0, message: '后台账号已创建', data: adminView(row) }, 201);
  });

  router.put('/api/admin/admins/:id', requireAdmin('admin:write'), async (ctx) => {
    const id = integer(ctx.params.id, '账号 id', { required: true, min: 1 });
    const body = asObject(ctx.body || {});
    const fresh = await transactionAsync(ctx.db, async (db) => {
      await lockAdmins(db, ctx.admin.id);
      const row = await (db.prepare('SELECT * FROM admin_user WHERE id = ?').get(id));
      if (!row) throw errors.notFound('后台账号不存在');

      const displayName = body.displayName !== undefined
        ? string(body.displayName, '显示名称', { required: true, min: 1, max: 40 })
        : row.display_name;
      const role = body.role !== undefined
        ? enumValue(body.role, '角色', ['super_admin', 'operator'], { required: true })
        : row.role;
      const status = body.status !== undefined
        ? enumValue(body.status, '状态', ['active', 'disabled'], { required: true })
        : row.status;
      const permissions = body.permissions !== undefined
        ? normalizePermissions(body.permissions, role)
        : (role === 'super_admin' ? null : row.permissions);
      if (id === ctx.admin.id && status === 'disabled') throw errors.business(CODES.PROTECTED_ACCOUNT, '不能禁用当前登录账号');
      if (id === ctx.admin.id && role !== 'super_admin') throw errors.business(CODES.PROTECTED_ACCOUNT, '不能降低当前登录账号的角色');
      if (row.role === 'super_admin' && role !== 'super_admin' && await (activeSuperAdmins(db, id)) === 0) {
        throw errors.business(CODES.PROTECTED_ACCOUNT, '系统至少需要保留一名启用的超级管理员');
      }
      if (row.role === 'super_admin' && status === 'disabled' && await (activeSuperAdmins(db, id)) === 0) {
        throw errors.business(CODES.PROTECTED_ACCOUNT, '系统至少需要保留一名启用的超级管理员');
      }

      const now = nowIso();
      const storedPermissions = role === 'super_admin' || permissions === null
        ? null
        : (typeof permissions === 'string' ? permissions : JSON.stringify(permissions));
      await (db
        .prepare('UPDATE admin_user SET display_name = ?, role = ?, permissions = ?, status = ?, updated_at = ? WHERE id = ?')
        .run(
          displayName,
          role,
          storedPermissions,
          status,
          now,
          id,
        ));
      return await (db.prepare('SELECT * FROM admin_user WHERE id = ?').get(id));
    });
    audit(ctx, 'admin.update', {
      targetType: 'admin_user',
      targetId: id,
      detail: { role: fresh.role, status: fresh.status, permissions: permissionsForAdmin(fresh) },
    });
    ctx.ok(adminView(fresh));
  });


  router.delete('/api/admin/admins/:id', requireAdmin('admin:write'), async (ctx) => {
    const id = integer(ctx.params.id, '账号 id', { required: true, min: 1 });
    const body = asObject(ctx.body || {});
    const deleted = await transactionAsync(ctx.db, async (db) => {
      const rows = await lockAdmins(db, ctx.admin.id);
      const row = rows.find((item) => item.id === id);
      if (!row) throw errors.notFound('后台账号不存在');
      if (row.role === 'super_admin') {
        if (!rows.some((item) => item.id !== id && item.role === 'super_admin' && item.status === 'active')) {
          throw errors.business(CODES.PROTECTED_ACCOUNT, '系统至少需要保留一名启用的超级管理员');
        }
        if (id !== ctx.admin.id) {
          let payload;
          try { payload = verifyToken(body.confirmationToken); }
          catch { throw errors.business(CODES.PROTECTED_ACCOUNT, '请提供被删除超级管理员的有效 JWT 令牌以确认删除'); }
          if (payload.type !== 'admin' || Number(payload.sub) !== id || payload.exp <= Math.floor(Date.now() / 1000) || row.status !== 'active') {
            throw errors.business(CODES.PROTECTED_ACCOUNT, '确认令牌必须属于被删除的启用超级管理员');
          }
        }
      }
      // 保留业务记录，清空已删除账号的创建人引用。
      await db.prepare('UPDATE activity SET created_by = NULL WHERE created_by = ?').run(id);
      await db.prepare('UPDATE ai_insight SET created_by = NULL WHERE created_by = ?').run(id);
      await db.prepare('DELETE FROM admin_user WHERE id = ?').run(id);
      return row;
    });
    audit(ctx, 'admin.delete', { targetType: 'admin_user', targetId: id, detail: { username: deleted.username, role: deleted.role } });
    ctx.ok({ deleted: true, id });
  });

  router.post('/api/admin/admins/:id/reset-password', requireAdmin('admin:write'), async (ctx) => {
    const id = integer(ctx.params.id, '账号 id', { required: true, min: 1 });
    const body = asObject(ctx.body || {});
    const password = string(body.password, '新密码', { required: true, min: 8, max: 128, trim: false });
    if (isRetiredDemoPassword(password)) throw errors.badRequest('请使用新的后台密码');
    const row = await (ctx.db.prepare('SELECT id FROM admin_user WHERE id = ?').get(id));
    if (!row) throw errors.notFound('后台账号不存在');
    await (ctx.db
      .prepare('UPDATE admin_user SET password_hash = ?, updated_at = ? WHERE id = ?')
      .run(hashPassword(password), nowIso(), id));
    audit(ctx, 'admin.reset_password', { targetType: 'admin_user', targetId: id });
    ctx.ok({ reset: true });
  });
}

module.exports = { register };
