'use strict';

const { errors } = require('../../errors');
const { requireAdmin, optionalUser } = require('../../middleware');
const { asObject, string, integer, number, enumValue, pagination } = require('../../validate');
const { nowIso } = require('../../time');
const { transactionAsync } = require('../../db');
const { audit } = require('../../audit');
const { bikeBrief, parseTags, parseSpecs } = require('./model');
const { withBikePrices } = require('./pricing');
const { saveUpload } = require('./upload');

const SPEC_KEYS = ['power', 'torque', 'weight', 'seatHeight', 'tank'];
const SORTS = ['price_asc', 'price_desc'];
const TIERS = ['entry', 'mid', 'big'];

function tierOf(cc) {
  if (cc === null || cc === undefined) return null;
  if (cc <= 250) return 'entry';
  if (cc >= 300 && cc <= 499) return 'mid';
  return 'big';
}

async function getBikeOrThrow(db, id) {
  const row = await (db.prepare('SELECT * FROM bike WHERE id = ?').get(id));
  if (!row) throw errors.notFound('车型不存在');
  return row;
}

async function bikeDetail(db, row, userId) {
  const specs = parseSpecs(row.specs);
  const detail = { ...bikeBrief(row) };
  for (const key of SPEC_KEYS) detail[key] = specs[key] ?? null;
  detail.images = (await (db
    .prepare('SELECT url FROM bike_image WHERE bike_id = ? ORDER BY sort ASC, id ASC')
    .all(row.id)))
    .map((image) => image.url);
  detail.desc = row.intro ?? null;
  detail.favorited = userId
    ? Boolean(await (db.prepare('SELECT 1 FROM favorite WHERE user_id = ? AND bike_id = ?').get(userId, row.id)))
    : false;
  return detail;
}

async function replaceImages(db, bikeId, images) {
  await (db.prepare('DELETE FROM bike_image WHERE bike_id = ?').run(bikeId));
  const insert = db.prepare(
    'INSERT INTO bike_image(bike_id, url, type, sort, created_at) VALUES (?, ?, 1, ?, ?)',
  );
  const now = nowIso();
  for (const [index, url] of images.entries()) {
    await insert.run(bikeId, url, index, now);
  }
}

function readBikeInput(body, base = null) {
  const source = base || {};
  const has = (key) => Object.prototype.hasOwnProperty.call(body, key);
  const name = has('name')
    ? string(body.name, '车型名称', { required: true, min: 1, max: 120 })
    : source.name;
  const category = has('category')
    ? string(body.category, '车型类别', { required: true, min: 1, max: 60 })
    : source.category;
  const cc = has('cc') ? integer(body.cc, '排量', { min: 0, defaultValue: null }) : source.cc ?? null;
  const tags = has('tags') && Array.isArray(body.tags)
    ? body.tags.filter((item) => typeof item === 'string')
    : source.tags ? parseTags(source.tags) : [];
  const price = has('price')
    ? integer(body.price, '价格', { required: true, min: 0 })
    : source.price;
  const specs = {};
  for (const key of SPEC_KEYS) {
    const value = has(key) ? body[key] : (parseSpecs(source.specs)[key] ?? null);
    specs[key] = value === null || value === undefined ? null : number(value, key, { min: 0 });
  }
  const intro = has('desc')
    ? string(body.desc, '车型描述', { max: 20000, trim: false })
    : source.intro ?? null;
  const cover = has('cover') ? string(body.cover, '封面地址', { max: 500 }) : source.cover ?? null;
  const status = has('status')
    ? integer(body.status, 'status', { min: 0, max: 1, defaultValue: 1 })
    : source.status ?? 1;
  const sort = has('sort') ? integer(body.sort, 'sort', { min: 0, defaultValue: 0 }) : source.sort ?? 0;
  const images = has('images') && Array.isArray(body.images)
    ? body.images.filter((item) => typeof item === 'string')
    : null;
  if (!name) throw errors.badRequest('车型名称不能为空');
  if (!category) throw errors.badRequest('车型类别不能为空');
  if (!Number.isInteger(price) || price < 0) throw errors.badRequest('价格必须是非负整数（单位分）');
  return { name, category, cc, tags, price, specs, intro, cover, status, sort, images };
}

function register(router) {
  // 注意：/api/bikes/filters 与 /api/bikes/hot 必须注册在 /api/bikes/:id 之前
  router.get('/api/bikes/filters', async (ctx) => {
    const rows = await (ctx.db.prepare("SELECT category, cc, tags FROM bike WHERE status = 1").all());
    const categories = [...new Set(rows.map((row) => row.category).filter(Boolean))].sort();
    const tags = [...new Set(rows.flatMap((row) => parseTags(row.tags)))].sort();
    const displacements = [...new Set(rows.map((row) => Number(row.cc)).filter((cc) => cc > 0))]
      .sort((a, b) => a - b);
    ctx.ok({ categories, tags, displacements });
  });

  router.get('/api/bikes/hot', async (ctx) => {
    const limit = integer(ctx.query.limit, 'limit', { min: 1, max: 50, defaultValue: 4 });
    const rows = await (ctx.db
      .prepare('SELECT * FROM bike WHERE status = 1 ORDER BY sort ASC, id ASC LIMIT ?')
      .all(limit));
    ctx.ok(await withBikePrices(rows.map(bikeBrief)));
  });

  router.get('/api/bikes', async (ctx) => {
    const { page, pageSize, offset } = pagination(ctx.query);
    const keyword = string(ctx.query.keyword, 'keyword', { max: 50 });
    const category = string(ctx.query.category, 'category', { max: 60 });
    const cc = integer(ctx.query.cc, 'cc', { min: 0, defaultValue: null });
    const ccBand = integer(ctx.query.ccBand, 'ccBand', { min: 0, max: Number.MAX_SAFE_INTEGER - 100 });
    if (ccBand !== null && ccBand % 100 !== 0) throw errors.badRequest('排量区间起点必须是 100 的倍数');
    const tier = enumValue(ctx.query.tier, 'tier', TIERS, { defaultValue: null });
    const sort = enumValue(ctx.query.sort, 'sort', SORTS, { defaultValue: null });
    const tagList = (ctx.query.tags || '').split(',').map((tag) => tag.trim()).filter(Boolean);

    let minPrice = null;
    let maxPrice = null;
    if (ctx.query.minPrice !== undefined && ctx.query.minPrice !== '') {
      minPrice = number(ctx.query.minPrice, 'minPrice', { min: 0 });
    }
    if (ctx.query.maxPrice !== undefined && ctx.query.maxPrice !== '') {
      maxPrice = number(ctx.query.maxPrice, 'maxPrice', { min: 0 });
    }
    if (minPrice !== null && maxPrice !== null && minPrice > maxPrice) {
      throw errors.badRequest('minPrice 不能大于 maxPrice');
    }

    const where = ['b.status = 1'];
    const params = [];
    if (keyword) {
      where.push('(b.name LIKE ? OR b.category LIKE ?)');
      const like = `%${keyword}%`;
      params.push(like, like);
    }
    if (category) {
      where.push('b.category = ?');
      params.push(category);
    }
    if (cc) {
      where.push('b.cc = ?');
      params.push(cc);
    }
    if (ccBand !== null) {
      where.push('b.cc > 0 AND b.cc >= ? AND b.cc < ?');
      params.push(ccBand, ccBand + 100);
    }
    if (tier === 'entry') {
      where.push('b.cc <= 250');
    } else if (tier === 'mid') {
      where.push('b.cc >= 300 AND b.cc <= 499');
    } else if (tier === 'big') {
      where.push('b.cc >= 500');
    }
    for (const tag of tagList) {
      where.push('b.tags LIKE ?');
      params.push(`%"${tag.replace(/[%"\\]/g, '\\$&')}"%`);
    }
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const orderSql = 'ORDER BY b.sort ASC, b.id ASC';
    if (sort || minPrice !== null || maxPrice !== null) {
      const rows = await ctx.db.prepare(`SELECT b.* FROM bike b ${whereSql} ${orderSql}`).all(...params);
      const minFen = minPrice === null ? 0 : Math.round(minPrice * 100);
      const maxFen = maxPrice === null ? Infinity : Math.round(maxPrice * 100);
      let bikes = await withBikePrices(rows.map(bikeBrief));
      if (minPrice !== null || maxPrice !== null) {
        bikes = bikes.filter((bike) => bike.priceCny !== null && bike.priceCny >= minFen && bike.priceCny <= maxFen);
      }
      if (sort) {
        const direction = sort === 'price_asc' ? 1 : -1;
        bikes.sort((a, b) => {
          if (a.priceCny === null || b.priceCny === null) {
            return Number(a.priceCny === null) - Number(b.priceCny === null) || a.id - b.id;
          }
          return direction * (a.priceCny - b.priceCny) || a.id - b.id;
        });
      }
      ctx.ok({ list: bikes.slice(offset, offset + pageSize), total: bikes.length, page, pageSize });
      return;
    }

    const total = (await ctx.db.prepare(`SELECT COUNT(*) AS count FROM bike b ${whereSql}`).get(...params)).count;
    const rows = await ctx.db.prepare(`SELECT b.* FROM bike b ${whereSql} ${orderSql} LIMIT ? OFFSET ?`)
      .all(...params, pageSize, offset);
    ctx.ok({ list: await withBikePrices(rows.map(bikeBrief)), total, page, pageSize });
  });

  router.get('/api/bikes/:id', optionalUser, async (ctx) => {
    const id = integer(ctx.params.id, '车型 id', { required: true, min: 1 });
    const row = await (ctx.db.prepare('SELECT * FROM bike WHERE id = ? AND status = 1').get(id));
    if (!row) throw errors.notFound('车型不存在或已下架');
    const detail = await bikeDetail(ctx.db, row, ctx.user?.id || null);
    const [priced] = await withBikePrices([detail]);
    ctx.ok(priced);
  });

  // ---------------- 管理端：车型 CRUD ----------------
  router.get('/api/admin/bikes', requireAdmin('content:manage'), async (ctx) => {
    const { page, pageSize, offset } = pagination(ctx.query);
    const keyword = string(ctx.query.keyword, 'keyword', { max: 50 });
    const category = string(ctx.query.category, 'category', { max: 60 });
    const where = [];
    const params = [];
    if (keyword) {
      where.push('(name LIKE ? OR category LIKE ?)');
      const like = `%${keyword}%`;
      params.push(like, like);
    }
    if (category) {
      where.push('category = ?');
      params.push(category);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (await (ctx.db.prepare(`SELECT COUNT(*) AS count FROM bike ${whereSql}`).get(...params))).count;
    const rows = await (ctx.db
      .prepare(`SELECT * FROM bike ${whereSql} ORDER BY sort ASC, id ASC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, offset));
    const pricedBikes = await withBikePrices(rows.map(bikeBrief));
    ctx.ok({
      list: pricedBikes.map((bike, index) => ({
        ...bike,
        intro: rows[index].intro,
        status: rows[index].status,
        sort: rows[index].sort,
        specs: parseSpecs(rows[index].specs),
      })),
      total,
      page,
      pageSize,
    });
  });

  router.post('/api/admin/bikes', requireAdmin('content:manage'), async (ctx) => {
    const input = readBikeInput(asObject(ctx.body || {}));
    const id = await transactionAsync(ctx.db, async () => {
      const now = nowIso();
      const info = await (ctx.db
        .prepare(
          `INSERT INTO bike(name, category, cc, tier, tags, price, specs, intro, cover, status, sort, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.name,
          input.category,
          input.cc,
          tierOf(input.cc),
          JSON.stringify(input.tags),
          input.price,
          JSON.stringify(input.specs),
          input.intro,
          input.cover,
          input.status,
          input.sort,
          now,
        ));
      const bikeId = Number(info.lastInsertRowid);
      if (input.images) await (replaceImages(ctx.db, bikeId, input.images));
      return bikeId;
    });
    audit(ctx, 'bike.create', { targetType: 'bike', targetId: id, detail: { name: input.name } });
    ctx.json({ code: 0, message: '车型已创建', data: { id } }, 201);
  });

  router.get('/api/admin/bikes/:id', requireAdmin('content:manage'), async (ctx) => {
    const id = integer(ctx.params.id, '车型 id', { required: true, min: 1 });
    const row = await (getBikeOrThrow(ctx.db, id));
    ctx.ok(await (bikeDetail(ctx.db, row, null)));
  });

  router.put('/api/admin/bikes/:id', requireAdmin('content:manage'), async (ctx) => {
    const id = integer(ctx.params.id, '车型 id', { required: true, min: 1 });
    const current = await (getBikeOrThrow(ctx.db, id));
    const input = readBikeInput(asObject(ctx.body || {}), current);
    await transactionAsync(ctx.db, async () => {
      await (ctx.db
        .prepare(
          `UPDATE bike SET name = ?, category = ?, cc = ?, tier = ?, tags = ?, price = ?, specs = ?,
                  intro = ?, cover = ?, status = ?, sort = ? WHERE id = ?`,
        )
        .run(
          input.name,
          input.category,
          input.cc,
          tierOf(input.cc),
          JSON.stringify(input.tags),
          input.price,
          JSON.stringify(input.specs),
          input.intro,
          input.cover,
          input.status,
          input.sort,
          id,
        ));
      if (input.images) await (replaceImages(ctx.db, id, input.images));
    });
    audit(ctx, 'bike.update', { targetType: 'bike', targetId: id });
    ctx.ok(await (bikeDetail(ctx.db, await (getBikeOrThrow(ctx.db, id)), null)));
  });

  router.delete('/api/admin/bikes/:id', requireAdmin('content:manage'), async (ctx) => {
    const id = integer(ctx.params.id, '车型 id', { required: true, min: 1 });
    await (getBikeOrThrow(ctx.db, id));
    await (ctx.db.prepare('DELETE FROM bike WHERE id = ?').run(id));
    audit(ctx, 'bike.delete', { targetType: 'bike', targetId: id });
    ctx.ok({ id });
  });
}

module.exports = { register, tierOf, bikeDetail };
