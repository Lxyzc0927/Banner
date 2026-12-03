'use strict';

const { errors } = require('../../errors');
const { requireUser } = require('../../middleware');
const { integer, pagination } = require('../../validate');
const { nowIso } = require('../../time');
const { bikeBrief } = require('../bikes/model');
const { withBikePrices } = require('../bikes/pricing');

function register(router) {
  router.post('/api/bikes/:id/favorite', requireUser, async (ctx) => {
    const id = integer(ctx.params.id, '车型 id', { required: true, min: 1 });
    const bike = await (ctx.db.prepare('SELECT id FROM bike WHERE id = ? AND status = 1').get(id));
    if (!bike) throw errors.notFound('车型不存在或已下架');
    const existing = await (ctx.db
      .prepare('SELECT id FROM favorite WHERE user_id = ? AND bike_id = ?')
      .get(ctx.user.id, id));
    if (!existing) {
      await (ctx.db
        .prepare('INSERT INTO favorite(user_id, bike_id, created_at) VALUES (?, ?, ?)')
        .run(ctx.user.id, id, nowIso()));
    }
    ctx.ok({ favorited: true });
  });

  router.delete('/api/bikes/:id/favorite', requireUser, async (ctx) => {
    const id = integer(ctx.params.id, '车型 id', { required: true, min: 1 });
    await (ctx.db.prepare('DELETE FROM favorite WHERE user_id = ? AND bike_id = ?').run(ctx.user.id, id));
    ctx.ok({ favorited: false });
  });

  router.get('/api/favorites', requireUser, async (ctx) => {
    const { page, pageSize, offset } = pagination(ctx.query);
    const where = "WHERE f.user_id = ? AND b.status = 1";
    const params = [ctx.user.id];
    const total = (await (ctx.db
      .prepare(`SELECT COUNT(*) AS count FROM favorite f JOIN bike b ON b.id = f.bike_id ${where}`)
      .get(...params))).count;
    const rows = await (ctx.db
      .prepare(
        `SELECT b.* FROM favorite f JOIN bike b ON b.id = f.bike_id ${where}
         ORDER BY f.created_at DESC, f.id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, pageSize, offset));
    ctx.ok({ list: await withBikePrices(rows.map(bikeBrief)), total, page, pageSize });
  });
}

module.exports = { register };
