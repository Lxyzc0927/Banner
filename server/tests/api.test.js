'use strict';

process.env.NODE_ENV = 'test';
const { randomBytes } = require('node:crypto');
const fixtureAdminPassword = randomBytes(16).toString('hex');
const fixtureOperatorPassword = randomBytes(16).toString('hex');
process.env.JWT_SECRET = randomBytes(32).toString('hex');
process.env.WECHAT_MOCK = 'true';
process.env.LLM_API_KEY = '';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { spawnSync } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { createRequire } = require('node:module');
const vm = require('node:vm');
const { tmpdir } = require('node:os');
const path = require('node:path');

const { openDatabase, createAsyncDbHandle } = require('./sqlite-fixture');
const { createApp } = require('../src/app');
const { hashPassword, signToken } = require('../src/auth');
const { nowIso, addDays, localDay } = require('../src/time');
const { funnel } = require('../src/modules/analytics/service');
const { validateBindConfig } = require('../src/security');

let db;
let server;
let baseUrl;
let superToken;
let operatorToken;
let uploadDir;

function iso(offsetMs) {
  return new Date(Date.now() + offsetMs).toISOString();
}


function insertAdmin(username, password, role) {
  const now = nowIso();
  return Number(
    db
      .prepare(
        `INSERT INTO admin_user(username, password_hash, display_name, role, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'active', ?, ?)`,
      )
      .run(username, hashPassword(password), username, role, now, now).lastInsertRowid,
  );
}

function insertUser(index, { phone = null, status = 'active' } = {}) {
  const now = nowIso();
  return Number(
    db
      .prepare(
        `INSERT INTO c_user(openid, nickname, phone, status, disabled_reason, disabled_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        `mock_test_u${index}`,
        `测试用户${index}`,
        phone,
        status,
        status === 'disabled' ? '测试禁用' : null,
        status === 'disabled' ? now : null,
        now,
        now,
      ).lastInsertRowid,
  );
}

function insertActivity({
  title,
  quota = 10,
  status = 'published',
  signupStart = iso(-3600_000),
  signupEnd = iso(3600_000),
  startAt = iso(86_400_000),
  endAt = iso(2 * 86_400_000),
} = {}) {
  const now = nowIso();
  return Number(
    db
      .prepare(
        `INSERT INTO activity(title, subtitle, cover, description, location,
                              start_at, end_at, signup_start_at, signup_end_at,
                              quota, status, version, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)`,
      )
      .run(
        title,
        '测试副标题',
        '/admin/assets/cover-gs.svg',
        '测试活动详情',
        '测试地点',
        startAt,
        endAt,
        signupStart,
        signupEnd,
        quota,
        status,
        now,
        now,
      ).lastInsertRowid,
  );
}

async function api(path, { method = 'GET', token = null, body = undefined, headers = {} } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const buffer = Buffer.from(await response.clone().arrayBuffer());
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // CSV/plain text
  }
  return { status: response.status, headers: response.headers, text, buffer, body: json };
}

function loginUser(code) {
  return api('/api/auth/wechat/login', { method: 'POST', body: { code } });
}

function loginUserWithPhone(code, phone) {
  return api('/api/auth/wechat/login', { method: 'POST', body: { code, phoneCode: `mock:${phone}` } });
}

before(async () => {
  db = openDatabase(':memory:');
  insertAdmin('superadmin', fixtureAdminPassword, 'super_admin');
  insertAdmin('operator', fixtureOperatorPassword, 'operator');

  for (let i = 1; i <= 10; i += 1) insertUser(i, { phone: `1360000${String(i).padStart(4, '0')}` });
  insertUser(11, { phone: '13600000011', status: 'disabled' });
  insertUser(12, { phone: null });

  uploadDir = mkdtempSync(path.join(tmpdir(), 'banner-upload-test-'));
  const app = createApp({ db: createAsyncDbHandle(db), uploadDir });
  server = http.createServer((req, res) => app.handle(req, res));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const superLogin = await api('/api/auth/admin/login', {
    method: 'POST',
    body: { username: 'superadmin', password: fixtureAdminPassword },
  });
  assert.equal(superLogin.body.code, 0);
  superToken = superLogin.body.data.token;
  const operatorLogin = await api('/api/auth/admin/login', {
    method: 'POST',
    body: { username: 'operator', password: fixtureOperatorPassword },
  });
  assert.equal(operatorLogin.body.code, 0);
  operatorToken = operatorLogin.body.data.token;
});

after(async () => {
  if (server) {
    server.close();
    await once(server, 'close');
  }
  if (db) db.close();
  if (uploadDir) rmSync(uploadDir, { recursive: true, force: true });
});

describe('基础与后台账号', () => {
  test('health 与 meta 可访问', async () => {
    const health = await api('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.body.code, 0);
    assert.equal(health.body.data.status, 'ok');
    const meta = await api('/api/meta');
    assert.equal(meta.body.code, 0);
    assert.equal(meta.body.data.version, require('../../package.json').version);
    assert.ok(meta.body.data.modules.includes('activities'));
  });

  test('唯一后台入口从顶层 admin 提供页面、模块脚本、字体与默认封面', async () => {
    const page = await api('/admin/');
    assert.equal(page.status, 200);
    assert.match(page.text, /摩托销售管理后台/);
    assert.doesNotMatch(page.text, /实训|第十组|v2\.0/);
    assert.match(page.text, /js\/modules\/users\.js/);
    assert.match(page.text, /js\/modules\/admins\.js/);
    assert.match(page.text, /js\/modules\/activities\.js/);
    assert.equal((await api('/admin/css/style.css')).status, 200);
    assert.equal((await api('/admin/js/modules/products.js')).status, 200);
    assert.equal((await api('/admin/js/modules/activities.js')).status, 200);
    assert.equal((await api('/admin/fonts/archivo-latin.woff2')).status, 200);
    assert.equal((await api('/admin/assets/cover-gs.svg')).status, 200);
  });

  test('统一弹窗遮罩接收指针事件，不让关闭点击穿透到底层页面', () => {
    const styles = readFileSync(path.resolve(__dirname, '../../admin/css/style.css'), 'utf8');
    const backdropRule = styles.match(/\.modal-backdrop\s*\{([^}]+)\}/);
    assert.ok(backdropRule, '统一弹窗应定义遮罩样式');
    assert.match(backdropRule[1], /pointer-events\s*:\s*auto/);
    assert.match(styles, /#modal-root\s*\{[^}]*pointer-events\s*:\s*none/s);
  });

  test('非本机监听必须配置随机签名密钥', () => {
    const unsafe = validateBindConfig({
      host: '0.0.0.0',
      defaultJwtSecret: true,
      adminPassword: fixtureAdminPassword,
      operatorPassword: fixtureOperatorPassword,
      wechatMock: true,
    });
    assert.equal(unsafe.loopback, false);
    assert.ok(unsafe.errors.some((item) => item.includes('JWT_SECRET')));
    assert.ok(unsafe.warnings.some((item) => item.includes('WECHAT_MOCK')));

    const local = validateBindConfig({
      host: '127.0.0.1',
      defaultJwtSecret: true,
      adminPassword: fixtureAdminPassword,
      operatorPassword: fixtureOperatorPassword,
      wechatMock: true,
    });
    assert.equal(local.errors.length, 0);
  });

  test('生产数据库驱动固定为 MySQL', () => {
    const database = require('../src/db');
    assert.equal(database.DRIVER, 'mysql');
    assert.equal(database.openDatabase, undefined);
    assert.equal(database.mysqlConfig.database, require('../src/config').config.db.name);
  });

  test('后台登录：错误密码返回 1001，正确密码返回 token', async () => {
    const wrong = await api('/api/auth/admin/login', {
      method: 'POST',
      body: { username: 'superadmin', password: 'wrong-password' },
    });
    assert.equal(wrong.body.code, 1001);
    const ok = await api('/api/auth/admin/login', {
      method: 'POST',
      body: { username: 'superadmin', password: fixtureAdminPassword },
    });
    assert.equal(ok.body.code, 0);
    assert.ok(ok.body.data.token);
    assert.equal(ok.body.data.admin.role, 'super_admin');
  });

  for (const origin of ['https://banner.example', 'https://49.233.35.73']) {
    test(`公网后台 ${origin} 默认使用同源真实接口，拒绝跨源公网地址`, () => {
      const location = new URL(origin + '/admin/');
      const values = new Map();
      const context = vm.createContext({
        location, URL, URLSearchParams,
        localStorage: {
          getItem: key => values.get(key) ?? null,
          setItem: (key, value) => values.set(key, String(value)),
          removeItem: key => values.delete(key),
        },
      });
      runFrontend('admin/js/api.js', context);
      runFrontend('admin/js/bridge.js', context);
      vm.runInContext('Bridge.applyConfig()', context);
      assert.equal(vm.runInContext('API_CONFIG.USE_MOCK', context), false);
      assert.equal(vm.runInContext('API_CONFIG.baseURL', context), location.origin);
      assert.equal(vm.runInContext('isTrustedApiBase(location.origin)', context), true);
      assert.equal(vm.runInContext("isTrustedApiBase('https://banner.example:8443')", context), false);
      assert.equal(vm.runInContext("isTrustedApiBase('https://other.example')", context), false);
      assert.equal(vm.runInContext("isTrustedApiBase('http://192.168.1.2:3000')", context), true);
      location.search = '?real=0';
      vm.runInContext('Bridge.applyConfig()', context);
      assert.equal(vm.runInContext('API_CONFIG.USE_MOCK', context), true);
    });
  }

  test('前端 JWT 登录会验证后台身份并写入相同权限会话', async () => {
    const values = new Map();
    let requestOptions;
    const context = vm.createContext({
      localStorage: {
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, String(value)),
        removeItem: (key) => values.delete(key),
      },
      fetch: async (url, options) => {
        requestOptions = { url, options };
        return {
          ok: true,
          status: 200,
          json: async () => ({ code: 0, data: { admin: { id: 7, username: 'qa', role: 'operator', permissions: ['user:read'] } } }),
        };
      },
      AbortSignal,
      FormData,
      Blob,
      URL,
      URLSearchParams,
      document: { querySelector: () => null, createElement: () => ({}) },
      setTimeout,
    });
    runFrontend('admin/js/api.js', context);
    const result = JSON.parse(JSON.stringify(await vm.runInContext("Api.loginWithToken('test.jwt.value')", context)));
    assert.equal(requestOptions.url, 'http://127.0.0.1:3000/api/auth/admin/me');
    assert.equal(requestOptions.options.headers.Authorization, 'Bearer test.jwt.value');
    assert.equal(result.admin.username, 'qa');
    assert.deepEqual(JSON.parse(values.get('admin_session')), {
      token: 'test.jwt.value', role: 'operator', permissions: ['user:read'], owner: 0,
    });
  });

  test('至少两种角色：operator 不能管理后台账号', async () => {
    const denied = await api('/api/admin/admins', { token: operatorToken });
    assert.equal(denied.status, 403);
    assert.equal(denied.body.code, 403);
    const allowed = await api('/api/admin/admins', { token: superToken });
    assert.equal(allowed.body.code, 0);
    assert.equal(allowed.body.data.total, 2);
  });

  test('超级管理员可创建运营账号，用户名重复被拒绝', async () => {
    const created = await api('/api/admin/admins', {
      method: 'POST',
      token: superToken,
      body: { username: 'operator2', password: 'Operator2@123', displayName: '运营二号', role: 'operator' },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.code, 0);
    assert.equal(created.body.data.role, 'operator');
    const duplicate = await api('/api/admin/admins', {
      method: 'POST',
      token: superToken,
      body: { username: 'operator2', password: 'Operator2@123', displayName: '运营二号', role: 'operator' },
    });
    assert.equal(duplicate.body.code, 1006);
  });

  test('可以创建只看数据看板的账号，权限立即生效', async () => {
    const created = await api('/api/admin/admins', {
      method: 'POST',
      token: superToken,
      body: {
        username: 'dashboard_only',
        password: 'Dashboard@123',
        displayName: '数据看板账号',
        role: 'operator',
        permissions: ['analytics:read'],
      },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.data.roleLabel, '数据看板');
    assert.deepEqual(created.body.data.permissions, ['analytics:read']);

    const login = await api('/api/auth/admin/login', {
      method: 'POST',
      body: { username: 'dashboard_only', password: 'Dashboard@123' },
    });
    assert.equal(login.body.code, 0);
    const token = login.body.data.token;

    const summary = await api('/api/admin/analytics/summary', { token });
    assert.equal(summary.status, 200);
    const activities = await api('/api/admin/activities', { token });
    assert.equal(activities.status, 403);
    const users = await api('/api/admin/users', { token });
    assert.equal(users.status, 403);
    const interpret = await api('/api/admin/analytics/interpret', {
      method: 'POST',
      token,
      body: {},
    });
    assert.equal(interpret.status, 403);

    for (const [method, route] of [
      ['GET', '/api/admin/news'],
      ['GET', '/api/admin/banners'],
      ['POST', '/api/admin/banners'],
      ['PUT', '/api/admin/banners/1'],
      ['DELETE', '/api/admin/banners/1'],
      ['GET', '/api/admin/bikes'],
      ['POST', '/api/admin/bikes'],
      ['PUT', '/api/admin/bikes/1'],
      ['DELETE', '/api/admin/bikes/1'],
      ['POST', '/api/upload'],
    ]) {
      assert.equal((await api(route, { method, token })).status, 403, method + ' ' + route);
    }

    const updated = await api(`/api/admin/admins/${created.body.data.id}`, {
      method: 'PUT',
      token: superToken,
      body: { permissions: ['analytics:read', 'activity:read', 'user:read'] },
    });
    assert.equal(updated.body.code, 0);
    assert.equal(updated.body.data.roleLabel, '自定义权限');
    assert.equal((await api('/api/admin/activities', { token })).status, 200);
    assert.equal((await api('/api/admin/users', { token })).status, 200);
    const revoked = await api(`/api/admin/admins/${created.body.data.id}`, {
      method: 'PUT', token: superToken, body: { permissions: [] },
    });
    assert.deepEqual(revoked.body.data.permissions, []);
    assert.equal((await api('/api/admin/analytics/summary', { token })).status, 403);
    assert.equal((await api('/api/admin/bikes', { token })).status, 403);
  });

  test('可以创建活动/用户管理账号，并拒绝运营账号分配超管专属权限', async () => {
    const created = await api('/api/admin/admins', {
      method: 'POST',
      token: superToken,
      body: {
        username: 'activity_user',
        password: 'Activity@123',
        displayName: '活动用户账号',
        role: 'operator',
        permissions: [
          'activity:read',
          'activity:write',
          'activity:publish',
          'activity:export_masked',
          'user:read',
          'user:write',
        ],
      },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.data.roleLabel, '活动 / 用户管理员');

    const login = await api('/api/auth/admin/login', {
      method: 'POST',
      body: { username: 'activity_user', password: 'Activity@123' },
    });
    const token = login.body.data.token;
    assert.equal((await api('/api/admin/activities', { token })).status, 200);
    assert.equal((await api('/api/admin/users', { token })).status, 200);
    assert.equal((await api('/api/admin/analytics/summary', { token })).status, 403);
    assert.equal((await api('/api/admin/admins', { token })).status, 403);

    const denied = await api('/api/admin/admins', {
      method: 'POST',
      token: superToken,
      body: {
        username: 'sneaky_admin',
        password: 'Sneaky@123',
        displayName: '越权账号',
        role: 'operator',
        permissions: ['admin:write'],
      },
    });
    assert.equal(denied.status, 403);
  });


  test('删除账号仅超管可操作，其他超管须本人有效令牌确认且至少保留一名超管', async () => {
    const targetId = insertAdmin('delete-super-test', 'DeleteTest@123', 'super_admin');
    const targetToken = signToken({ sub: targetId, type: 'admin', role: 'super_admin' }, '1h');
    const endpoint = `/api/admin/admins/${targetId}`;
    for (const [actor, confirmationToken] of [[operatorToken, targetToken], [superToken, undefined], [superToken, superToken], [superToken, targetToken + 'x'], [superToken, signToken({ sub: targetId, type: 'user' }, '1h')], [superToken, signToken({ sub: targetId, type: 'admin' }, -3600)]]) {
      const result = await api(endpoint, { method: 'DELETE', token: actor, body: { confirmationToken } });
      assert.notEqual(result.body.code, 0);
      assert.ok(db.prepare('SELECT id FROM admin_user WHERE id = ?').get(targetId));
    }
    const deleted = await api(endpoint, { method: 'DELETE', token: superToken, body: { confirmationToken: targetToken } });
    assert.equal(deleted.body.code, 0);
    assert.equal(db.prepare('SELECT id FROM admin_user WHERE id = ?').get(targetId), undefined);
    assert.notEqual((await api('/api/auth/admin/me', { token: targetToken })).body.code, 0);
    const last = await api('/api/admin/admins/1', { method: 'DELETE', token: superToken });
    assert.notEqual(last.body.code, 0);
    const ordinaryId = insertAdmin('delete-operator-test', 'DeleteTest@123', 'operator');
    const activityId = insertActivity({ title: '账号删除保留业务记录' });
    db.prepare('UPDATE activity SET created_by = ? WHERE id = ?').run(ordinaryId, activityId);
    const ordinary = await api(`/api/admin/admins/${ordinaryId}`, { method: 'DELETE', token: superToken });
    assert.equal(ordinary.body.code, 0);
    assert.equal(db.prepare('SELECT created_by FROM activity WHERE id = ?').get(activityId).created_by, null);
    const detail = db.prepare("SELECT detail FROM audit_log WHERE action = 'admin.delete' AND target_id = ?").get(targetId);
    assert.ok(detail);
    assert.ok(!detail.detail.includes(targetToken));
  });


  test('并发相互删除超级管理员后仍保留一名启用超级管理员', async () => {
    const first = insertAdmin('concurrent-super-first', 'Concurrent@123', 'super_admin');
    const second = insertAdmin('concurrent-super-second', 'Concurrent@123', 'super_admin');
    const firstToken = signToken({ sub: first, type: 'admin' }, '1h');
    const secondToken = signToken({ sub: second, type: 'admin' }, '1h');
    db.prepare("UPDATE admin_user SET role = 'operator' WHERE id = 1").run();
    try {
      const responses = await Promise.all([
        api(`/api/admin/admins/${second}`, { method: 'DELETE', token: firstToken, body: { confirmationToken: secondToken } }),
        api(`/api/admin/admins/${first}`, { method: 'DELETE', token: secondToken, body: { confirmationToken: firstToken } }),
      ]);
      assert.equal(responses.filter((response) => response.body.code === 0).length, 1);
      assert.equal(db.prepare("SELECT COUNT(*) AS count FROM admin_user WHERE role = 'super_admin' AND status = 'active'").get().count, 1);
    } finally {
      db.prepare("UPDATE admin_user SET role = 'super_admin' WHERE id = 1").run();
      db.prepare('DELETE FROM admin_user WHERE id IN (?, ?)').run(first, second);
    }
  });

  test('不能禁用当前登录账号，也不能移除最后一名超级管理员', async () => {
    const self = await api('/api/admin/admins/1', {
      method: 'PUT',
      token: superToken,
      body: { status: 'disabled' },
    });
    assert.equal(self.body.code, 1007);
  });
});

describe('C 端登录、手机号授权与禁用', () => {
  test('mock 登录幂等，并支持手机号授权绑定', async () => {
    const first = await loginUser('mock:test-user-1');
    assert.equal(first.body.code, 0);
    assert.equal(first.body.data.isNew, true);
    assert.equal(first.body.data.phoneBound, false);
    const second = await loginUser('mock:test-user-1');
    assert.equal(second.body.data.isNew, false);
    assert.equal(second.body.data.user.id, first.body.data.user.id);

    const phone = await api('/api/auth/wechat/phone', {
      method: 'POST',
      token: first.body.data.token,
      body: { phone: '13911112222' },
    });
    assert.equal(phone.body.code, 0);
    assert.equal(phone.body.data.user.phone, '13911112222');

    const me = await api('/api/auth/me', { token: first.body.data.token });
    assert.equal(me.body.data.user.phone, '13911112222');
  });

  test('兼容小程序现有路径：wx-login / phone / signups/mine', async () => {
    const login = await api('/api/auth/wx-login', {
      method: 'POST',
      body: { code: 'mock:alias-user', phoneCode: 'mock:13944440001' },
    });
    assert.equal(login.body.code, 0);
    assert.equal(login.body.data.phoneBound, true);

    const phone = await api('/api/auth/phone', {
      method: 'POST',
      token: login.body.data.token,
      body: { phone: '13944440002' },
    });
    assert.equal(phone.body.code, 0);
    assert.equal(phone.body.data.user.phone, '13944440002');

    const mine = await api('/api/signups/mine', { token: login.body.data.token });
    assert.equal(mine.body.code, 0);
    assert.ok(Array.isArray(mine.body.data.list));
  });

  test('一个手机号只能绑定一个微信账号', async () => {
    const user = await loginUser('mock:test-user-2');
    const conflict = await api('/api/auth/wechat/phone', {
      method: 'POST',
      token: user.body.data.token,
      body: { phone: '13911112222' },
    });
    assert.equal(conflict.body.code, 1011);
  });

  test('禁用用户后 token 立即失效，重新登录被拒绝；启用后恢复', async () => {
    const user = await loginUser('mock:test-user-3');
    const uid = user.body.data.user.id;
    const token = user.body.data.token;

    const disabled = await api(`/api/admin/users/${uid}/status`, {
      method: 'PATCH',
      token: superToken,
      body: { status: 'disabled', reason: '测试封禁' },
    });
    assert.equal(disabled.body.code, 0);
    assert.equal(disabled.body.data.user.status, 'disabled');

    const me = await api('/api/auth/me', { token });
    assert.equal(me.status, 200);
    assert.equal(me.body.code, 1008);

    const relogin = await loginUser('mock:test-user-3');
    assert.equal(relogin.body.code, 1008);

    const enabled = await api(`/api/admin/users/${uid}/status`, {
      method: 'PATCH',
      token: superToken,
      body: { status: 'active' },
    });
    assert.equal(enabled.body.code, 0);
    const meAgain = await api('/api/auth/me', { token });
    assert.equal(meAgain.body.code, 0);
  });

  test('用户列表支持关键词搜索与状态筛选', async () => {
    const list = await api('/api/admin/users?page=1&pageSize=5&keyword=测试用户1', { token: superToken });
    assert.equal(list.body.code, 0);
    assert.ok(list.body.data.total >= 1);
    const disabled = await api('/api/admin/users?status=disabled', { token: superToken });
    assert.ok(disabled.body.data.list.every((user) => user.status === 'disabled'));
  });

  test('管理员可按用户权限读取报名和收藏，未授权与未知用户按权限拒绝', async () => {
    const allowed = await api('/api/admin/users/1/favorites', { token: operatorToken });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.body.code, 0);
    assert.ok(Array.isArray(allowed.body.data.list));
    const anonymous = await api('/api/admin/users/1/favorites');
    assert.equal(anonymous.status, 401);
    const missingUser = await api('/api/admin/users/99999/favorites', { token: superToken });
    assert.equal(missingUser.status, 404);
  });
});

describe('活动发布、下架与并发控制', () => {
  test('创建草稿后 C 端不可见，发布后可见', async () => {
    const created = await api('/api/admin/activities', {
      method: 'POST',
      token: superToken,
      body: {
        title: '接口测试活动',
        subtitle: '发布流程',
        description: '用于验证草稿到发布的完整流程',
        location: '测试场地',
        startAt: iso(3 * 86_400_000),
        endAt: iso(4 * 86_400_000),
        signupStartAt: iso(-3600_000),
        signupEndAt: iso(2 * 86_400_000),
        quota: 5,
        status: 'draft',
      },
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.code, 0);
    const id = created.body.data.id;

    const before = await api('/api/activities?pageSize=100');
    assert.ok(!before.body.data.list.some((item) => item.id === id));

    const published = await api(`/api/admin/activities/${id}/publish`, { method: 'POST', token: superToken });
    assert.equal(published.body.code, 0);
    assert.equal(published.body.data.status, 'published');

    const afterList = await api('/api/activities?pageSize=100');
    assert.ok(afterList.body.data.list.some((item) => item.id === id));
  });

  test('版本号不一致时拒绝覆盖（乐观锁）', async () => {
    const created = await api('/api/admin/activities', {
      method: 'POST',
      token: superToken,
      body: {
        title: '版本冲突测试活动',
        startAt: iso(3 * 86_400_000),
        endAt: iso(4 * 86_400_000),
        signupStartAt: iso(-3600_000),
        signupEndAt: iso(2 * 86_400_000),
        quota: 5,
        status: 'draft',
      },
    });
    const id = created.body.data.id;
    const updated = await api(`/api/admin/activities/${id}`, {
      method: 'PUT',
      token: superToken,
      body: { quota: 8, version: 1 },
    });
    assert.equal(updated.body.code, 0);
    assert.equal(updated.body.data.version, 2);
    const conflict = await api(`/api/admin/activities/${id}`, {
      method: 'PUT',
      token: superToken,
      body: { quota: 9, version: 1 },
    });
    assert.equal(conflict.body.code, 1012);
  });

  test('下架后 C 端详情不可见', async () => {
    const id = insertActivity({ title: '下架测试活动', status: 'published' });
    const offline = await api(`/api/admin/activities/${id}/offline`, { method: 'POST', token: superToken });
    assert.equal(offline.body.code, 0);
    const detail = await api(`/api/activities/${id}`);
    assert.equal(detail.status, 404);
  });
});

describe('报名：防重、名额、时间窗、手机号与取消', () => {
  let activityId;
  let users;

  before(async () => {
    activityId = insertActivity({ title: '报名主流程测试', quota: 3 });
    users = [];
    for (let i = 1; i <= 4; i += 1) {
      const login = await loginUserWithPhone(`mock:signup-user-${i}`, `1392222000${i}`);
      assert.equal(login.body.code, 0);
      users.push(login.body.data.token);
    }
    const noPhone = await loginUser('mock:no-phone-user');
    users.push(noPhone.body.data.token);
  });

  test('报名成功，重复报名返回 1004', async () => {
    const first = await api(`/api/activities/${activityId}/signup`, {
      method: 'POST',
      token: users[0],
      body: { remark: '第一次' },
    });
    assert.equal(first.status, 201);
    assert.equal(first.body.code, 0);
    assert.ok(first.body.data.signup.signupNo);
    const duplicate = await api(`/api/activities/${activityId}/signup`, {
      method: 'POST',
      token: users[0],
      body: {},
    });
    assert.equal(duplicate.body.code, 1004);
  });

  test('名额满后返回 1003', async () => {
    const second = await api(`/api/activities/${activityId}/signup`, { method: 'POST', token: users[1] });
    assert.equal(second.body.code, 0);
    const third = await api(`/api/activities/${activityId}/signup`, { method: 'POST', token: users[2] });
    assert.equal(third.body.code, 0);
    const fourth = await api(`/api/activities/${activityId}/signup`, { method: 'POST', token: users[3] });
    assert.equal(fourth.body.code, 1003);
  });

  test('未授权手机号返回 1010', async () => {
    const activity = insertActivity({ title: '手机号校验活动', quota: 10 });
    const noPhone = await loginUser('mock:no-phone-user-2');
    const result = await api(`/api/activities/${activity}/signup`, {
      method: 'POST',
      token: noPhone.body.data.token,
    });
    assert.equal(result.body.code, 1010);
  });

  test('报名未开始返回 1002，已下架返回 1005', async () => {
    const future = insertActivity({
      title: '未来报名活动',
      quota: 10,
      signupStart: iso(3600_000),
      signupEnd: iso(2 * 3600_000),
    });
    const early = await api(`/api/activities/${future}/signup`, { method: 'POST', token: users[0] });
    assert.equal(early.body.code, 1002);

    const offline = insertActivity({ title: '下架报名活动', quota: 10, status: 'offline' });
    const closed = await api(`/api/activities/${offline}/signup`, { method: 'POST', token: users[0] });
    assert.equal(closed.body.code, 1005);
  });

  test('取消报名释放名额，可重新报名', async () => {
    const cancel = await api(`/api/activities/${activityId}/signup`, { method: 'DELETE', token: users[0] });
    assert.equal(cancel.body.code, 0);
    assert.equal(cancel.body.data.signup.status, 'cancelled');
    assert.equal(cancel.body.data.activity.remaining, 1);
    const again = await api(`/api/activities/${activityId}/signup`, { method: 'POST', token: users[0] });
    assert.equal(again.body.code, 0);
  });

  test('下架后仍可取消有效报名，结束后的活动无法取消', async () => {
    const activity = insertActivity({ title: '取消报名状态验证' });
    const route = `/api/activities/${activity}/signup`;
    const options = { token: users[0] };
    assert.equal((await api(route, { ...options, method: 'POST' })).body.code, 0);
    db.prepare("UPDATE activity SET status = 'offline' WHERE id = ?").run(activity);
    assert.equal((await api(route, { ...options, method: 'DELETE' })).body.code, 0);
    assert.equal((await api(route, { ...options, method: 'DELETE' })).status, 404);
    db.prepare("UPDATE activity SET status = 'published' WHERE id = ?").run(activity);
    assert.equal((await api(route, { ...options, method: 'POST' })).body.code, 0);
    db.prepare('UPDATE activity SET start_at = ?, end_at = ? WHERE id = ?').run(iso(-7200000), iso(-3600000), activity);
    assert.equal((await api(route, { ...options, method: 'DELETE' })).body.code, 1002);
  });

  test('并发报名不会超卖：quota=1 时 10 个请求只有 1 个成功', async () => {
    const activity = insertActivity({ title: '并发报名测试', quota: 1 });
    const tokens = [];
    for (let i = 0; i < 10; i += 1) {
      const login = await loginUser(`mock:concurrent-user-${i}`);
      if (login.body.data.phoneBound === false) {
        await api('/api/auth/wechat/phone', {
          method: 'POST',
          token: login.body.data.token,
          body: { phone: `1370000${String(i).padStart(4, '0')}` },
        });
      }
      tokens.push(login.body.data.token);
    }
    const results = await Promise.all(
      tokens.map((token) => api(`/api/activities/${activity}/signup`, { method: 'POST', token })),
    );
    const success = results.filter((result) => result.body.code === 0);
    const full = results.filter((result) => result.body.code === 1003);
    assert.equal(success.length, 1);
    assert.equal(full.length, 9);
    const count = db.prepare("SELECT COUNT(*) AS c FROM signup WHERE activity_id = ? AND status = 'confirmed'").get(activity).c;
    assert.equal(count, 1);
  });
});

describe('报名统计与名单导出', () => {
  test('统计接口返回名额、转化率与每日报名', async () => {
    const activity = insertActivity({ title: '统计测试活动', quota: 5 });
    const user = await loginUserWithPhone('mock:stats-user', '13933330001');
    await api(`/api/activities/${activity}/signup`, { method: 'POST', token: user.body.data.token });
    const stats = await api(`/api/admin/activities/${activity}/stats`, { token: superToken });
    assert.equal(stats.body.code, 0);
    assert.equal(stats.body.data.signedUp, 1);
    assert.equal(stats.body.data.remaining, 4);
    assert.equal(stats.body.data.signupRate, 20);
    assert.ok(Array.isArray(stats.body.data.daily));
    assert.equal(stats.body.data.daily.length, 14);
  });

  test('名单导出为带 BOM 的 CSV，且包含报名编号', async () => {
    const activity = insertActivity({ title: '导出测试活动', quota: 5 });
    const user = await loginUserWithPhone('mock:export-user', '13933330002');
    const signed = await api(`/api/activities/${activity}/signup`, { method: 'POST', token: user.body.data.token });
    const exportResult = await api(`/api/admin/activities/${activity}/signups/export`, { token: superToken });
    assert.equal(exportResult.status, 200);
    assert.match(exportResult.headers.get('content-type'), /text\/csv/);
    assert.deepEqual([...exportResult.buffer.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
    assert.ok(exportResult.text.includes('报名编号'));
    assert.ok(exportResult.text.includes(signed.body.data.signup.signupNo));
  });

  test('operator 也能导出，但没有后台账号管理权限', async () => {
    const activity = insertActivity({ title: '权限导出测试', quota: 2 });
    const result = await api(`/api/admin/activities/${activity}/signups/export`, { token: operatorToken });
    assert.equal(result.status, 200);
    const denied = await api('/api/admin/admins', { token: operatorToken });
    assert.equal(denied.status, 403);
  });

  test('operator 只能看脱敏手机号；完整 CSV 和 AI 解读仅超级管理员可用', async () => {
    const activity = insertActivity({ title: '手机号脱敏测试', quota: 5 });
    const user = await loginUserWithPhone('mock:mask-user', '13955550001');
    await api(`/api/activities/${activity}/signup`, { method: 'POST', token: user.body.data.token });

    const operatorList = await api(`/api/admin/activities/${activity}/signups`, { token: operatorToken });
    assert.equal(operatorList.body.data.list[0].phone, '139****0001');
    const userId = operatorList.body.data.list[0].userId;

    const operatorUserSignups = await api(`/api/admin/users/${userId}/signups`, { token: operatorToken });
    assert.equal(operatorUserSignups.body.data.list[0].phone, '139****0001');

    const superList = await api(`/api/admin/activities/${activity}/signups`, { token: superToken });
    assert.equal(superList.body.data.list[0].phone, '13955550001');
    const superUserSignups = await api(`/api/admin/users/${userId}/signups`, { token: superToken });
    assert.equal(superUserSignups.body.data.list[0].phone, '13955550001');

    const operatorExport = await api(`/api/admin/activities/${activity}/signups/export`, { token: operatorToken });
    assert.equal(operatorExport.status, 200);
    assert.ok(operatorExport.text.includes('139****0001'));
    assert.ok(!operatorExport.text.includes('13955550001'));

    const superExport = await api(`/api/admin/activities/${activity}/signups/export`, { token: superToken });
    assert.ok(superExport.text.includes('13955550001'));

    const aiDenied = await api('/api/admin/analytics/interpret', {
      method: 'POST',
      token: operatorToken,
      body: {},
    });
    assert.equal(aiDenied.status, 403);
  });
});

describe('访问分析：模块热度、趋势、漏斗与 AI 解读', () => {
  before(() => {
    const day = localDay();
    const base = Date.parse(`${day}T02:00:00.000Z`);
    const insertEvent = db.prepare(
      `INSERT INTO visit_event(event_id, visitor_id, user_id, session_id, module, action, page, target_id, channel, duration_ms, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const sessions = [
      { id: 'sess_test_1', user: 1, path: ['home', 'activity_list', 'activity_detail', 'signup_click', 'signup_success'] },
      { id: 'sess_test_2', user: 2, path: ['home', 'activity_list', 'activity_detail', 'signup_click'] },
      { id: 'sess_test_3', user: null, path: ['home'] },
      { id: 'sess_test_4', user: 3, path: ['home', 'bike_list', 'bike_detail'] },
      { id: 'sess_test_5', user: 4, path: ['home', 'activity_list'] },
    ];
    for (const session of sessions) {
      session.path.forEach((step, index) => {
        const isHome = step === 'home';
        const isList = step === 'activity_list';
        const isDetail = step === 'activity_detail';
        const isClick = step === 'signup_click';
        const isSuccess = step === 'signup_success';
        const isBikeList = step === 'bike_list';
        const isBikeDetail = step === 'bike_detail';
        insertEvent.run(
          `evt_${session.id}_${index}`,
          `visitor_${session.id}`,
          session.user,
          session.id,
          isBikeList || isBikeDetail ? 'bike' : isHome ? 'home' : 'activity',
          isSuccess ? 'signup_success' : isClick ? 'signup_click' : 'view',
          isList ? 'activity_list' : isDetail || isClick || isSuccess ? 'activity_detail' : isBikeDetail ? 'bike_detail' : isBikeList ? 'bike_list' : 'home',
          1,
          'wechat_search',
          30_000,
          new Date(base + index * 60_000).toISOString(),
        );
      });
    }
  });

  test('空区间漏斗返回 null，不应报告 100% 流失', () => {
    const empty = openDatabase(':memory:');
    try {
      const result = funnel(empty, {
        from: '2026-01-01',
        to: '2026-01-02',
        fromIso: '2026-01-01T00:00:00.000Z',
        toIso: '2026-01-02T23:59:59.999Z',
      });
      assert.equal(result.hasData, false);
      assert.equal(result.overallConversion, null);
      assert.equal(result.biggestDrop, null);
      assert.ok(result.steps.every((step) => step.dropRate === null));
      assert.ok(result.steps.every((step) => step.rateFromPrev === null));
    } finally {
      empty.close();
    }
  });

  test('summary 返回模块热度、趋势与严格顺序漏斗', async () => {
    const summary = await api('/api/admin/analytics/summary', { token: superToken });
    assert.equal(summary.body.code, 0);
    assert.ok(summary.body.data.modules.length >= 3);
    const totalShare = summary.body.data.modules.reduce((sum, item) => sum + item.pvShare, 0);
    assert.ok(Math.abs(totalShare - 100) < 1);
    const steps = summary.body.data.funnel.steps;
    assert.equal(steps.length, 5);
    for (let i = 1; i < steps.length; i += 1) {
      assert.ok(steps[i].sessions <= steps[i - 1].sessions);
    }
    assert.ok(summary.body.data.funnel.overallConversion <= 100);
    assert.ok(summary.body.data.trend.length >= 1);
  });

  test('模块热度、趋势、漏斗、渠道单接口可用', async () => {
    for (const path of ['modules', 'trend', 'funnel', 'channels', 'overview']) {
      const result = await api(`/api/admin/analytics/${path}`, { token: superToken });
      assert.equal(result.body.code, 0, path);
    }
  });

  test('未配置大模型 Key 时返回规则兜底，并落库', async () => {
    const result = await api('/api/admin/analytics/interpret', {
      method: 'POST',
      token: superToken,
      body: { from: addDays(localDay(), -6), to: localDay() },
    });
    assert.equal(result.body.code, 0);
    assert.equal(result.body.data.insight.source, 'fallback');
    assert.ok(result.body.data.insight.findings.length >= 3);
    assert.ok(result.body.data.insight.recommendations.length >= 3);
    const latest = await api('/api/admin/analytics/insights/latest', { token: superToken });
    assert.equal(latest.body.data.insight.source, 'fallback');
    assert.ok(latest.body.data.insight.summary.length > 10);
  });

  test('漏斗只统计服务端确认的报名，并关联匿名浏览和点击', async () => {
    const activityId = insertActivity({ title: '真实报名转化测试' });
    const user = await loginUserWithPhone('mock:conversion-user', '13999990111');
    const token = user.body.data.token;
    const channel = 'signup-regression';
    let click;
    for (const body of [
      { event: 'view', module: 'home' },
      { event: 'view', module: 'activity' },
      { event: 'view', module: 'activity_detail', activityId },
      { event: 'signup_click', activityId },
    ]) {
      const response = await api('/api/track', { method: 'POST', body: { ...body, channel } });
      assert.equal(response.body.data.tracked, true);
      click = response.body.data.eventId;
    }

    const ignored = await api('/api/track', {
      method: 'POST', body: { event: 'signup_success', activityId, channel },
    });
    assert.deepEqual(ignored.body.data, { tracked: false });

    // 模拟升级前已经入库的客户端成功事件，验证历史记录不会混入统计。
    db.prepare(`INSERT INTO visit_event(event_id, visitor_id, session_id, module, action, page, target_id, channel, created_at)
      SELECT 'evt_track_legacy_conversion', visitor_id, session_id, module, 'signup_success', page, target_id, channel, created_at
      FROM visit_event WHERE event_id = ?`).run(click);
    const getConversion = async () => {
      const result = await api(`/api/admin/analytics/funnel?activityId=${activityId}`, { token: superToken });
      return result.body.data.steps.at(-1).sessions;
    };
    assert.equal(await getConversion(), 0);

    const signup = await api(`/api/activities/${activityId}/signup`, { method: 'POST', token, body: { channel } });
    assert.equal(signup.status, 201);
    const duplicate = await api(`/api/activities/${activityId}/signup`, { method: 'POST', token });
    assert.equal(duplicate.body.code, 1004);
    assert.equal(await getConversion(), 1);
    const channels = await api('/api/admin/analytics/channels', { token: superToken });
    assert.equal(channels.body.data.list.find((item) => item.channel === channel).signups, 1);
  });

  test('小程序埋点 /api/track 写入 visit_event', async () => {
    const before = db.prepare("SELECT COUNT(*) AS c FROM visit_event WHERE action = 'bike_sort'").get().c;
    const tracked = await api('/api/track', {
      method: 'POST',
      body: { event: 'bike_sort', sort: 'price_asc' },
    });
    assert.equal(tracked.body.code, 0);
    assert.equal(tracked.body.data.tracked, true);
    const after = db.prepare("SELECT COUNT(*) AS c FROM visit_event WHERE action = 'bike_sort'").get().c;
    assert.equal(after, before + 1);
    const row = db
      .prepare("SELECT module, page, action FROM visit_event WHERE action = 'bike_sort' ORDER BY id DESC LIMIT 1")
      .get();
    assert.deepEqual({ ...row }, { module: 'bike', page: 'bike_list', action: 'bike_sort' });
  });
});

describe('审计与错误处理', () => {
  test('关键后台操作写入审计日志', () => {
    const count = db.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action IN ('admin.create','user.disable','activity.signup')").get().c;
    assert.ok(count >= 1);
  });

  test('未知接口返回 404 JSON，非法 JSON 返回 400', async () => {
    const notFound = await api('/api/not-exists');
    assert.equal(notFound.status, 404);
    assert.equal(notFound.body.code, 404);

    const response = await fetch(`${baseUrl}/api/auth/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad json',
    });
    assert.equal(response.status, 400);
    const body = await response.json();
    assert.equal(body.code, 400);
  });
});

describe('内容初始化、上传与展示', () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRX8AAAAASUVORK5CYII=', 'base64');

  function upload(data, type, token = operatorToken) {
    const body = new FormData();
    body.append('file', new Blob([data], { type }), 'test.png');
    return fetch(`${baseUrl}/api/upload`, { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body });
  }

  test('空库自动创建六张内容表，首页接口可以正常读取', async () => {
    const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(({ name }) => name);
    for (const name of ['banner', 'news', 'bike', 'bike_image', 'favorite', 'chat_log']) assert.ok(names.includes(name), name);
    const home = await api('/api/home');
    assert.equal(home.status, 200);
    const { recentActivities, ...content } = home.body.data;
    assert.deepEqual(content, { banners: [], news: [], hotBikes: [] });
    assert.ok(Array.isArray(recentActivities));
  });

  test('上传图片后可读取同一文件，拒绝未登录、格式错误及超限请求', async () => {
    const response = await upload(png, 'image/png');
    assert.equal(response.status, 200);
    const { data: { url } } = await response.json();
    assert.match(url, /^\/uploads\/\d{4}\/\d{2}\/[0-9a-f-]+\.png$/);
    const file = await fetch(`${baseUrl}${url}`);
    assert.equal(file.status, 200);
    assert.equal(file.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), png);
    const head = await fetch(`${baseUrl}${url}`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('content-length'), String(png.length));
    assert.equal((await upload(png, 'image/png', null)).status, 401);
    const user = await loginUser('test_u1');
    assert.equal(user.body.code, 0);
    assert.equal((await upload(png, 'image/png', user.body.data.token)).status, 401);
    assert.equal((await upload(Buffer.from('not a PNG'), 'image/png')).status, 400);
    for (const bytes of [5 * 1024 * 1024 + 1, 6 * 1024 * 1024]) {
      const tooLarge = await upload(Buffer.alloc(bytes), 'image/png');
      assert.equal(tooLarge.status, 400);
      assert.equal((await tooLarge.json()).code, 400);
    }
  });

  test('Banner 必填图片、编辑可保留原图，车型支持无封面和后续换图', async () => {
    const request = (route, method, body) => api(route, { method, body, token: operatorToken });
    const response = await upload(png, 'image/png');
    const { data: { url } } = await response.json();
    const invalid = await request('/api/admin/banners', 'POST', { title: '缺图' });
    assert.equal(invalid.status, 400);
    const banner = await request('/api/admin/banners', 'POST', { title: '首页推荐', image: url, sort: 2 });
    assert.equal(banner.body.code, 0);
    const bannerId = banner.body.data.id;
    const created = await request('/api/admin/bikes', 'POST', { name: '测试车型', category: '巡航', cc: 250, price: 199900 });
    assert.equal(created.body.code, 0);
    const bikeId = created.body.data.id;
    const bannerUpdate = await request(`/api/admin/banners/${bannerId}`, 'PUT', { title: '改名', linkType: 'bike', linkUrl: bikeId });
    assert.equal(bannerUpdate.body.code, 0);
    const detailPath = `/api/bikes/${bikeId}`;
    assert.equal((await api(detailPath)).body.data.cover, null);
    const update = await request(`/api/admin/bikes/${bikeId}`, 'PUT', { cover: url, images: [url], desc: '描述', power: 15 });
    assert.equal(update.body.code, 0);
    const detail = (await api(detailPath)).body.data;
    assert.equal(detail.cover, url);
    assert.deepEqual(detail.images, [url]);
    assert.equal(detail.desc, '描述');
    assert.equal(detail.power, 15);
    const home = (await api('/api/home')).body.data;
    assert.equal(home.banners[0].image, url);
    assert.equal(home.banners[0].link, `/bike/${bikeId}`);
    assert.equal(home.hotBikes[0].price, 199900);
    assert.equal((await api('/api/bikes?cc=0&minPrice=1999&maxPrice=1999')).body.data.total, 1);
    assert.equal((await api('/api/bikes?minPrice=1999.01')).body.data.total, 0);
    assert.equal((await api('/api/bikes?minPrice=-1')).status, 400);
    const { data: { token } } = (await loginUser('test_u1')).body;
    const favoritePath = `/api/bikes/${bikeId}/favorite`;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      assert.equal((await api(favoritePath, { method: 'POST', token })).body.data.favorited, true);
    }
    db.prepare('UPDATE favorite SET id = ? WHERE bike_id = ?').run(bikeId + 1000, bikeId);
    const favorites = (await api('/api/favorites', { token })).body.data;
    assert.equal(favorites.total, 1);
    assert.equal(favorites.list[0].id, bikeId);
    assert.equal((await api(detailPath, { token })).body.data.favorited, true);
    assert.equal((await api(favoritePath, { method: 'DELETE', token })).body.data.favorited, false);
  });

  test('实际排量、人民币报价、跨币种价格筛选与全局分页排序', async (t) => {
    const originalFetch = globalThis.fetch;
    let requests = 0;
    t.mock.method(globalThis, 'fetch', (url, options) => {
      if (url !== 'https://api.frankfurter.dev/v2/rates?base=CNY') return originalFetch(url, options);
      requests += 1;
      return Promise.resolve(Response.json([
        { base: 'CNY', quote: 'USD', rate: 0.125, date: '2026-12-03' },
        { base: 'CNY', quote: 'JPY', rate: 25, date: '2026-12-03' },
      ]));
    });
    const create = async (name, cc, quote, status = 1, category = '汇率回归') => {
      const result = await api('/api/admin/bikes', { method: 'POST', token: operatorToken, body: {
        name, category, cc, price: 0, status, desc: quote && '官方报价：' + quote,
      } });
      assert.equal(result.body.code, 0);
    };
    await create('外币 A', 399, '美国 · USD 5,299（基础 MSRP）');
    await create('外币 B', 399, '日本 · JPY 659,000（含税）');
    await create('暂无报价', 471, undefined);
    await create('已下架', 421, undefined, 0);
    await create('区间下边界', 200, undefined, 1, '区间回归');
    await create('区间内车型', 299, undefined, 1, '区间回归');
    await create('下一区间', 300, undefined, 1, '区间回归');

    const read = async (route) => (await api(route)).body.data;
    const { displacements } = await read('/api/bikes/filters');
    const band = await read('/api/bikes?ccBand=200');
    assert.deepEqual(band.list.map(bike => bike.cc).sort((a, b) => a - b), [200, 250, 299]);
    assert.equal((await read('/api/bikes?ccBand=300')).list.filter(bike => bike.cc === 399).length, 2);
    assert.equal((await api('/api/bikes?ccBand=201')).status, 400);
    assert.deepEqual(displacements.filter((cc) => cc >= 399), [399, 471]);
    const base = '/api/bikes?category=' + encodeURIComponent('汇率回归');
    assert.equal((await read(base + '&cc=399')).total, 2);
    const low = await read(base + '&sort=price_asc&pageSize=1');
    assert.equal(low.total, 3);
    assert.equal(low.list[0].priceCny, 2636000);
    assert.equal(low.list[0].exchangeRateDate, '2026-12-03');
    assert.equal((await read(base + '&sort=price_asc&pageSize=1&page=2')).list[0].priceCny, 4239200);
    const high = await read(base + '&sort=price_desc');
    assert.deepEqual(high.list.map((bike) => bike.priceCny), [4239200, 2636000, null]);
    assert.equal((await read(base + '&minPrice=26000&maxPrice=27000')).total, 1);
    const detail = await read('/api/bikes/' + low.list[0].id);
    const { bikePrice } = require('../../miniprogram/utils/format');
    assert.equal(bikePrice(detail), '¥26,360（JPY 659,000）');
    const adminList = await api('/api/admin/bikes?category=' + encodeURIComponent('汇率回归'), { token: operatorToken });
    const adminBike = adminList.body.data.list.find((bike) => bike.name === '外币 A');
    assert.equal(adminBike.price, 0);
    assert.equal(adminBike.priceCny, 4239200);
    assert.equal(adminBike.priceCurrency, 'USD');
    assert.equal(adminBike.exchangeRateDate, '2026-12-03');
    assert.equal(requests, 1);
  });

  test('AI 客服按折算价推荐，并在文字与卡片中返回同一笔报价', async (t) => {
    const { config } = require('../src/config');
    const originalKey = config.chat.apiKey;
    config.chat.apiKey = 'fixture-chat-key';
    t.after(() => { config.chat.apiKey = originalKey; });
    const originalFetch = globalThis.fetch;
    let modelCatalog;
    t.mock.method(globalThis, 'fetch', (url, options) => {
      if (url === 'https://api.frankfurter.dev/v2/rates?base=CNY') {
        return Promise.resolve(Response.json([
          { base: 'CNY', quote: 'USD', rate: 0.125, date: '2026-12-03' },
          { base: 'CNY', quote: 'JPY', rate: 25, date: '2026-12-03' },
        ]));
      }
      if (url !== config.chat.baseUrl + '/chat/completions') return originalFetch(url, options);
      const { messages } = JSON.parse(options.body);
      const input = JSON.parse(messages[1].content);
      if (input.bikes) return Promise.resolve(Response.json({ choices: [{ message: { content: '这款车型符合您的预算。' } }] }));
      modelCatalog = input.catalog.bikes;
      const ids = modelCatalog.filter(bike => bike.category === '客服预算回归' &&
        bike.priceYuan !== null && bike.priceYuan <= 30000).map(bike => bike.id);
      return Promise.resolve(Response.json({ choices: [{ message: { content: JSON.stringify({ topic: 'bikes', ids, intent: 'recommend' }) } }] }));
    });

    for (const [name, quote] of [['客服外币 A', 'USD 5,299'], ['客服外币 B', 'JPY 659,000'], ['客服无报价', null]]) {
      const response = await api('/api/admin/bikes', { method: 'POST', token: operatorToken, body: {
        name, category: '客服预算回归', cc: 399, price: 0, desc: quote ? '官方报价：' + quote : undefined,
      } });
      assert.equal(response.body.code, 0);
    }
    const { data: { token } } = (await loginUser('test_u1')).body;
    const result = await api('/api/chat', { method: 'POST', token, body: { question: '推荐人民币3万元以内的车型' } });
    assert.equal(result.status, 200);
    assert.equal(modelCatalog.find(bike => bike.name === '客服外币 B').priceYuan, 26360);
    assert.equal(modelCatalog.find(bike => bike.name === '客服外币 A').priceYuan, 42392);
    assert.equal(modelCatalog.find(bike => bike.name === '客服无报价').priceYuan, null);
    assert.deepEqual(result.body.data.bikes.map(bike => bike.priceCny), [2636000]);
    assert.match(result.body.data.reply, /这款车型符合您的预算。/);
    assert.match(result.body.data.reply, /¥26,360（JPY 659,000）/);
  });

  test('AI 客服根据问题回答参数、新手建议和上下文追问', async (t) => {
    const { config } = require('../src/config');
    const originalKey = config.chat.apiKey;
    config.chat.apiKey = 'fixture-chat-key';
    t.after(() => { config.chat.apiKey = originalKey; });
    const created = await api('/api/admin/bikes', { method: 'POST', token: operatorToken, body: {
      name: '客服回归 Ninja 400', category: '仿赛', cc: 399, price: 3200000,
      weight: 168, seatHeight: 785, power: 33.4,
    } });
    assert.equal(created.body.code, 0);
    const originalFetch = globalThis.fetch;
    let answerRequests = 0;
    t.mock.method(globalThis, 'fetch', (url, options) => {
      if (url !== config.chat.baseUrl + '/chat/completions') return originalFetch(url, options);
      const { messages } = JSON.parse(options.body);
      const input = JSON.parse(messages[1].content);
      const question = input.conversation.at(-1).content;
      let content;
      if (input.catalog) {
        assert.match(input.conversation[0].content, /Ninja 400/);
        const { id } = input.catalog.bikes.find(bike => bike.name === '客服回归 Ninja 400');
        const intent = question.includes('参数') ? 'specs' : question.includes('多少钱') ? 'price' : 'advice';
        content = JSON.stringify({ topic: 'bikes', ids: [id], intent });
      } else {
        answerRequests += 1;
        const { power, weight, seatHeight } = input.bikes[0].specs;
        assert.deepEqual([power, weight, seatHeight], ['33.4 kW', '168 kg', '785 mm']);
        content = question.includes('新手') ? '可以考虑，建议试坐确认双脚能否稳妥着地。' : '这辆车的座高为 785 mm。';
      }
      return Promise.resolve(Response.json({ choices: [{ message: { content } }] }));
    });
    const { data: { token } } = (await loginUser('test_u1')).body;
    const ask = async messages => (await api('/api/chat', { method: 'POST', token, body: { messages } })).body.data;
    const first = { role: 'user', content: '客服回归 Ninja 400 适合新手吗' };
    const advice = await ask([first]);
    assert.match(advice.reply, /可以考虑.*试坐/);
    const specs = await ask([{ role: 'user', content: '客服回归 Ninja 400 的参数' }]);
    assert.match(specs.reply, /排量 399 cc.*最大功率 33\.4 kW.*车重 168 kg.*座高 785 mm/s);
    const followUp = await ask([first, { role: 'assistant', content: advice.reply }, { role: 'user', content: '它的座高呢？' }]);
    assert.equal(followUp.reply, '这辆车的座高为 785 mm。');
    assert.equal(followUp.bikes[0].id, advice.bikes[0].id);
    const price = await ask([{ role: 'user', content: '客服回归 Ninja 400 多少钱' }]);
    assert.match(price.reply, /参考价 ¥32,000/);
    assert.equal(answerRequests, 2);
  });
});

function runFrontend(file, context, transform = source => source) {
  const filename = path.resolve(__dirname, '../..', file);
  const source = readFileSync(filename, 'utf8');
  vm.runInContext(transform(source), context, { filename });
}

function loadPage(file, context) {
  let page;
  const filename = path.resolve(__dirname, '../..', file);
  runFrontend(file, vm.createContext({
    ...context,
    require: context.require || createRequire(filename),
    Page: value => { page = value; },
  }));
  page.setData = function (data) { Object.assign(this.data, data); };
  return page;
}

describe('小程序与后台联调回归', () => {
  test('首页推荐从公开目录取图，车型和近期活动分别跳到详情', async () => {
    const ongoing = insertActivity({ title: '首页联调进行中', startAt: iso(-86_400_000) });
    const draft = insertActivity({ title: '首页联调草稿', status: 'draft', startAt: iso(-2 * 86_400_000) });
    const ended = insertActivity({ title: '首页联调已结束', startAt: iso(-3 * 86_400_000), endAt: iso(-2 * 86_400_000) });
    const data = (await api('/api/home')).body.data;
    const publicActivities = (await api('/api/activities?pageSize=4')).body.data.list;
    assert.deepEqual(data.recentActivities.map(a => a.id), publicActivities.map(a => a.id));
    assert.ok(data.recentActivities.some(a => a.id === ongoing && a.cover));
    assert.ok(data.recentActivities.every(a => a.id !== draft && a.id !== ended));
    assert.ok(data.hotBikes.length >= 2);

    const firstBike = data.hotBikes[0];
    const otherBike = data.hotBikes[1];
    const curated = { id: firstBike.id, title: '手动推荐', image: '/test.png', link: '/bike/' + firstBike.id };
    const dataWithCurated = { ...data, banners: [curated] };
    const file = 'miniprogram/pages/home/index.js';
    const localRequire = createRequire(path.resolve(__dirname, '../..', file));
    const urls = [];
    const navFile = 'miniprogram/utils/nav.js';
    const navContext = vm.createContext({ module: { exports: {} }, wx: { navigateTo: ({ url }) => urls.push(url) } });
    runFrontend(navFile, navContext);
    const page = loadPage(file, {
      require: name => name === '../../api/index' ? {
        getHome: async () => dataWithCurated,
        getBikes: async () => ({ total: 2 }),
      } : name === '../../utils/nav' ? navContext.module.exports : localRequire(name),
    });
    await page.load();
    const slides = page.data.banners;
    assert.equal(slides[0].title, curated.title);
    assert.equal(slides.filter(slide => slide.link === curated.link).length, 1);
    for (const [link, label, image] of [
      ['/bike/' + otherBike.id, '推荐车型', otherBike.cover],
      ['/activity/' + ongoing, '近期活动', '/admin/assets/cover-gs.svg'],
    ]) {
      const slide = slides.find(item => item.link === link);
      assert.equal(slide.label, label);
      assert.equal(slide.image, image);
      page.onBanner({ currentTarget: { dataset: { link: slide.link } } });
    }
    assert.deepEqual(urls, ['/pages/bike/detail?id=' + otherBike.id, '/pages/activity/detail?id=' + ongoing]);
  });

  test('统一后台按管理员权限提供分级模块预设', () => {
    const source = readFileSync(path.resolve(__dirname, '../../admin/js/modules/admins.js'), 'utf8');
    assert.match(source, /用户管理员 · 仅用户管理/);
    assert.match(source, /内容管理员 · 首页与车型/);
    assert.match(source, /活动管理员 · 活动与名单/);
    assert.match(source, /数据管理员 · 数据看板/);
    assert.match(source, /roleSelect\.addEventListener\('change'/);
    assert.match(source, /admin:write/);
  });

  test('小程序从我的报名取消下架活动，并在详情页重载后反映取消结果', async () => {
    const activityId = insertActivity({ title: '小程序取消报名复验' });
    const login = await loginUserWithPhone('mock:cancel-ui', '13777777721');
    const token = login.body.data.token;
    const detailPath = '/api/activities/' + activityId;
    const signupPath = detailPath + '/signup';
    const request = async (url, method) => {
      const { body } = await api(url, { method, token });
      if (body.code !== 0) throw Object.assign(new Error(body.message), { code: body.code });
      return body.data;
    };
    const signup = (await request(signupPath, 'POST')).signup;
    assert.equal((await request(detailPath)).signedUp, true);

    const events = [];
    const navigation = [];
    let confirm = false;
    const file = 'miniprogram/pages/mine/signups.js';
    const localRequire = createRequire(path.resolve(__dirname, '../..', file));
    const page = loadPage(file, {
      wx: {
        showModal: options => options.success({ confirm }),
        showToast: options => events.push(options.title),
        navigateTo: options => navigation.push(options.url),
      },
      require: name => name === '../../api/index' ? {
        getMySignups: () => request('/api/users/me/signups'),
        cancelSignup: id => { events.push(id); return request('/api/activities/' + id + '/signup', 'DELETE'); },
      } : localRequire(name),
    });
    db.prepare("UPDATE activity SET status = 'offline' WHERE id = ?").run(activityId);
    assert.equal((await api(detailPath, { token })).status, 404);
    await page.refresh();
    const offlineSignup = page.data.list.find(item => item.id === signup.id);
    assert.equal(offlineSignup.activity.status, 'offline');
    assert.equal(offlineSignup.canCancel, true);
    const tap = { currentTarget: { dataset: { id: signup.id } } };
    page.open(tap);
    assert.deepEqual(navigation, []);
    await page.cancelSignup(tap);
    assert.deepEqual(events, []);
    confirm = true;
    await Promise.all([page.cancelSignup(tap), page.cancelSignup(tap)]);
    assert.deepEqual(events, [activityId, '报名已取消']);
    const cancelled = page.data.list.find(item => item.id === signup.id);
    assert.equal(cancelled.stateText, '已取消');
    assert.equal(cancelled.canCancel, false);

    db.prepare("UPDATE activity SET status = 'published' WHERE id = ?").run(activityId);
    const detailFile = 'miniprogram/pages/activity/detail.js';
    const detailRequire = createRequire(path.resolve(__dirname, '../..', detailFile));
    const detail = loadPage(detailFile, {
      require: name => name === '../../api/index' ? { getActivity: () => request(detailPath) }
        : name === '../../utils/track' ? () => {} : detailRequire(name),
    });
    detail.onLoad({ id: activityId });
    await detail.onShow();
    assert.equal(detail.data.activity.signedUp, false);
    assert.equal(detail.data.activity.mySignup, null);
    assert.equal(detail.data.button.text, '立即报名');
    await page.refresh();
    page.open(tap);
    assert.deepEqual(navigation, ['/pages/activity/detail?id=' + activityId]);

    const nextSignup = (await request(signupPath, 'POST')).signup;
    await detail.onShow();
    assert.equal(detail.data.activity.signedUp, true);
    db.prepare('UPDATE activity SET start_at = ?, end_at = ? WHERE id = ?').run(iso(-7200000), iso(-3600000), activityId);
    await page.refresh();
    assert.equal(page.data.list.find(item => item.id === nextSignup.id).canCancel, false);
    await page.cancelSignup({ currentTarget: { dataset: { id: nextSignup.id } } });
    assert.equal(events.length, 2);
  });

  test('小程序 Mock 支持取消下架活动，且保留已取消记录', async () => {
    const file = 'miniprogram/mock/index.js';
    const localRequire = createRequire(path.resolve(__dirname, '../..', file));
    const source = localRequire('./data');
    const activity = { ...source.activities[0], status: 'offline', endAt: iso(3600000) };
    let store = {
      user: {}, favorites: [], seq: 2,
      signups: [{ id: 1, signupNo: 'S1', activityId: activity.id, status: 'confirmed', createdAt: iso(0) }],
    };
    const context = vm.createContext({
      module: { exports: {} },
      require: name => name === './data' ? { ...source, activities: [activity] } : localRequire(name),
      setTimeout: callback => callback(),
      wx: { getStorageSync: () => store, setStorageSync: (key, value) => { store = value; } },
    });
    runFrontend(file, context);
    const { handle } = context.module.exports;
    const route = '/api/activities/' + activity.id + '/signup';
    assert.equal((await handle('DELETE', route, {}, 'mock-token')).data.data.signup.status, 'cancelled');
    const mine = await handle('GET', '/api/users/me/signups', {}, 'mock-token');
    assert.equal(mine.data.data.list[0].status, 'cancelled');
    assert.equal(mine.data.data.list[0].activity.status, 'offline');
    assert.equal((await handle('DELETE', route, {}, 'mock-token')).data.code, 404);
  });

  test('客服 Mock 按元筛预算并返回分值车型', () => {
    const source = require('../../miniprogram/mock/data');
    const { reply } = require('../../miniprogram/mock/chat');
    const result = reply([{ role: 'user', content: '预算 3 万推荐车型' }], source.bikes, source.activities);
    assert.match(result.reply, /预算 30,000 元以内/);
    assert.ok(result.bikes.length > 0);
    assert.ok(result.bikes.every(bike => bike.price <= 3_000_000));
  });

  test('后台 AI 解读区分示例和真实请求，并检查角色权限与按钮状态', async () => {
    const fields = {
      '#content': {}, '#btn-ai': {}, '#ai-question': { value: '  怎么优化报名？  ' },
      '#ai-insight-result': {},
    };
    let real = false;
    let allowed = false;
    let calls = 0;
    let complete;
    const context = vm.createContext({
      DB: { analysis: { heat: [], trend: [0], funnel: [{ name: '访问', value: 0 }] } },
      document: { querySelector: name => fields[name], querySelectorAll: () => [] },
      Bridge: { isReal: () => real },
      Perm: { canInterpret: () => allowed },
      Api: { analytics: { interpret({ question }) {
        calls++;
        assert.equal(question, '怎么优化报名？');
        return new Promise(resolve => { complete = resolve; });
      } } },
    });
    runFrontend('admin/js/modules/products.js', context, source => source.replace(/boot\(\);\s*$/, ''));
    vm.runInContext('renderAnalysis()', context);
    assert.match(fields['#content'].innerHTML, /查看示例解读/);
    assert.doesNotMatch(fields['#content'].innerHTML, /NaN|Infinity|id="ai-question"/);
    await vm.runInContext('doInterpret()', context);
    assert.match(fields['#ai-insight-result'].innerHTML, /demo-sample/);

    real = true;
    vm.runInContext('renderAnalysis()', context);
    assert.doesNotMatch(fields['#content'].innerHTML, /id="btn-ai"/);
    await vm.runInContext('doInterpret()', context);
    assert.equal(calls, 0);

    allowed = true;
    vm.runInContext('renderAnalysis()', context);
    assert.match(fields['#content'].innerHTML, /id="btn-ai"/);
    const request = vm.runInContext('doInterpret()', context);
    assert.equal(fields['#btn-ai'].disabled, true);
    await vm.runInContext('doInterpret()', context);
    assert.equal(calls, 1);
    complete({ summary: '样例 <待确认>' });
    await request;
    assert.equal(fields['#btn-ai'].disabled, false);
    assert.match(fields['#ai-insight-result'].innerHTML, /样例 &lt;待确认&gt;/);
  });

  test('后台首页在自定义 Banner 为空时仍显示小程序的车型与活动轮播', async () => {
    const DB = { banners: [{ title: '演示 Banner' }] };
    const context = vm.createContext({
      DB,
      document: { querySelectorAll: () => [] },
      location: { origin: 'https://banner.example', pathname: '/admin/', search: '' },
      localStorage: { getItem: () => null },
      URLSearchParams,
      Api: {
        home: async () => ({
          banners: [],
          hotBikes: [{ id: 11, name: '车型 A', cover: '/uploads/a.jpg' }, { id: 12, name: '车型 B' }],
          recentActivities: [{ id: 20, title: '活动 & 试驾' }],
        }),
        banners: { list: async () => ({ list: [] }) },
        news: { list: async () => ({ list: [] }) },
      },
      Adapt: { banner: item => item },
      isTrustedApiBase: () => true,
      imgUrl: path => 'https://banner.example' + path,
    });
    runFrontend('admin/js/bridge.js', context);
    runFrontend('admin/js/modules/products.js', context, source => source.replace(/boot\(\);\s*$/, ''));
    await vm.runInContext("Bridge.load('home')", context);
    assert.equal(DB.banners.length, 0);
    const html = vm.runInContext('homePreview()', context);
    assert.match(html, /车型 A[\s\S]*活动 &amp; 试驾[\s\S]*车型 B/);
    assert.match(html, /https:\/\/banner\.example\/uploads\/a\.jpg/);
    DB.homePreview.banners = [{ title: '手动推荐车型', link: '/bike/11' }];
    const withBanner = vm.runInContext('homePreview()', context);
    assert.match(withBanner, /手动推荐车型[\s\S]*活动 &amp; 试驾[\s\S]*车型 B/);
    assert.doesNotMatch(withBanner, /车型 A/);
    context.Api.home = async () => { throw new Error('network error'); };
    await vm.runInContext("Bridge.load('home')", context);
    assert.match(vm.runInContext('homePreview()', context), /首页预览加载失败/);
  });

  test('后台 Banner 表单允许留空创建和修改 sort=0 的标题', async () => {
    const fields = {
      '#f-title': { value: '默认排序' }, '#f-sort': { value: '' }, '#f-link': { value: '' },
      '#e-sort': {}, '#btn-save': {}, '#f-file': {}, '#modal-root': {},
    };
    const DB = { banners: [] };
    const context = vm.createContext({
      DB,
      document: { querySelector: name => fields[name], querySelectorAll: () => [] },
      Bridge: {
        isReal: () => true,
        async mutate(action, payload) {
          const suffix = payload.editId ? '/' + payload.editId : '';
          if (!payload.editId) assert.equal(payload.sort, undefined);
          const { body } = await api('/api/admin/banners' + suffix, {
            method: payload.editId ? 'PUT' : 'POST', token: superToken,
            body: { title: payload.title, sort: payload.sort, ...(payload.imageFile ? { image: '/test.png' } : {}) },
          });
          assert.equal(body.code, 0);
          payload.savedId = body.data.id;
          return true;
        },
      },
    });
    runFrontend('admin/js/modules/products.js', context, source => source.replace(/boot\(\);\s*$/, ''));
    await vm.runInContext('toast = () => {}; render = async () => {}; pendingFile = {}; saveBanner()', context);
    const banner = DB.banners[0];
    assert.equal(banner.sort, 0);
    fields['#f-sort'].value = '0';
    fields['#f-title'].value = '修改标题';
    context.bannerId = banner.id;
    await vm.runInContext('state.editId = bannerId; saveBanner()', context);
    const { body } = await api('/api/admin/banners', { token: superToken });
    const saved = body.data.list.find(item => item.id === banner.id);
    assert.equal(saved.sort, 0);
    assert.equal(saved.title, '修改标题');
    for (const value of ['1.5', 'abc', '1e2', '9007199254740992']) {
      fields['#f-sort'].value = value;
      fields['#e-sort'].textContent = '';
      await vm.runInContext('saveBanner()', context);
      assert.match(fields['#e-sort'].textContent, /安全整数/);
    }
    for (const sort of ['abc', '1', true, null, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      const response = await api('/api/admin/banners/' + banner.id, {
        method: 'PUT', token: superToken, body: { sort },
      });
      assert.equal(response.status, 400);
    }
    for (const value of ['-2', String(Number.MIN_SAFE_INTEGER), String(Number.MAX_SAFE_INTEGER)]) {
      fields['#f-sort'].value = value;
      await vm.runInContext('state.editId = bannerId; saveBanner()', context);
      assert.equal(db.prepare('SELECT sort FROM banner WHERE id = ?').get(banner.id).sort, Number(value));
    }
    fields['#f-sort'].value = '';
    await vm.runInContext('state.editId = bannerId; saveBanner()', context);
    assert.equal(db.prepare('SELECT sort FROM banner WHERE id = ?').get(banner.id).sort, Number.MAX_SAFE_INTEGER);
  });

  test('后台发布、下架和重新发布使用本机接口返回的阶段', async () => {
    const id = insertActivity({ title: '未来活动阶段回写', status: 'draft' });
    const DB = { activities: [{ id, rawStatus: 'draft', phase: 'draft', status: '未开始' }] };
    const context = vm.createContext({
      DB,
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      fetch: async (url, options = {}) => {
        const pathName = new URL(url).pathname;
        const operation = pathName.endsWith('/publish') ? 'publish' : 'offline';
        const { status, body } = await api(pathName, { method: options.method, token: superToken });
        return { status, ok: status >= 200 && status < 300, json: async () => body };
      },
      URLSearchParams,
      URL,
      FormData,
      Blob,
      AbortSignal,
      baseUrl,
      superToken,
      document: { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } },
      setTimeout,
    });
    runFrontend('admin/js/api.js', context);
    vm.runInContext("API_CONFIG.baseURL = baseUrl; API_CONFIG.USE_MOCK = false; Token.setSession(superToken, 'super_admin', 0, [])", context);
    context.activityId = id;
    for (const [phase, rawStatus, status] of [
      ['upcoming', 'published', '未开始'], ['offline', 'offline', '已下架'], ['upcoming', 'published', '未开始'],
    ]) {
      const adapted = await vm.runInContext(`Api.activities.${rawStatus === 'published' ? 'publish' : 'offline'}(activityId).then(Adapt.activity)`, context);
      assert.deepEqual([adapted.phase, adapted.rawStatus, adapted.status], [phase, rawStatus, status]);
    }
    assert.equal(db.prepare('SELECT status FROM activity WHERE id = ?').get(id).status, 'published');
  });
});


describe('加密二进制凭据文件', () => {
  test('下载需登录，文件加密且登录沿用原 JWT 与到期时间', async () => {
    assert.equal((await api('/api/auth/admin/credential')).status, 401);
    const downloaded = await api('/api/auth/admin/credential', { token: operatorToken });
    assert.equal(downloaded.status, 200);
    assert.equal(downloaded.headers.get('content-type'), 'application/octet-stream');
    assert.equal(downloaded.headers.get('cache-control'), 'no-store');
    assert.equal(downloaded.buffer.includes(Buffer.from(operatorToken)), false);
    const again = await api('/api/auth/admin/credential', { token: operatorToken });
    assert.notDeepEqual(downloaded.buffer, again.buffer);
    const result = await api('/api/auth/admin/credential-login', {
      method: 'POST', body: { file: downloaded.buffer.toString('base64') },
    });
    assert.equal(result.body.code, 0);
    assert.equal(result.body.data.token, operatorToken);
    assert.equal(result.body.data.admin.role, 'operator');
    const exp = JSON.parse(Buffer.from(operatorToken.split('.')[1], 'base64url')).exp;
    assert.ok(Math.abs(result.body.data.expiresIn - (exp - Math.floor(Date.now() / 1000))) <= 1);
  });

  test('拒绝篡改、文本、过期、用户身份和超限文件', async () => {
    const { sealCredential } = require('../src/credential');
    const damaged = sealCredential(operatorToken);
    damaged[damaged.length - 1] ^= 1;
    const files = [
      damaged,
      Buffer.from('JWT 令牌\n' + operatorToken),
      sealCredential(signToken({ sub: 1, type: 'admin' }, -1)),
      sealCredential(signToken({ sub: 1, type: 'user' }, 3600)),
      Buffer.alloc(8193),
    ];
    for (const file of files) {
      const result = await api('/api/auth/admin/credential-login', { method: 'POST', body: { file: file.toString('base64') } });
      assert.notEqual(result.body.code, 0);
    }
    assert.equal((await api('/api/auth/admin/credential-login', { method: 'POST', body: { file: 'invalid!' } })).status, 400);
  });

  test('每次登录读取当前账号状态与权限，禁用或删除后文件失效', async () => {
    const { sealCredential } = require('../src/credential');
    const id = insertAdmin('credentialqa', 'Credential@123', 'operator');
    const file = sealCredential(signToken({ sub: id, type: 'admin' }, 3600)).toString('base64');
    db.prepare('UPDATE admin_user SET permissions = ? WHERE id = ?').run(JSON.stringify(['content:manage']), id);
    const login = () => api('/api/auth/admin/credential-login', { method: 'POST', body: { file } });
    assert.deepEqual((await login()).body.data.admin.permissions, ['content:manage']);
    db.prepare("UPDATE admin_user SET status = 'disabled' WHERE id = ?").run(id);
    assert.equal((await login()).status, 403);
    db.prepare('DELETE FROM admin_user WHERE id = ?').run(id);
    assert.equal((await login()).status, 401);
  });

  test('前端读取二进制上传并建立会话，读取期间退出不会恢复登录', async () => {
    const values = new Map();
    let sentBody;
    const context = vm.createContext({
      localStorage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: key => values.delete(key) },
      fetch: async (url, options) => {
        sentBody = JSON.parse(options.body);
        assert.ok(url.endsWith('/api/auth/admin/credential-login'));
        return { ok: true, json: async () => ({ code: 0, data: { token: 'server.jwt.value', admin: { username: 'qa', role: 'operator', permissions: ['content:manage'] } } }) };
      },
      location: new URL('https://49.233.35.73/admin/'),
      btoa: value => Buffer.from(value, 'binary').toString('base64'),
      Uint8Array, AbortSignal, FormData, Blob, URL, URLSearchParams, setTimeout,
      document: { querySelector: () => null, createElement: () => ({}) },
      file: { size: 4, arrayBuffer: async () => Uint8Array.from([0, 255, 128, 42]).buffer },
    });
    runFrontend('admin/js/api.js', context);
    vm.runInContext("API_CONFIG.baseURL = location.origin; API_CONFIG.USE_MOCK = false", context);
    await vm.runInContext('Api.loginWithCredentialFile(file)', context);
    assert.equal(sentBody.file, Buffer.from([0, 255, 128, 42]).toString('base64'));
    assert.equal(JSON.parse(values.get('admin_session')).token, 'server.jwt.value');
    let finishRead;
    context.file = { size: 4, arrayBuffer: () => new Promise(resolve => { finishRead = resolve; }) };
    const pending = vm.runInContext('Api.loginWithCredentialFile(file)', context);
    await vm.runInContext('Api.logout()', context);
    finishRead(Uint8Array.from([0, 255, 128, 42]).buffer);
    await assert.rejects(pending);
    assert.equal(values.has('admin_session'), false);
  });
});


test('智能解读复用客服加密密钥并保留独立配置能力', () => {
  const source = readFileSync(path.join(__dirname, '../src/config.js'), 'utf8');
  function loadConfig(env) {
    const sandbox = {
      module: { exports: {} }, __dirname: path.join(__dirname, '../src'),
      process: { env }, console,
      require(name) {
        if (name === 'node:fs') return { existsSync: () => false };
        if (name === './modules/chat/secret') return { loadChatKey: () => 'test-encrypted-chat-key' };
        return require(name);
      },
    };
    vm.runInNewContext(source, sandbox);
    return sandbox.module.exports.config;
  }
  const shared = loadConfig({ CHAT_MODEL: 'test-chat-model' });
  assert.equal(shared.llm.apiKey, shared.chat.apiKey);
  assert.equal(shared.llm.baseUrl, shared.chat.baseUrl);
  assert.equal(shared.llm.model, shared.chat.model);
  const custom = loadConfig({ LLM_API_KEY: 'test-override', LLM_MODEL: 'test-model', LLM_BASE_URL: 'https://example.test/v1/' });
  assert.equal(custom.llm.apiKey, 'test-override');
  assert.equal(custom.llm.model, 'test-model');
  assert.equal(custom.llm.baseUrl, 'https://example.test/v1');
});


test('智能解读调用关闭思考模式并保留 JSON 格式', async () => {
  const { callLlm } = require('../src/modules/analytics/ai');
  const originalFetch = global.fetch;
  const requests = [];
  global.fetch = async (url, options) => {
    requests.push(JSON.parse(options.body));
    return { ok: true, status: 200, text: async () => JSON.stringify({ model: 'test-model', choices: [{ message: { content: '{}' } }] }) };
  };
  try {
    const result = await callLlm('测试分析');
    assert.equal(result.content, '{}');
    assert.equal(requests[0].thinking.type, 'disabled');
    assert.equal(requests[0].response_format.type, 'json_object');
  } finally {
    global.fetch = originalFetch;
  }
});

describe('后台模块占用与操作回退', () => {
  const contentLease = '/api/admin/edit-leases/content';
  const operations = '/api/admin/operations';
  const header = (lease) => ({ 'X-Edit-Lease': lease });
  const editBanner = (id, title, token, lease) => api(`/api/admin/banners/${id}`, {
    method: 'PUT', token, body: { title, image: '/admin/assets/cover-gs.svg', sort: 0, linkType: 'none', linkUrl: '' },
    headers: lease ? header(lease) : {},
  });
  const createBanner = async (title) => {
    const result = await api('/api/admin/banners', {
      method: 'POST', token: superToken, body: { title, image: '/admin/assets/cover-gs.svg', sort: 0 },
    });
    assert.equal(result.status, 201);
    return result.body.data.id;
  };
  const logs = async (module, token = superToken) => (await api(`${operations}?module=${module}`, { token })).body.data.list;
  const rollback = (id) => api(`${operations}/${id}/rollback`, { method: 'POST', token: superToken });

  test('模块只能由一名成员占用，超级管理员接管后旧表单不能保存或释放新租约', async () => {
    const id = await createBanner('占用测试');
    const memberId = insertAdmin('lease-member', randomBytes(16).toString('hex'), 'operator');
    const member = signToken({ sub: memberId, type: 'admin' }, '1h');
    const [first, second] = await Promise.all([operatorToken, member].map((token) => api(contentLease, { method: 'POST', token })));
    const winner = first.status === 200 ? operatorToken : member;
    const loser = first.status === 200 ? member : operatorToken;
    const accepted = first.status === 200 ? first : second;
    const denied = first.status === 200 ? second : first;
    assert.equal(accepted.status, 200);
    assert.equal(denied.status, 409);
    const old = accepted.body.data.token;
    const visible = (await api(contentLease, { token: loser })).body.data;
    assert.equal(visible.ownerId, accepted.body.data.ownerId);
    assert.equal(visible.token, undefined);
    assert.equal((await editBanner(id, '被占用', loser)).status, 409);
    assert.equal((await editBanner(id, '同账号其他标签页', winner)).status, 409);
    assert.equal((await api(contentLease, { method: 'PATCH', token: loser })).status, 403);
    assert.equal((await api(contentLease, { method: 'PUT', token: winner, headers: header(old) })).status, 200);

    const takeover = await api(contentLease, { method: 'PATCH', token: superToken });
    assert.equal(takeover.status, 200);
    const replacement = takeover.body.data.token;
    assert.notEqual(replacement, old);
    assert.equal((await api(contentLease, { method: 'DELETE', token: winner, headers: header(old) })).status, 200);
    assert.equal((await editBanner(id, '旧表单', winner, old)).status, 409);
    assert.equal((await editBanner(id, '接管后修改', superToken, replacement)).status, 200);
    assert.equal((await api(contentLease, { method: 'DELETE', token: superToken, headers: header(replacement) })).status, 200);
    assert.equal((await editBanner(id, '旧表单重试', winner, old)).status, 409);
    assert.ok((await logs('content')).some((item) => item.action === 'module.takeover'));
  });

  test('过期占用可重新获取，过期表单无法保存', async () => {
    const id = await createBanner('过期测试');
    const lease = (await api(contentLease, { method: 'POST', token: operatorToken })).body.data.token;
    db.prepare("UPDATE admin_edit_lease SET expires_at = 0 WHERE module_key = 'content'").run();
    assert.equal((await api(contentLease, { token: operatorToken })).body.data.ownerId, null);
    assert.equal((await editBanner(id, '过期提交', operatorToken, lease)).status, 409);
    const next = await api(contentLease, { method: 'POST', token: superToken });
    assert.equal(next.status, 200);
    await api(contentLease, { method: 'DELETE', token: superToken, headers: header(next.body.data.token) });
  });

  test('只有超级管理员可以预览和执行回退，且同一记录仅可执行一次', async () => {
    const id = await createBanner('回退前');
    assert.equal((await editBanner(id, '待回退', operatorToken)).status, 200);
    const entry = (await logs('content')).find((item) => item.targetId === id && item.action === 'banner.update');
    assert.ok(entry.actorName);
    assert.ok((await api(`${operations}?actor=${entry.actorId}&module=content`, { token: superToken })).body.data.list.some((item) => item.id === entry.id));
    assert.equal((await api(operations, { token: operatorToken })).status, 403);
    assert.equal((await api(`${operations}/${entry.id}`, { token: operatorToken })).status, 403);
    assert.equal((await api(`${operations}/${entry.id}/rollback`, { method: 'POST', token: operatorToken })).status, 403);
    const preview = (await api(`${operations}/${entry.id}`, { token: superToken })).body.data;
    assert.equal(preview.before.row.title, '回退前');
    assert.equal(preview.after.row.title, '待回退');
    assert.equal(preview.rollbackReason, null);
    const results = await Promise.all([rollback(entry.id), rollback(entry.id)]);
    assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
    assert.equal(db.prepare('SELECT title FROM banner WHERE id = ?').get(id).title, '回退前');
    assert.ok((await logs('content')).some((item) => item.action === 'operation.rollback' && item.rollbackOf === entry.id));
  });

  test('较旧的变更和会影响关联数据的回退被阻止', async () => {
    const id = await createBanner('保护新版本');
    assert.equal((await editBanner(id, '修改一', operatorToken)).status, 200);
    const entry = (await logs('content')).find((item) => item.targetId === id && item.action === 'banner.update');
    assert.equal((await editBanner(id, '修改二', operatorToken)).status, 200);
    assert.equal((await rollback(entry.id)).status, 409);
    assert.equal(db.prepare('SELECT title FROM banner WHERE id = ?').get(id).title, '修改二');

    const bike = await api('/api/admin/bikes', { method: 'POST', token: superToken, body: { name: '收藏保护测试车型', category: '跑车', price: 1000 } });
    assert.equal(bike.status, 201);
    const bikeId = bike.body.data.id;
    db.prepare('INSERT INTO favorite(user_id, bike_id, created_at) VALUES (?, ?, ?)').run(1, bikeId, nowIso());
    const bikeCreate = (await logs('content')).find((item) => item.target === 'bike' && item.targetId === bikeId);
    const preview = (await api(`${operations}/${bikeCreate.id}`, { token: superToken })).body.data;
    assert.match(preview.rollbackReason, /收藏/);
    assert.equal((await rollback(bikeCreate.id)).status, 409);
    assert.ok(db.prepare('SELECT id FROM favorite WHERE bike_id = ?').get(bikeId));
    assert.equal((await api(`/api/admin/bikes/${bikeId}`, { method: 'DELETE', token: superToken })).status, 200);
    const bikeDelete = (await logs('content')).find((item) => item.target === 'bike' && item.targetId === bikeId);
    assert.equal(bikeDelete.canPreview, false);
  });

  test('用户启禁用回退只修改状态，活动回退递增版本', async () => {
    const status = await api('/api/admin/users/1/status', { method: 'PATCH', token: superToken, body: { status: 'disabled', reason: '状态回退测试' } });
    assert.equal(status.body.data.changed, true);
    const userChange = (await logs('users')).find((item) => item.targetId === 1 && item.action === 'user.disable');
    const preview = (await api(`${operations}/${userChange.id}`, { token: superToken })).body.data;
    assert.deepEqual(Object.keys(preview.before.row), ['status', 'disabled_reason', 'disabled_at']);
    assert.equal((await rollback(userChange.id)).status, 200);
    assert.equal(db.prepare('SELECT status FROM c_user WHERE id = 1').get().status, 'active');

    const id = insertActivity({ title: '活动版本回退测试', status: 'published' });
    const changed = await api(`/api/admin/activities/${id}/offline`, { method: 'POST', token: operatorToken });
    assert.equal(changed.status, 200);
    const operation = (await logs('activity')).find((item) => item.targetId === id && item.action === 'activity.offline');
    assert.equal((await rollback(operation.id)).status, 200);
    assert.equal(db.prepare('SELECT status FROM activity WHERE id = ?').get(id).status, 'published');
    assert.equal(db.prepare('SELECT version FROM activity WHERE id = ?').get(id).version, changed.body.data.version + 1);
  });
});
