'use strict';

const { CODES, errors } = require('../../errors');
const { config } = require('../../config');
const { isRetiredDemoPassword } = require('../../security');
const {
  signToken,
  parseBearer,
  verifyPassword,
  parseTtl,
  ROLE_LABELS,
  ROLE_PERMISSIONS,
  PERMISSION_LABELS,
  PERMISSION_PRESETS,
  SUPER_ONLY_PERMISSIONS,
} = require('../../auth');
const { publicUser, publicAdmin, requireUser, requireAdmin } = require('../../middleware');
const { code2Session, getPhoneNumber } = require('../../wechat');
const { asObject, string, phone: parsePhone } = require('../../validate');
const { nowIso } = require('../../time');
const { transactionAsync } = require('../../db');
const { audit } = require('../../audit');
const { sealCredential, openCredential, MAX_FILE_SIZE } = require('../../credential');

async function bindPhone(db, userId, phone) {
  const existing = await (db.prepare('SELECT id FROM c_user WHERE phone = ? AND id <> ?').get(phone, userId));
  if (existing) {
    throw errors.business(CODES.PHONE_BOUND, '该手机号已绑定其他微信账号');
  }
  await (db.prepare('UPDATE c_user SET phone = ?, updated_at = ? WHERE id = ?').run(phone, nowIso(), userId));
}

function register(router) {
  const wechatLoginHandler = async (ctx) => {
    const body = asObject(ctx.body || {});
    const code = string(body.code, 'code', { required: true, max: 512 });
    const nickname = string(body.nickname, 'nickname', { max: 40 });
    const avatarUrl = string(body.avatarUrl, 'avatarUrl', { max: 500 });
    const phoneCode = string(body.phoneCode, 'phoneCode', { max: 512 });
    const directPhone = body.phone ? parsePhone(body.phone) : null;

    const session = await code2Session(code);

    let phoneInfo = null;
    if (phoneCode || directPhone) {
      phoneInfo = await getPhoneNumber({ code: phoneCode, phone: directPhone });
    }

    const result = await transactionAsync(ctx.db, async (tx) => {
      let user = await tx.prepare('SELECT * FROM c_user WHERE openid = ?').get(session.openid);
      let isNew = false;
      const now = nowIso();
      if (!user) {
        isNew = true;
        const info = await tx
          .prepare(
            `INSERT INTO c_user(openid, unionid, nickname, avatar_url, status, last_login_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, 'active', ?, ?, ?)`,
          )
          .run(
            session.openid,
            session.unionid,
            nickname || '微信用户',
            avatarUrl,
            now,
            now,
            now,
          );
        user = await tx.prepare('SELECT * FROM c_user WHERE id = ?').get(Number(info.lastInsertRowid));
      } else {
        if (user.status === 'disabled') {
          throw errors.business(CODES.USER_DISABLED, '账号已被禁用，请联系管理员', {
            reason: user.disabled_reason || null,
          });
        }
        await tx
          .prepare(
            `UPDATE c_user SET
               nickname = COALESCE(?, nickname),
               avatar_url = COALESCE(?, avatar_url),
               last_login_at = ?,
               updated_at = ?
             WHERE id = ?`,
          )
          .run(nickname, avatarUrl, now, now, user.id);
      }

      if (phoneInfo) await bindPhone(tx, user.id, phoneInfo.phone);

      user = await tx.prepare('SELECT * FROM c_user WHERE id = ?').get(user.id);
      return { user, isNew };
    });

    const token = signToken({ sub: result.user.id, type: 'user' }, config.jwt.userTtl);
    ctx.ok({
      token,
      tokenType: 'Bearer',
      expiresIn: parseTtl(config.jwt.userTtl),
      isNew: result.isNew,
      phoneBound: Boolean(result.user.phone),
      user: publicUser(result.user),
      mock: Boolean(session.mock),
    });
  };

  // 兼容小程序现有调用：/api/auth/wx-login
  router.post('/api/auth/wechat/login', wechatLoginHandler);
  router.post('/api/auth/wx-login', wechatLoginHandler);

  const wechatPhoneHandler = async (ctx) => {
    const body = asObject(ctx.body || {});
    const phoneCode = string(body.code, 'code', { max: 512 });
    const directPhone = body.phone ? parsePhone(body.phone) : null;
    if (!phoneCode && !directPhone) throw errors.badRequest('缺少手机号授权 code');

    const info = await getPhoneNumber({ code: phoneCode, phone: directPhone });
    if (ctx.user.phone === info.phone) {
      ctx.ok({ user: publicUser(ctx.user), changed: false });
      return;
    }
    await (bindPhone(ctx.db, ctx.user.id, info.phone));
    const user = await (ctx.db.prepare('SELECT * FROM c_user WHERE id = ?').get(ctx.user.id));
    audit(ctx, 'user.bind_phone', { targetType: 'c_user', targetId: user.id });
    ctx.ok({ user: publicUser(user), changed: true });
  };

  // 兼容小程序现有调用：/api/auth/phone
  router.post('/api/auth/wechat/phone', requireUser, wechatPhoneHandler);
  router.post('/api/auth/phone', requireUser, wechatPhoneHandler);

  router.get('/api/auth/me', requireUser, async (ctx) => {
    const signupCount = (await (ctx.db
      .prepare("SELECT COUNT(*) AS count FROM signup WHERE user_id = ? AND status = 'confirmed'")
      .get(ctx.user.id))).count;
    ctx.ok({ user: publicUser(ctx.user), signupCount });
  });

  router.post('/api/auth/admin/login', async (ctx) => {
    const body = asObject(ctx.body || {});
    const username = string(body.username, 'username', { required: true, min: 3, max: 40 });
    const password = string(body.password, 'password', { required: true, min: 6, max: 128, trim: false });

    const admin = await (ctx.db.prepare('SELECT * FROM admin_user WHERE username = ?').get(username));
    if (isRetiredDemoPassword(password) || !admin || !verifyPassword(password, admin.password_hash)) {
      throw errors.business(CODES.AUTH_FAILED, '用户名或密码错误');
    }
    if (admin.status !== 'active') throw errors.forbidden('后台账号已被禁用');

    const now = nowIso();
    await (ctx.db.prepare('UPDATE admin_user SET last_login_at = ?, updated_at = ? WHERE id = ?').run(now, now, admin.id));
    const fresh = await (ctx.db.prepare('SELECT * FROM admin_user WHERE id = ?').get(admin.id));
    const token = signToken({ sub: fresh.id, type: 'admin', role: fresh.role }, config.jwt.adminTtl);
    ctx.admin = fresh;
    audit(ctx, 'admin.login', { targetType: 'admin_user', targetId: fresh.id });
    ctx.ok({
      token,
      tokenType: 'Bearer',
      expiresIn: parseTtl(config.jwt.adminTtl),
      admin: publicAdmin(fresh),
    });
  });

  router.get('/api/auth/admin/credential', requireAdmin(), (ctx) => {
    const file = sealCredential(parseBearer(ctx.req));
    audit(ctx, 'admin.credential_download', { targetType: 'admin_user', targetId: ctx.admin.id });
    ctx.headersSent = true;
    ctx.res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': 'attachment; filename="banner-admin.credential"',
      'Content-Length': file.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    ctx.res.end(file);
  });

  router.post('/api/auth/admin/credential-login', async (ctx) => {
    const body = asObject(ctx.body || {});
    const encoded = string(body.file, 'file', { required: true, max: Math.ceil(MAX_FILE_SIZE / 3) * 4 });
    if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
      throw errors.badRequest('凭据文件格式错误');
    }
    const { token, payload } = openCredential(Buffer.from(encoded, 'base64'));
    const admin = await ctx.db.prepare('SELECT * FROM admin_user WHERE id = ?').get(payload.sub);
    if (!admin) throw errors.unauthorized('后台账号不存在');
    if (admin.status !== 'active') throw errors.forbidden('后台账号已被禁用');
    const now = nowIso();
    await ctx.db.prepare('UPDATE admin_user SET last_login_at = ?, updated_at = ? WHERE id = ?').run(now, now, admin.id);
    admin.last_login_at = now;
    ctx.admin = admin;
    audit(ctx, 'admin.credential_login', { targetType: 'admin_user', targetId: admin.id });
    ctx.ok({ token, tokenType: 'Bearer', expiresIn: Math.max(0, payload.exp - Math.floor(Date.now() / 1000)), admin: publicAdmin(admin) });
  });

  router.get('/api/auth/admin/me', requireAdmin(), (ctx) => {
    ctx.ok({ admin: publicAdmin(ctx.admin) });
  });

  router.post('/api/auth/admin/logout', requireAdmin(), (ctx) => {
    audit(ctx, 'admin.logout', { targetType: 'admin_user', targetId: ctx.admin.id });
    ctx.ok({ loggedOut: true });
  });

  router.get('/api/auth/admin/roles', requireAdmin('admin:read'), (ctx) => {
    ctx.ok({
      roles: Object.entries(ROLE_LABELS).map(([value, label]) => ({
        value,
        label,
        permissions: [...ROLE_PERMISSIONS[value]],
      })),
      permissions: Object.entries(PERMISSION_LABELS).map(([key, label]) => ({
        key,
        label,
        superOnly: SUPER_ONLY_PERMISSIONS.has(key),
      })),
      presets: PERMISSION_PRESETS,
    });
  });
}

module.exports = { register };
