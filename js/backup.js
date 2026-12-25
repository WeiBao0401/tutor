// 备份：所有记录只在这台手机上，删掉主屏幕图标就没了。导出成一个文件存到“文件”或发给自己；换手机、重装后再导入。
// 连接信息（中转站地址、Poe Key、豆包语音的 APP ID 和 Access Token）不进备份文件：那是钥匙，文件可能被转发。
//   exportAll(ctx) -> Promise<{ blob, name, counts }>
//   importAll(ctx, file) -> Promise<counts>      按 id 合并，同 id 的以备份里的为准
//   shareFile(blob, name) -> Promise<'shared' | 'downloaded' | 'cancelled' | 'blocked'>
//   canShareFiles() -> boolean                   有系统分享面板、能把文件交给它（iPhone 上有；从面板里也能打印）
import { STORES } from './store.js';
import { dateText } from './dom.js';

const KV_KEYS = ['settings', 'profile', 'spend'];
export const SECRETS = ['poeKey', 'poeUrl', 'doubaoAppId', 'doubaoToken'];   // stay on this phone
const DATA_STORES = STORES.filter(s => s !== 'kv');

export async function exportAll(ctx) {
  const out = { app: 'taotao-tutor', version: ctx.version, at: Date.now(), kv: {} };
  for (const k of KV_KEYS) {
    let v = await ctx.store.kv.get(k).catch(() => null);
    if (k === 'settings' && v) { v = { ...v }; for (const secret of SECRETS) delete v[secret]; }
    if (v !== null && v !== undefined) out.kv[k] = v;
  }
  const counts = {};
  for (const s of DATA_STORES) { out[s] = await ctx.store.all(s).catch(() => []); counts[s] = out[s].length; }
  const blob = new Blob([JSON.stringify(out)], { type: 'application/json' });
  return { blob, name: `taotao-backup-${dateText(Date.now())}.json`, counts };
}

export async function importAll(ctx, file) {
  const text = await file.text();
  let data;
  try { data = JSON.parse(text); } catch (e) { throw new Error('这个文件不是备份文件。'); }
  if (!data || data.app !== 'taotao-tutor') throw new Error('这个文件不是桃桃学习助手的备份。');
  const counts = {};
  for (const s of DATA_STORES) {
    const rows = Array.isArray(data[s]) ? data[s] : [];
    counts[s] = 0;
    for (const row of rows) { if (row && row.id) { await ctx.store.put(s, row); counts[s]++; } }
  }
  const kv = data.kv || {};
  if (kv.profile) await ctx.store.kv.set('profile', kv.profile);
  if (kv.spend) await ctx.store.kv.set('spend', kv.spend);
  if (kv.settings) {   // keep this phone's connection, take the rest
    const cur = ctx.settings();
    const mine = Object.fromEntries(SECRETS.map(k => [k, cur[k] || '']));
    await ctx.saveSettings({ ...kv.settings, ...mine });
  }
  return counts;
}

export function canShareFiles() {
  try { return !!(navigator.share && navigator.canShare && navigator.canShare({ files: [new File(['%PDF'], 'a.pdf', { type: 'application/pdf' })] })); } catch (e) { return false; }
}

export async function shareFile(blob, name, type = blob.type) {
  const file = new File([blob], name, { type });
  let can = false;
  try { can = !!(navigator.share && navigator.canShare && navigator.canShare({ files: [file] })); } catch (e) { can = false; }
  if (!can) { downloadFile(blob, name); return 'downloaded'; }   // a desktop browser
  try {
    await navigator.share({ files: [file], title: name });
    return 'shared';
  } catch (e) {
    if (e && e.name === 'AbortError') return 'cancelled';
    // The iPhone only opens the share sheet straight from a tap. If preparing the file took too long the tap is
    // used up; no automatic download here (it may be dropped silently): the caller asks for one more tap.
    return 'blocked';
  }
}

export function downloadFile(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
