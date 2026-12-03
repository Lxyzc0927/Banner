'use strict';

const crypto = require('node:crypto');
const { config } = require('./config');
const { verifyToken } = require('./auth');
const { errors } = require('./errors');

const HEADER = Buffer.from('BANNER-CRED\x01', 'binary');
const MAX_FILE_SIZE = 8192;

function encryptionKey() {
  return crypto.createHmac('sha256', config.jwt.secret).update('banner-admin-credential-v1').digest();
}

function sealCredential(token) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  cipher.setAAD(HEADER);
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return Buffer.concat([HEADER, iv, cipher.getAuthTag(), encrypted]);
}

function openCredential(file) {
  let token;
  try {
    if (!Buffer.isBuffer(file) || file.length <= HEADER.length + 28 || file.length > MAX_FILE_SIZE ||
        !file.subarray(0, HEADER.length).equals(HEADER)) throw new Error('format');
    const offset = HEADER.length;
    const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), file.subarray(offset, offset + 12));
    decipher.setAAD(HEADER);
    decipher.setAuthTag(file.subarray(offset + 12, offset + 28));
    token = Buffer.concat([decipher.update(file.subarray(offset + 28)), decipher.final()]).toString('utf8');
  } catch {
    throw errors.unauthorized('凭据文件无效或已损坏');
  }
  const payload = verifyToken(token);
  if (payload.type !== 'admin') throw errors.unauthorized('凭据文件的登录身份不匹配');
  return { token, payload };
}

module.exports = { sealCredential, openCredential, MAX_FILE_SIZE };
