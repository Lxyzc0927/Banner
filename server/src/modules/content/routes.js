'use strict';

const { errors } = require('../../errors');
const { requireAdmin } = require('../../middleware');
const { asObject, string, integer, enumValue, pagination } = require('../../validate');
const { nowIso } = require('../../time');
const { audit } = require('../../audit');
const { bannerView, newsView, bikeBrief } = require('../bikes/model');

const BANNER_LINK_TYPES = ['bike', 'activity', 'news', 'none'];

function getBannerOrThrow(db, id) {
  const row = db.prepare('SELECT * FROM banner WHERE id = ?').get(id);
  if (!row) throw errors.notFound('轮播图不存在');
  return row;
}

function getNewsOrThrow(db, id) {
  const row = db.prepare('SELECT * FROM news WHERE id = ?').get(id);
  if (!row) throw errors.notFound('资讯不存在');
  return row;
}

function readBannerInput(body, base = null) {
  const source = base || {};
  const has = (key) => Object.prototype.hasOwnProperty.call(body, key);
  const title = has('title')
    ? string(body.title, '标题', { required: true, min: 1, max: 120 })
    : source.title;
  const image = has('image')
    ? string(body.image, '图片地址', { required: true, min: 1, max: 500 })
    : source.image;
  const linkType = has('linkType')
    ? enumValue(body.linkType, 'linkType', BANNER_LINK_TYPES, { required: true })
    : source.link_type || 'none';
  const linkUrl = has('linkUrl')
    ? String(integer(body.linkUrl, '跳转地址', { required: true, min: 1 }))
    : source.link_url ?? null;
  let sort = source.sort ?? 0;
  if (has('sort')) {
    if (typeof body.sort !== 'number' || !Number.isSafeInteger(body.sort)) {
      throw errors.badRequest('sort 必须是安全整数');
    }
    sort = body.sort;
  }
  const status = has('status')
    ? integer(body.status, 'status', { min: 0, max: 1, defaultValue: 1 })
    : source.status ?? 1;
  if (!title) throw errors.badRequest('轮播图标题不能为空');
  if (!image) throw errors.badRequest('轮播图图片不能为空');
  return { title, image, linkType, linkUrl, sort, status };
}

function readNewsInput(body, base = null) {
  const source = base || {};
  const has = (key) => Object.prototype.hasOwnProperty.call(body, key);
  const title = has('title')
    ? string(body.title, '标题', { required: true, min: 1, max: 120 })
    : source.title;
  const content = has('content')
    ? string(body.content, '正文', { required: true, min: 1, max: 20000, trim: false })
    : source.content;
  const summary = has('summary')
    ? string(body.summary, '摘要', { max: 500 })
    : source.summary ?? null;
  const cover = has('cover')
    ? string(body.cover, '封面地址', { max: 500 })
    : source.cover ?? null;
  const date = has('date') ? string(body.date, '日期', { max: 40 }) : source.date ?? null;
  const sort = has('sort') ? integer(body.sort, 'sort', { min: 0, defaultValue: 0 }) : source.sort ?? 0;
  const status = has('status')
    ? integer(body.status, 'status', { min: 0, max: 1, defaultValue: 1 })
    : source.status ?? 1;
  if (!title) throw errors.badRequest('资讯标题不能为空');
  if (!content) throw errors.badRequest('资讯正文不能为空');
  return { title, content, summary, cover, date, sort, status };
}

function register(router) {
  // ---------------- C 端：首页聚合 ----------------
  router.get('/api/home', (ctx) => {
    const banners = ctx.db
      .prepare("SELECT * FROM banner WHERE status = 1 ORDER BY sort ASC, id ASC")
      .all()
      .map((row) => bannerView(row));
    const news = ctx.db
      .prepare("SELECT * FROM news WHERE status = 1 ORDER BY sort ASC, id DESC")
      .all()
      .map((row) => newsView(row));
    const hotBikes = ctx.db
      .prepare("SELECT * FROM bike WHERE status = 1 ORDER BY sort ASC, id ASC LIMIT 4")
      .all()
      .map(bikeBrief);
    ctx.ok({ banners, news, hotBikes });
  });

  // ---------------- C 端：Banner / 资讯 ----------------
  router.get('/api/banners', (ctx) => {
    const rows = ctx.db
      .prepare("SELECT * FROM banner WHERE status = 1 ORDER BY sort ASC, id ASC")
      .all();
    ctx.ok(rows.map((row) => bannerView(row)));
  });

  router.get('/api/news', (ctx) => {
    const { page, pageSize, offset } = pagination(ctx.query);
    const where = "WHERE status = 1";
    const total = ctx.db.prepare(`SELECT COUNT(*) AS count FROM news ${where}`).get().count;
    const rows = ctx.db
      .prepare(`SELECT * FROM news ${where} ORDER BY sort ASC, id DESC LIMIT ? OFFSET ?`)
      .all(pageSize, offset);
    ctx.ok({ list: rows.map((row) => newsView(row)), total, page, pageSize });
  });

  router.get('/api/news/:id', (ctx) => {
    const id = integer(ctx.params.id, '资讯 id', { required: true, min: 1 });
    const row = ctx.db.prepare('SELECT * FROM news WHERE id = ? AND status = 1').get(id);
    if (!row) throw errors.notFound('资讯不存在或已下架');
    ctx.ok(newsView(row, { detail: true }));
  });

  // ---------------- 管理端：Banner ----------------
  router.get('/api/admin/banners', requireAdmin('content:manage'), (ctx) => {
    const { page, pageSize, offset } = pagination(ctx.query);
    const total = ctx.db.prepare('SELECT COUNT(*) AS count FROM banner').get().count;
    const rows = ctx.db
      .prepare('SELECT * FROM banner ORDER BY sort ASC, id ASC LIMIT ? OFFSET ?')
      .all(pageSize, offset);
    ctx.ok({ list: rows.map((row) => bannerView(row, { admin: true })), total, page, pageSize });
  });

  router.post('/api/admin/banners', requireAdmin('content:manage'), (ctx) => {
    const input = readBannerInput(asObject(ctx.body || {}));
    const now = nowIso();
    const info = ctx.db
      .prepare(
        `INSERT INTO banner(title, image, link_type, link_url, sort, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(input.title, input.image, input.linkType, input.linkUrl, input.sort, input.status, now);
    const id = Number(info.lastInsertRowid);
    audit(ctx, 'banner.create', { targetType: 'banner', targetId: id, detail: { title: input.title } });
    ctx.json({ code: 0, message: '轮播图已创建', data: { id } }, 201);
  });

  router.put('/api/admin/banners/:id', requireAdmin('content:manage'), (ctx) => {
    const id = integer(ctx.params.id, '轮播图 id', { required: true, min: 1 });
    const current = getBannerOrThrow(ctx.db, id);
    const input = readBannerInput(asObject(ctx.body || {}), current);
    ctx.db
      .prepare(
        `UPDATE banner SET title = ?, image = ?, link_type = ?, link_url = ?, sort = ?, status = ?
         WHERE id = ?`,
      )
      .run(input.title, input.image, input.linkType, input.linkUrl, input.sort, input.status, id);
    audit(ctx, 'banner.update', { targetType: 'banner', targetId: id });
    ctx.ok(bannerView(getBannerOrThrow(ctx.db, id), { admin: true }));
  });

  router.delete('/api/admin/banners/:id', requireAdmin('content:manage'), (ctx) => {
    const id = integer(ctx.params.id, '轮播图 id', { required: true, min: 1 });
    getBannerOrThrow(ctx.db, id);
    ctx.db.prepare('DELETE FROM banner WHERE id = ?').run(id);
    audit(ctx, 'banner.delete', { targetType: 'banner', targetId: id });
    ctx.ok({ id });
  });

  // ---------------- 管理端：资讯 ----------------
  router.get('/api/admin/news', requireAdmin('content:manage'), (ctx) => {
    const { page, pageSize, offset } = pagination(ctx.query);
    const total = ctx.db.prepare('SELECT COUNT(*) AS count FROM news').get().count;
    const rows = ctx.db
      .prepare('SELECT * FROM news ORDER BY sort ASC, id DESC LIMIT ? OFFSET ?')
      .all(pageSize, offset);
    ctx.ok({ list: rows.map((row) => newsView(row, { admin: true })), total, page, pageSize });
  });

  router.post('/api/admin/news', requireAdmin('content:manage'), (ctx) => {
    const input = readNewsInput(asObject(ctx.body || {}));
    const now = nowIso();
    const info = ctx.db
      .prepare(
        `INSERT INTO news(title, summary, content, cover, date, status, sort, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(input.title, input.summary, input.content, input.cover, input.date, input.status, input.sort, now);
    const id = Number(info.lastInsertRowid);
    audit(ctx, 'news.create', { targetType: 'news', targetId: id, detail: { title: input.title } });
    ctx.json({ code: 0, message: '资讯已创建', data: { id } }, 201);
  });

  router.put('/api/admin/news/:id', requireAdmin('content:manage'), (ctx) => {
    const id = integer(ctx.params.id, '资讯 id', { required: true, min: 1 });
    const current = getNewsOrThrow(ctx.db, id);
    const input = readNewsInput(asObject(ctx.body || {}), current);
    ctx.db
      .prepare(
        `UPDATE news SET title = ?, summary = ?, content = ?, cover = ?, date = ?, status = ?, sort = ?
         WHERE id = ?`,
      )
      .run(input.title, input.summary, input.content, input.cover, input.date, input.status, input.sort, id);
    audit(ctx, 'news.update', { targetType: 'news', targetId: id });
    ctx.ok(newsView(getNewsOrThrow(ctx.db, id), { admin: true }));
  });

  router.delete('/api/admin/news/:id', requireAdmin('content:manage'), (ctx) => {
    const id = integer(ctx.params.id, '资讯 id', { required: true, min: 1 });
    getNewsOrThrow(ctx.db, id);
    ctx.db.prepare('DELETE FROM news WHERE id = ?').run(id);
    audit(ctx, 'news.delete', { targetType: 'news', targetId: id });
    ctx.ok({ id });
  });
}

module.exports = { register };
