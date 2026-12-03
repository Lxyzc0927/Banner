'use strict';

const RATE_URL = 'https://api.frankfurter.dev/v2/rates?base=CNY';
const chinaDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' });
let rates = new Map();
let refreshAt = 0;
let pending;

async function loadRates() {
  if (pending) return pending;
  if (Date.now() < refreshAt) return rates;

  pending = (async () => {
    try {
      const response = await fetch(RATE_URL, { signal: AbortSignal.timeout(4000) });
      if (!response.ok) throw new Error('汇率服务请求失败');
      const result = await response.json();
      const next = new Map(result.filter((item) => item.base === 'CNY' &&
        /^[A-Z]{3}$/.test(item.quote) && /^\d{4}-\d{2}-\d{2}$/.test(item.date) &&
        Number.isFinite(item.rate) && item.rate > 0).map((item) => [item.quote, item]));
      if (!next.size) throw new Error('汇率服务没有返回有效数据');
      rates = new Map([...rates, ...next]);
      const now = new Date();
      const tomorrow = new Date(now.getTime() + 86_400_000);
      const rollover = Date.parse(chinaDate.format(tomorrow) + 'T00:00:00+08:00');
      refreshAt = Math.min(now.getTime() + 15 * 60_000, rollover);
    } catch {
      refreshAt = Date.now() + 60_000;
    }
    return rates;
  })().finally(() => { pending = undefined; });
  return pending;
}

async function withBikePrices(bikes) {
  const quotes = bikes.map((bike) => bike.officialQuote?.match(
    /(?:^|[·\s])([A-Z]{3})\s+((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)(?=\s|[（(]|$)/,
  ));
  const snapshot = quotes.some((quote) => quote && quote[1] !== 'CNY') ? await loadRates() : null;

  return bikes.map((bike, index) => {
    const quote = quotes[index];
    if (!quote) {
      return { ...bike, priceCny: !bike.officialQuote && bike.price > 0 ? bike.price : null };
    }
    const [, priceCurrency, originalPrice] = quote;
    const amount = Number(originalPrice.replaceAll(',', ''));
    const rate = priceCurrency === 'CNY' ? { rate: 1, date: null } : snapshot.get(priceCurrency);
    const fen = rate ? Math.round((amount / rate.rate) * 100) : null;
    return {
      ...bike,
      priceCny: Number.isSafeInteger(fen) && fen > 0 ? fen : null,
      priceCurrency,
      originalPrice,
      exchangeRateDate: rate?.date ?? null,
    };
  });
}

module.exports = { withBikePrices };
