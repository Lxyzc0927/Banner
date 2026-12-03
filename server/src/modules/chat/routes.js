'use strict';

const crypto = require('node:crypto');
const { errors } = require('../../errors');
const { requireUser } = require('../../middleware');
const { asObject, string } = require('../../validate');
const { nowIso } = require('../../time');
const { bikeBrief, parseTags } = require('../bikes/model');
const { withBikePrices } = require('../bikes/pricing');
const { answer } = require('./assistant');

const EMPTY_REPLY = '暂无相关车型信息，您可以浏览车型列表';

function extractQuestion(body) {
  if (Array.isArray(body.messages)) {
    for (let i = body.messages.length - 1; i >= 0; i -= 1) {
      const message = body.messages[i];
      if (message && message.role === 'user' && typeof message.content === 'string') {
        return message.content.trim();
      }
    }
    return '';
  }
  return typeof body.question === 'string' ? body.question.trim() : '';
}

async function matchBikes(db, question) {
  if (!question) return [];
  const rows = await (db.prepare('SELECT * FROM bike WHERE status = 1 ORDER BY sort ASC, id ASC').all());
  const keywords = [...new Set(
    question
      .toLowerCase()
      .split(/[\s,，。！？、；;:：/·\-]+/)
      .filter((word) => word.length >= 1),
  )];
  const scored = rows
    .map((row) => {
      const name = String(row.name || '').toLowerCase();
      const category = String(row.category || '').toLowerCase();
      const tags = parseTags(row.tags).map((tag) => String(tag).toLowerCase());
      let score = 0;
      for (const word of keywords) {
        if (name.includes(word)) score += 3;
        if (category.includes(word)) score += 2;
        for (const tag of tags) {
          if (tag.includes(word) || word.includes(tag)) score += 2;
        }
      }
      return { row, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.row.sort - b.row.sort || a.row.id - b.row.id);
  return scored.slice(0, 5).map((item) => item.row);
}

function register(router) {
  router.post('/api/chat', requireUser, async (ctx) => {
    const body = asObject(ctx.body || {});
    const sessionId = string(body.sessionId, 'sessionId', { max: 100 })
      || `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    let question = '';
    if (Array.isArray(body.messages)) {
      if (body.messages.length > 20) throw errors.badRequest('最多支持 20 条对话消息');
      for (const message of body.messages) {
        if (!message || typeof message !== 'object') {
          throw errors.badRequest('messages 项必须是对象');
        }
        if (!['user', 'assistant'].includes(message.role)) throw errors.badRequest('不支持的消息角色');
        string(message.content, 'message.content', { max: 2000, trim: false });
      }
      question = extractQuestion(body);
    } else {
      question = string(body.question, 'question', { max: 2000 }) || '';
    }
    if (!question) throw errors.badRequest('问题不能为空');

    const messages = Array.isArray(body.messages)
      ? body.messages.map(({ role, content }) => ({ role, content }))
      : [{ role: 'user', content: question }];
    const result = await answer(ctx.db, messages);
    const bikes = result?.bikes ?? await matchBikes(ctx.db, question);
    const reply = result?.reply ?? (bikes.length
      ? `为您找到以下相关车型：${bikes.map((row) => row.name).join('、')}`
      : EMPTY_REPLY);
    await (ctx.db
      .prepare(
        `INSERT INTO chat_log(user_id, session_id, question, answer, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(ctx.user.id, sessionId, question, reply, nowIso()));

    ctx.ok({ reply, answer: reply, sessionId, bikes: await withBikePrices(bikes.map(bikeBrief)) });
  });
}

module.exports = { register, matchBikes, EMPTY_REPLY };
