'use strict';

const { randomUUID } = require('node:crypto');
const { adminHasPermission } = require('../../auth');
const { transactionAsync } = require('../../db');
const { errors } = require('../../errors');

const LEASE_MS = 120_000;
const modules = {
  content: { label: '内容管理', view: ['content:manage'], edit: ['content:manage'] },
  activity: { label: '活动管理', view: ['activity:read'], edit: ['activity:write', 'activity:publish'] },
  users: { label: '用户管理', view: ['user:read'], edit: ['user:write'] },
  admins: { label: '后台账号', view: ['admin:read'], edit: ['admin:write'] },
  analytics: { label: '数据分析', view: ['analytics:read'], edit: ['analytics:interpret'] },
};

const resources = {
  banners: { module: 'content', target: 'banner' },
  news: { module: 'content', target: 'news' },
  bikes: { module: 'content', target: 'bike' },
  activities: { module: 'activity', target: 'activity' },
  users: { module: 'users', target: 'c_user' },
  admins: { module: 'admins', target: 'admin_user' },
  analytics: { module: 'analytics', target: 'ai_insight' },
};

function mutationFor(ctx) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(ctx.method)) return null;
  if (/^\/api\/upload\/?$/.test(ctx.path)) return { module: 'content' };
  const match = /^\/api\/admin\/([^/]+)/.exec(ctx.path);
  return match && Object.hasOwn(resources, match[1]) ? resources[match[1]] : null;
}

function permitted(admin, key, edit = false) {
  const info = Object.hasOwn(modules, key) && modules[key];
  return Boolean(info && [...info.edit, ...(edit ? [] : info.view)].some((p) => adminHasPermission(admin, p)));
}

const lockClause = (db) => db.__dialect === 'mysql' ? ' FOR UPDATE' : '';

async function lockModule(db, key) {
  const statement = db.__dialect === 'mysql'
    ? 'INSERT INTO admin_edit_lease(module_key) VALUES (?) ON DUPLICATE KEY UPDATE module_key = module_key'
    : 'INSERT OR IGNORE INTO admin_edit_lease(module_key) VALUES (?)';
  await db.prepare(statement).run(key);
  return leaseFor(db, key);
}

async function leaseFor(db, key) {
  const row = await db.prepare(`SELECT l.*, a.display_name, a.role, a.status, a.permissions
    FROM admin_edit_lease l LEFT JOIN admin_user a ON a.id = l.owner_id
    WHERE l.module_key = ?`).get(key);
  return row?.status === 'active' && row.expires_at > Date.now() && permitted(row, key, true) ? row : null;
}

function publicLease(key, lease, admin) {
  return {
    module: key,
    label: modules[key].label,
    ownerId: lease?.owner_id ?? null,
    ownerName: lease?.display_name ?? null,
    expiresAt: lease?.expires_at ?? null,
    canTakeOver: Boolean(lease && lease.role !== 'super_admin' && admin.role === 'super_admin'),
  };
}

function occupied(key, lease, admin) {
  const message = lease ? `该模块由 ${lease.display_name} 占用` : '编辑占用已失效，请重新打开表单';
  return errors.conflict(message, { editLease: publicLease(key, lease, admin) });
}

function assertLease(ctx, key, lease) {
  const supplied = ctx.req.headers['x-edit-lease'];
  if (supplied || lease) {
    if (!lease || lease.owner_id !== ctx.admin.id || lease.lease_token !== supplied) {
      throw occupied(key, lease, ctx.admin);
    }
  }
}

async function setLease(db, key, admin, token, expiresAt) {
  await db.prepare('UPDATE admin_edit_lease SET owner_id = ?, lease_token = ?, expires_at = ? WHERE module_key = ?')
    .run(admin?.id ?? null, token, expiresAt, key);
}

async function editLease(ctx, key, mode, token, recordTakeover) {
  if (!permitted(ctx.admin, key, mode !== 'release')) throw errors.forbidden('没有该模块的编辑权限');
  return transactionAsync(ctx.db, async (tx) => {
    const lease = await lockModule(tx, key);
    if (mode === 'release') {
      if (lease?.owner_id === ctx.admin.id && lease.lease_token === token) {
        await setLease(tx, key, null, null, null);
      }
      return null;
    }
    if (mode === 'renew') {
      if (!lease || lease.owner_id !== ctx.admin.id || lease.lease_token !== token) throw occupied(key, lease, ctx.admin);
    } else if (lease) {
      if (mode !== 'takeover' || !publicLease(key, lease, ctx.admin).canTakeOver) throw occupied(key, lease, ctx.admin);
      await recordTakeover(tx, lease);
    }
    const leaseToken = mode === 'renew' ? token : randomUUID();
    const expiresAt = Date.now() + LEASE_MS;
    await setLease(tx, key, ctx.admin, leaseToken, expiresAt);
    return { ...publicLease(key, { owner_id: ctx.admin.id, display_name: ctx.admin.display_name, role: ctx.admin.role, expires_at: expiresAt }, ctx.admin), token: leaseToken };
  });
}

module.exports = { modules, mutationFor, permitted, lockClause, lockModule, leaseFor, publicLease, assertLease, editLease };
