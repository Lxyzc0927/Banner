'use strict';

const crypto = require('node:crypto');
const { config } = require('./config');
const { errors } = require('./errors');

const ALL_PERMISSIONS = [
  'analytics:read',
  'analytics:interpret',
  'content:manage',
  'activity:read',
  'activity:write',
  'activity:publish',
  'activity:export_masked',
  'activity:export',
  'user:read',
  'user:write',
  'admin:read',
  'admin:write',
  'audit:read',
];

const PERMISSION_LABELS = {
  'analytics:read': '数据看板',
  'analytics:interpret': 'AI 分析解读',
  'content:manage': '管理首页内容、车型及上传图片',
  'activity:read': '查看活动',
  'activity:write': '新建 / 编辑活动',
  'activity:publish': '发布 / 下架活动',
  'activity:export_masked': '导出脱敏名单',
  'activity:export': '导出完整手机号',
  'user:read': '查看用户',
  'user:write': '启用 / 禁用用户',
  'admin:read': '查看后台账号',
  'admin:write': '管理后台账号',
  'audit:read': '查看审计日志',
};

// 这些权限只给超级管理员，避免运营账号给自己扩权。
const SUPER_ONLY_PERMISSIONS = new Set([
  'admin:read',
  'admin:write',
  'activity:export',
  'analytics:interpret',
  'audit:read',
]);

const DASHBOARD_PERMISSIONS = ['analytics:read'];
const CONTENT_PERMISSIONS = ['content:manage'];
const ACTIVITY_PERMISSIONS = ['activity:read', 'activity:write', 'activity:publish', 'activity:export_masked'];
const USER_PERMISSIONS = ['user:read', 'user:write'];
const ACTIVITY_USER_PERMISSIONS = [
  'activity:read',
  'activity:write',
  'activity:publish',
  'activity:export_masked',
  'user:read',
  'user:write',
];
const OPERATOR_PERMISSIONS = [...DASHBOARD_PERMISSIONS, ...ACTIVITY_USER_PERMISSIONS, 'content:manage'];

const ROLE_PERMISSIONS = {
  super_admin: new Set(ALL_PERMISSIONS),
  operator: new Set(OPERATOR_PERMISSIONS),
};

const ROLE_LABELS = {
  super_admin: '超级管理员',
  operator: '运营管理员',
};

const PERMISSION_PRESETS = [
  {
    key: 'content',
    label: '内容管理员',
    description: '仅管理首页内容、Banner 和车型',
    permissions: CONTENT_PERMISSIONS,
  },
  {
    key: 'activity',
    label: '活动管理员',
    description: '管理活动、发布状态与脱敏名单',
    permissions: ACTIVITY_PERMISSIONS,
  },
  {
    key: 'users',
    label: '用户管理员',
    description: '仅查询、查看记录及维护 C 端用户状态',
    permissions: USER_PERMISSIONS,
  },
  {
    key: 'analytics',
    label: '数据管理员',
    description: '只看访问趋势、模块热度和转化漏斗',
    permissions: DASHBOARD_PERMISSIONS,
  },
  {
    key: 'dashboard',
    label: '数据看板',
    description: '只看访问趋势、模块热度和转化漏斗',
    permissions: DASHBOARD_PERMISSIONS,
  },
  {
    key: 'activity_user',
    label: '活动 / 用户管理',
    description: '发布活动、查看报名、管理 C 端用户',
    permissions: ACTIVITY_USER_PERMISSIONS,
  },
  {
    key: 'operator',
    label: '运营管理员',
    description: '活动、用户、内容和数据看板',
    permissions: OPERATOR_PERMISSIONS,
  },
  {
    key: 'custom',
    label: '自定义权限',
    description: '手动勾选权限项',
    permissions: [],
  },
];

function hasPermission(role, permission) {
  return Boolean(ROLE_PERMISSIONS[role]?.has(permission));
}

function parseStoredPermissions(value) {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function permissionsForAdmin(admin) {
  if (!admin) return [];
  if (admin.role === 'super_admin') return [...ALL_PERMISSIONS];
  if (admin.permissions == null) return [...(ROLE_PERMISSIONS[admin.role] || [])];
  const stored = parseStoredPermissions(admin.permissions) || [];
  return ALL_PERMISSIONS.filter((permission) => stored.includes(permission) && !SUPER_ONLY_PERMISSIONS.has(permission));
}

function adminHasPermission(admin, permission) {
  return permissionsForAdmin(admin).includes(permission);
}

function samePermissionSet(a, b) {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((value, index) => value === right[index]);
}

function roleLabelFor(admin) {
  if (!admin) return '';
  if (admin.role === 'super_admin') return ROLE_LABELS.super_admin;
  const permissions = permissionsForAdmin(admin);
  if (!permissions.length) return '无权限';
  if (samePermissionSet(permissions, DASHBOARD_PERMISSIONS)) return '数据看板';
  if (samePermissionSet(permissions, ACTIVITY_USER_PERMISSIONS)) return '活动 / 用户管理员';
  if (samePermissionSet(permissions, OPERATOR_PERMISSIONS)) return ROLE_LABELS.operator;
  const preset = PERMISSION_PRESETS.find((item) => item.key !== 'custom' && samePermissionSet(permissions, item.permissions));
  if (preset) return preset.label;
  return '自定义权限';
}

function base64url(input) {
  return Buffer.from(input).toString('base64url');
}

function parseTtl(ttl) {
  if (typeof ttl === 'number') return ttl;
  const match = /^(\d+)([smhd])$/.exec(String(ttl).trim());
  if (!match) throw new Error(`非法 TTL: ${ttl}`);
  const value = Number(match[1]);
  const unit = { s: 1, m: 60, h: 3600, d: 86400 }[match[2]];
  return value * unit;
}

function signToken(payload, ttl) {
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const body = base64url(JSON.stringify({ ...payload, iat: now, exp: now + parseTtl(ttl) }));
  const signature = crypto
    .createHmac('sha256', config.jwt.secret)
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${signature}`;
}

function verifyToken(token) {
  if (typeof token !== 'string') throw errors.unauthorized('请先登录');
  const parts = token.split('.');
  if (parts.length !== 3) throw errors.unauthorized('登录凭证格式错误');
  const [header, body, signature] = parts;
  const expected = crypto
    .createHmac('sha256', config.jwt.secret)
    .update(`${header}.${body}`)
    .digest('base64url');
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (actualBuffer.length !== expectedBuffer.length || !crypto.timingSafeEqual(actualBuffer, expectedBuffer)) {
    throw errors.unauthorized('登录已失效，请重新登录');
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    throw errors.unauthorized('登录凭证无效');
  }
  const now = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp < now) throw errors.unauthorized('登录已过期，请重新登录');
  return payload;
}

function parseBearer(req) {
  const raw = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(raw.trim());
  return match ? match[1] : null;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const N = 16384;
  const r = 8;
  const p = 1;
  const hash = crypto.scryptSync(password, salt, 64, { N, r, p }).toString('hex');
  return `scrypt$${N}$${r}$${p}$${salt}$${hash}`;
}

function verifyPassword(password, stored) {
  try {
    const [algo, n, r, p, salt, hash] = String(stored).split('$');
    if (algo !== 'scrypt') return false;
    const expected = Buffer.from(hash, 'hex');
    const actual = crypto.scryptSync(password, salt, expected.length, {
      N: Number(n),
      r: Number(r),
      p: Number(p),
    });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function randomId(prefix = '') {
  return `${prefix}${crypto.randomBytes(12).toString('hex')}`;
}

function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

module.exports = {
  ALL_PERMISSIONS,
  PERMISSION_LABELS,
  PERMISSION_PRESETS,
  SUPER_ONLY_PERMISSIONS,
  ROLE_PERMISSIONS,
  ROLE_LABELS,
  hasPermission,
  permissionsForAdmin,
  adminHasPermission,
  roleLabelFor,
  parseStoredPermissions,
  signToken,
  verifyToken,
  parseBearer,
  hashPassword,
  verifyPassword,
  randomId,
  sha256,
  parseTtl,
};
