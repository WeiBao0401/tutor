// Spend bookkeeping: estimates what each Poe reply cost from its token usage and keeps a per-month, per-task tally
// on the phone. There is no cap (Wei: quality first); 设置 only shows the estimate.
//   costUSD(usage, model) -> number
//   createSpend({ kv, now }) -> { load(), record(usage, task, model) -> usd, canSpend() -> true, month() -> { month, usd, byTask }, saved() }
// kv: { get(key) -> Promise, set(key, value) -> Promise }. kv 'spend' = { months: { 'YYYY-MM': { task: usd } } }, last 6 months.
import { PRICES_USD, FALLBACK_PRICE_USD } from './config.js';

export function costUSD(usage, model = '') {
  if (!usage || typeof usage !== 'object') return 0;
  const p = Array.isArray(PRICES_USD[model]) ? PRICES_USD[model] : FALLBACK_PRICE_USD;
  const inT = Math.max(0, Number(usage.prompt_tokens ?? usage.input_tokens) || 0);
  const outT = Math.max(0, Number(usage.completion_tokens ?? usage.output_tokens) || 0);
  return (inT * p[0] + outT * p[1]) / 1e6;
}

const ym = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

export function createSpend({ kv, now = () => new Date() } = {}) {
  let data = { months: {} };
  let pending = Promise.resolve();
  const save = () => { pending = pending.then(() => (kv ? kv.set('spend', data) : null)).catch(() => {}); };
  return {
    async load() {
      try { const d = kv ? await kv.get('spend') : null; if (d && typeof d === 'object' && d.months) data = d; } catch (e) { /* start empty */ }
    },
    record(usage, task = '', model = '') {
      const usd = costUSD(usage, model);
      if (!(usd > 0)) return 0;
      const m = ym(new Date(now()));
      const row = data.months[m] || (data.months[m] = {});
      row[task || 'other'] = (Number(row[task || 'other']) || 0) + usd;
      const keys = Object.keys(data.months).sort();
      for (const k of keys.slice(0, Math.max(0, keys.length - 6))) delete data.months[k];
      save();
      return usd;
    },
    canSpend: () => true,
    month() {
      const m = ym(new Date(now()));
      const byTask = { ...(data.months[m] || {}) };
      return { month: m, usd: Object.values(byTask).reduce((a, b) => a + (Number(b) || 0), 0), byTask };
    },
    saved: () => pending,
  };
}
