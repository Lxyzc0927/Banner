'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { errors } = require('../../errors');
const { config } = require('../../config');

const MAX_BYTES = 5 * 1024 * 1024;
const TYPE_EXT = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};
const ALLOWED_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp']);

/** 从 multipart/form-data 原始请求体中取出第一个 file 字段。 */
function parseFileField(buffer, contentType) {
  const match = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType || '');
  if (!match) throw errors.badRequest('上传缺少 multipart boundary');
  const boundary = Buffer.from(`--${match[1] || match[2]}`);
  const dataStart = (index) => {
    let i = index + boundary.length;
    if (buffer[i] === 13 && buffer[i + 1] === 10) i += 2;
    return i;
  };
  let cursor = buffer.indexOf(boundary);
  while (cursor !== -1) {
    const next = buffer.indexOf(boundary, dataStart(cursor));
    if (next === -1) break;
    const part = buffer.subarray(dataStart(cursor), next);
    const headEnd = part.indexOf('\r\n\r\n');
    if (headEnd !== -1) {
      const header = part.subarray(0, headEnd).toString('latin1');
      const disposition = /content-disposition:\s*form-data;[^\r\n]*/i.exec(header)?.[0] || '';
      const name = /name="([^"]*)"/i.exec(disposition)?.[1];
      const filename = /filename="([^"]*)"/i.exec(disposition)?.[1];
      if (name === 'file' && filename) {
        const mime = /content-type:\s*([^\r\n]+)/i.exec(header)?.[1]?.trim().toLowerCase() || '';
        const body = part.subarray(headEnd + 4, part.length - 2);
        return { filename, mime, body };
      }
    }
    cursor = next;
  }
  throw errors.badRequest('上传缺少 file 字段');
}

function saveUpload(ctx) {
  const file = parseFileField(ctx.rawBody || Buffer.alloc(0), ctx.req.headers['content-type']);
  let ext = path.extname(file.filename).toLowerCase();
  const mappedExt = TYPE_EXT[file.mime];
  if (!ALLOWED_EXT.has(ext) && !mappedExt) throw errors.badRequest('仅支持 jpg / png / webp 图片');
  if (mappedExt && !ALLOWED_EXT.has(ext)) ext = mappedExt;
  if (!file.body.length) throw errors.badRequest('上传文件不能为空');
  if (file.body.length > MAX_BYTES) throw errors.badRequest('单张图片不能超过 5MB');

  const now = new Date();
  const year = String(now.getFullYear());
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const dir = path.join(ctx.uploadDir || config.uploadDir, year, month);
  const name = `${crypto.randomBytes(16).toString('hex')}${ext}`;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), file.body);
  return `/uploads/${year}/${month}/${name}`;
}

module.exports = { saveUpload };
