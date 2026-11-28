/**
 * 意圖理解：把「有沒有 300 元以下的除濕機或電風扇？」這類自然語言
 * 轉成結構化條件：{ terms, synonyms, maxPrice, minPrice, prefer, summary }
 *
 * 兩層：
 *  1. 規則解析（永遠執行，免費、不用網路）
 *  2. AI 解析（設定 OPENAI_API_KEY 才啟用，gpt-4o-mini；失敗會自動退回規則解析）
 */
import { PREFER_PATTERNS } from './config.js';

// ---------- 中文數字 ----------
const DIGIT = { 零: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const UNIT = { 十: 10, 百: 100, 千: 1000 };
export function cnToNumber(s) {
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  let total = 0, cur = 0, sawUnit = false;
  for (const ch of s) {
    if (ch in DIGIT) cur = DIGIT[ch];
    else if (ch in UNIT) { total += (cur || 1) * UNIT[ch]; cur = 0; sawUnit = true; }
    else return NaN;
  }
  // 「三百五」→ 350（最後一位省略單位）
  // 省略單位的尾數：「三百五」= 350、「一千二」= 1200
  if (sawUnit && cur) total += cur * (/千[零一二兩三四五六七八九]$/.test(s) ? 100 : /百[零一二兩三四五六七八九]$/.test(s) ? 10 : 1);
  else total += cur;
  return total || NaN;
}

const NUM = '(\\d+(?:\\.\\d+)?|[零一二兩三四五六七八九十百千]+)';
const MONEY = '(?:元|塊錢|塊|NT\\$?|台幣)?';

function extractPrice(text) {
  let max = null, min = null, rest = text;
  const take = (re, fn) => {
    rest = rest.replace(re, (...m) => { fn(m); return ' '; });
  };
  // 範圍：200到500 / 200~500
  take(new RegExp(`${NUM}\\s*${MONEY}\\s*(?:到|至|~|～|-|–)\\s*${NUM}\\s*${MONEY}`, 'g'), (m) => {
    const a = cnToNumber(m[1]), b = cnToNumber(m[2]);
    if (!isNaN(a) && !isNaN(b)) { min = Math.min(a, b); max = Math.max(a, b); }
  });
  // 低於 / 不超過 / 最多 NUM
  take(new RegExp(`(?:低於|不超過|少於|小於|最多|預算(?:是|約|大概)?|不要超過)\\s*${NUM}\\s*${MONEY}`, 'g'), (m) => {
    const v = cnToNumber(m[1]); if (!isNaN(v)) max = v;
  });
  // 高於 / 至少 NUM
  take(new RegExp(`(?:高於|超過|至少|大於)\\s*${NUM}\\s*${MONEY}`, 'g'), (m) => {
    const v = cnToNumber(m[1]); if (!isNaN(v)) min = v;
  });
  // NUM 以下 / 以內
  take(new RegExp(`${NUM}\\s*${MONEY}\\s*(?:以下|以內|之內|內|不到|為限)`, 'g'), (m) => {
    const v = cnToNumber(m[1]); if (!isNaN(v)) max = v;
  });
  // NUM 以上
  take(new RegExp(`${NUM}\\s*${MONEY}\\s*(?:以上|起跳|起)`, 'g'), (m) => {
    const v = cnToNumber(m[1]); if (!isNaN(v)) min = v;
  });
  // 單獨出現「200元」→ 當成預算上限的概略值（+20%）
  if (max === null && min === null) {
    take(new RegExp(`${NUM}\\s*(?:元|塊錢|塊|NT\\$?|台幣)(?:左右|上下)?`, 'g'), (m) => {
      const v = cnToNumber(m[1]); if (!isNaN(v)) max = Math.round(v * 1.2);
    });
  }
  if (/免費|不用錢|送我|贈送|白送/.test(rest)) { max = 0; rest = rest.replace(/免費|不用錢|送我|贈送|白送/g, ' '); }
  return { max, min, rest };
}

const FILLER_LEAD = /^(?:請問|請問有|有沒有人|有沒有|有没有|有人在賣|有人賣|有人有|我想要找|我想要|我想找|我想買|我要找|我要買|我要|想要找|想要|想找|想買|幫我找|幫我|找一下|找|買|需要|有)+/;
const FILLER_TAIL = /(?:的話|之類的|之類|那種|這類|等等|一類|嗎|呢|啊|吧|喔|哦|呀)+$/;
const NOISE = /快考試了|快要考試了|快考試|附近的?|同棟的?|很近的?|便宜的?|划算的?|現在|今天|今晚|馬上|立刻|立即|趕快|急需|比較|一些|一個|一台|一張|一本|一件|二手|的東西|東西|可以|能夠|能取貨|能取|可取貨|可取|取貨|面交|能面交/g;

export function ruleIntent(query) {
  const q = String(query || '').normalize('NFKC').trim();
  const prefer = {
    cheap: PREFER_PATTERNS.cheap.test(q),
    nearby: PREFER_PATTERNS.nearby.test(q),
    immediate: PREFER_PATTERNS.immediate.test(q),
  };
  const { max, min, rest } = extractPrice(q);

  const terms = rest
    .replace(NOISE, ' ')
    .split(/[，,。？?！!、;；\s或和跟及與還是以及]+/)
    .map((t) => t.replace(FILLER_LEAD, '').replace(FILLER_TAIL, '').replace(/^的+|的+$/g, '').trim())
    .filter((t) => t.length >= 1 && !/^[\d.]+$/.test(t) && !/^(?:東西|物品|商品|貨|物|好物|二手物品)$/.test(t))
    .filter((t, i, a) => a.indexOf(t) === i)
    .slice(0, 6);

  return { raw: q, terms, synonyms: [], maxPrice: max, minPrice: min, prefer, source: 'rules' };
}

// ---------- AI 意圖解析（gpt-4o-mini）----------
const cache = new Map(); // 簡單快取：同一句話不重複花錢
const CACHE_MAX = 300;

const SYSTEM = `你是校園宿舍二手交易平台的搜尋助理。請把買家的需求轉成 JSON，欄位：
{"terms": 買家想找的商品(陣列，每個是簡短名詞，例如["除濕機","電風扇"]；若是教科書要包含科目，例如"財務管理 課本"),
 "synonyms": 語意相近或可替代的商品/用詞(陣列，最多8個，例如搜"除濕機"可給["乾燥機","防潮"]),
 "max_price": 預算上限整數(新台幣)或null,
 "min_price": 價格下限整數或null,
 "prefer": {"cheap": 想要便宜/划算, "nearby": 想要附近/同棟, "immediate": 很急/想立刻取貨} (布林),
 "summary": 用一句繁體中文白話說明你理解的需求(30字內)}
只輸出 JSON，不要多餘文字。`;

async function callOpenAI(content) {
  const r = await fetch(`${process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1'}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content }],
    }),
    signal: AbortSignal.timeout(9000),
  });
  if (!r.ok) throw new Error(`OpenAI ${r.status}`);
  return JSON.parse((await r.json()).choices[0].message.content);
}

function mergeAi(base, ai, source) {
  const arr = (x) => (Array.isArray(x) ? x.map((s) => String(s).trim()).filter(Boolean) : []);
  const num = (x) => (Number.isFinite(Number(x)) && x !== null && x !== '' ? Number(x) : null);
  const terms = arr(ai.terms).slice(0, 6);
  return {
    ...base,
    terms: terms.length ? terms : base.terms,
    synonyms: arr(ai.synonyms).slice(0, 8),
    maxPrice: base.maxPrice ?? num(ai.max_price),
    minPrice: base.minPrice ?? num(ai.min_price),
    prefer: {
      cheap: base.prefer.cheap || Boolean(ai.prefer?.cheap),
      nearby: base.prefer.nearby || Boolean(ai.prefer?.nearby),
      immediate: base.prefer.immediate || Boolean(ai.prefer?.immediate),
    },
    summary: typeof ai.summary === 'string' ? ai.summary.slice(0, 80) : undefined,
    source,
  };
}

export const aiAvailable = () => Boolean(process.env.OPENAI_API_KEY);

export async function parseIntent(query) {
  const base = ruleIntent(query);
  if (!aiAvailable() || !base.raw) return base;
  if (cache.has(base.raw)) return cache.get(base.raw);
  try {
    const intent = mergeAi(base, await callOpenAI(`買家說：${base.raw}`), 'ai');
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
    cache.set(base.raw, intent);
    return intent;
  } catch (err) {
    console.warn('AI 意圖解析失敗，改用規則：', err.message);
    return base;
  }
}

/** 圖片搜尋：用視覺模型辨識圖中的物品，轉成搜尋條件 */
export async function parseImageIntent(buffer, mime, hint = '') {
  if (!aiAvailable()) throw Object.assign(new Error('圖片搜尋需要設定 OPENAI_API_KEY'), { status: 501 });
  const content = [
    {
      type: 'text',
      text: `買家上傳了一張圖片想找「外觀相似或功能相近」的二手商品。請辨識圖中主要物品，terms 填商品名稱與類別(例如["收納櫃","置物架"])，synonyms 填相近替代品。${hint ? '買家補充：' + hint : ''}`,
    },
    { type: 'image_url', image_url: { url: `data:${mime};base64,${buffer.toString('base64')}` } },
  ];
  const ai = await callOpenAI(content);
  return mergeAi(ruleIntent(hint), ai, 'ai-image');
}
