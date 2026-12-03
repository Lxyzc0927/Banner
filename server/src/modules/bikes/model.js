'use strict';

/** 车型/内容模块的公共视图转换：数据库下划线列 -> 接口驼峰字段。 */

function parseTags(text) {
  if (!text) return [];
  try {
    const value = JSON.parse(text);
    return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

function parseSpecs(text) {
  if (!text) return {};
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

function officialQuote(intro) {
  return String(intro || '').match(/^官方报价：([^\r\n]+)$/m)?.[1]?.trim() || null;
}

function bikeBrief(row) {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    cc: row.cc,
    price: row.price,
    officialQuote: officialQuote(row.intro),
    cover: row.cover,
    tags: parseTags(row.tags),
  };
}

function buildBannerLink(linkType, linkUrl) {
  if (!linkType || linkType === 'none') return '';
  const target = linkUrl === null || linkUrl === undefined ? '' : String(linkUrl).trim();
  if (!target) return '';
  if (linkType === 'bike') return `/bike/${target}`;
  if (linkType === 'activity') return `/activity/${target}`;
  if (linkType === 'news') return `/news/${target}`;
  return '';
}

function bannerView(row, { admin = false } = {}) {
  if (admin) {
    return {
      id: row.id,
      title: row.title,
      image: row.image,
      linkType: row.link_type,
      linkUrl: row.link_url,
      sort: row.sort,
      status: row.status,
    };
  }
  return {
    id: row.id,
    title: row.title,
    image: row.image,
    link: buildBannerLink(row.link_type, row.link_url),
    sort: row.sort,
  };
}

function newsView(row, { admin = false, detail = false } = {}) {
  const base = {
    id: row.id,
    title: row.title,
    summary: row.summary,
    cover: row.cover,
    date: row.date,
  };
  if (admin) {
    return { ...base, content: row.content, sort: row.sort, status: row.status };
  }
  return detail ? { ...base, content: row.content } : base;
}

module.exports = {
  parseTags,
  parseSpecs,
  bikeBrief,
  officialQuote,
  buildBannerLink,
  bannerView,
  newsView,
};
