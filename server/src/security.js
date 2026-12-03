'use strict';

const { createHash } = require('node:crypto');

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
// 旧版公开示例密码的拒绝列表，与实际账号无关。
const RETIRED_DEMO_PASSWORDS = new Set([
  'ad89b64d66caa8e30e5d5ce4a9763f4ecc205814c412175f3e2c50027471426d',
  '448296e3138d4843057574ba9fbd21829f1f6d40891ce89664608ce55005a7ef',
]);

function isRetiredDemoPassword(password) {
  return RETIRED_DEMO_PASSWORDS.has(createHash('sha256').update(password).digest('hex'));
}

function isLoopbackHost(host) {
  return LOOPBACK_HOSTS.has(String(host || '').trim().toLowerCase());
}

function validateBindConfig({
  host = '127.0.0.1',
  defaultJwtSecret = false,
  jwtSecret,
  adminPassword = '',
  operatorPassword = '',
  wechatMock = false,
} = {}) {
  const errors = [];
  const warnings = [];
  const loopback = isLoopbackHost(host);

  if (loopback) {
    return { loopback, errors, warnings };
  }

  if (defaultJwtSecret || (typeof jwtSecret === 'string' && jwtSecret.trim().length < 32)) {
    errors.push('监听局域网/公网需要至少 32 字符的随机 JWT_SECRET，且不能使用示例值');
  }
  if ([adminPassword, operatorPassword].some(isRetiredDemoPassword)) {
    errors.push('后台种子密码仍是示例默认值，监听局域网/公网前必须修改 SEED_ADMIN_PASSWORD / SEED_OPERATOR_PASSWORD');
  }
  if (wechatMock) {
    warnings.push('当前 WECHAT_MOCK=true；真机授权验收前请关闭 Mock，并配置 WECHAT_APPID / WECHAT_SECRET');
  }

  return { loopback, errors, warnings };
}

module.exports = {
  isRetiredDemoPassword,
  LOOPBACK_HOSTS,
  isLoopbackHost,
  validateBindConfig,
};
