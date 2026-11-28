/**
 * 比對 + 綜合排序。
 * 輸入：候選商品（含 images / tags）、意圖（intent）、買家所在宿舍、排序方式
 * 輸出：依排序方式排好的結果，每筆多一個 `match` 欄位說明為什麼推薦。
 */
import {
  WEIGHTS, PREFER_BOOST, RELEVANCE_GATE, DORM_ZONES, DISTANCE_SCORE, BADGE_TAGS,
  CONDITION_RULES, CONDITION_DEFAULT, SYNONYM_GROUPS,
} from './config.js';

const DAY = 86400000;

// ---------- 文字相符 ----------
function bigrams(s) {
  const out = new Set();
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2));
  return out;
}

/** 一個搜尋詞 → 它的所有變體（本身、同義詞）與各自的權重 */
function expandTerm(term, aiSynonyms) {
  const variants = new Map([[term, 1]]);
  for (const group of SYNONYM_GROUPS) {
    const hit = group.some((m) => m === term || (m.length >= 2 && term.includes(m)) || (term.length >= 2 && m.includes(term)));
    if (hit) for (const m of group) if (!variants.has(m)) variants.set(m, 0.75);
  }
  for (const s of aiSynonyms) {
    // AI 給的相近詞，只加到「與該詞有關聯」的搜尋詞上；單一搜尋詞時全加
    if (!variants.has(s)) variants.set(s, 0.7);
  }
  return variants;
}

/** 把「財金系財務管理課本」拆成 類別(課本) + 內容(財金系財務管理) */
function splitCategory(term) {
  let best = null;
  for (const group of SYNONYM_GROUPS) {
    for (const m of group) {
      if (m.length >= 2 && term.length > m.length && term.includes(m) && (!best || m.length > best.member.length)) {
        const rest = term.replace(m, '').trim();
        if (rest.length >= 2) best = { member: m, group, rest };
      }
    }
  }
  return best;
}

/** 簡寫比對：「財管」的每個字依序出現在「財務管理」裡 */
function isAbbrev(abbr, text) {
  const chars = [...abbr];
  if (chars.length < 2 || new Set(chars).size !== chars.length) return false;
  let pos = 0;
  for (const c of chars) {
    pos = text.indexOf(c, pos);
    if (pos < 0) return false;
    pos++;
  }
  return true;
}

function scoreVariant(v, name, tags, desc, haystack, strict = false, fuzzK = 0.65) {
  if (v.length === 1) return name.includes(v) ? 0.8 : 0;
  if (name.includes(v)) return 1;
  if (tags.some((t) => t.includes(v) || v.includes(t))) return 0.9;
  if (strict) return 0; // 同義詞只看名稱與標籤，避免「描述裡剛好提到」造成誤判
  if (desc.includes(v)) return 0.6;
  // 模糊：搜尋詞的二字組有多少比例出現在商品文字中（「財管課本」≈「財務管理課本」）
  if (v.length < 4) return 0; // 太短的詞不做模糊比對（「電風扇」不該符合「風扇故障」）
  const bg = bigrams(v);
  if (!bg.size) return 0;
  let hit = 0;
  for (const b of bg) if (haystack.includes(b)) hit++;
  const cov = hit / bg.size;
  return cov >= 0.5 ? cov * fuzzK : 0;
}

function textMatch(good, terms, expanded) {
  const name = good.name.toLowerCase();
  const desc = (good.description || '').toLowerCase();
  const tags = good.tags.map((t) => t.toLowerCase());
  const haystack = `${name} ${tags.join(' ')} ${desc}`;
  let best = 0;
  const matched = [];
  for (const term of terms) {
    let termBest = 0, via = null;
    const split = splitCategory(term);
    for (const [variant, w] of expanded.get(term)) {
      // 有拆出類別時，類別同義詞交給下面的「類別＋內容」組合評分，避免所有同類商品都拿高分
      if (split && variant !== term && split.group.includes(variant)) continue;
      const s = scoreVariant(variant.toLowerCase(), name, tags, desc, haystack, w < 1) * w;
      if (s > termBest) { termBest = s; via = variant; }
    }
    // 「財金系財務管理課本」= 類別「課本」+ 具體內容「財金系財務管理」：兩者都符合才是最佳結果
    if (split) {
      let cat = 0, catVia = null;
      for (const [variant, w] of expanded.get(term)) {
        if (!split.group.includes(variant)) continue;
        const c = scoreVariant(variant.toLowerCase(), name, tags, desc, haystack, true) * (variant === split.member ? 1 : 0.75);
        if (c > cat) { cat = c; catVia = variant; }
      }
      let spec = scoreVariant(split.rest.toLowerCase(), name, tags, desc, haystack, false, 0.95);
      if (isAbbrev(split.rest.toLowerCase(), name)) spec = Math.max(spec, 0.8); // 財管 ≈ 財務管理
      const combo = 0.5 * cat + 0.5 * spec * (cat > 0 ? 1 : 0.6);
      if (combo > termBest) { termBest = combo; via = spec >= 0.5 ? split.member : catVia; }
    }
    if (termBest > 0) matched.push({ term, via, score: termBest, strong: termBest >= 0.8 });
    best = Math.max(best, termBest);
  }
  // 同時命中多個搜尋詞：小幅加分
  const bonus = matched.length > 1 ? Math.min(0.1, 0.03 * (matched.length - 1)) : 0;
  return { score: Math.min(1, best + bonus), matched };
}

// ---------- 距離 ----------
export function distanceInfo(userLoc, itemLoc) {
  if (!userLoc) return { tier: null, score: 0.5, label: null };
  if (userLoc === itemLoc) return { tier: 0, score: DISTANCE_SCORE[0], label: '同一棟，可直接面交' };
  const zone = DORM_ZONES.find((z) => z.includes(userLoc));
  if (zone && zone.includes(itemLoc)) return { tier: 1, score: DISTANCE_SCORE[1], label: '附近宿舍' };
  return { tier: 2, score: DISTANCE_SCORE[2], label: '距離較遠' };
}

// ---------- 狀況 / 急售 ----------
export function conditionInfo(good) {
  const text = `${good.name} ${good.tags.join(' ')} ${good.description || ''}`;
  for (const rule of CONDITION_RULES) if (rule.re.test(text)) return { score: rule.score, label: rule.label };
  return { score: CONDITION_DEFAULT, label: null };
}

export function badgesOf(good) {
  const has = (list) => good.tags.some((t) => list.includes(t));
  return { sweet: has(BADGE_TAGS.sweet), urgent: has(BADGE_TAGS.urgent), immediate: has(BADGE_TAGS.immediate) };
}

// ---------- 主流程 ----------
/**
 * @param {object[]} goods   候選商品
 * @param {object}   intent  parseIntent() 的結果
 * @param {object}   opts    { location, sort, badges:[], minPrice, maxPrice, limit }
 */
export function rankGoods(goods, intent, opts = {}) {
  const { location = null, sort = 'smart', badges = [], limit = 60 } = opts;
  const maxPrice = opts.maxPrice ?? intent.maxPrice;
  const minPrice = opts.minPrice ?? intent.minPrice;
  const terms = intent.terms;
  const hasQuery = terms.length > 0;
  const now = Date.now();

  const expanded = new Map(terms.map((t) => [t, expandTerm(t, intent.synonyms)]));

  // 1. 篩選
  let items = [];
  for (const g of goods) {
    if (maxPrice != null && g.price > maxPrice) continue;
    if (minPrice != null && g.price < minPrice) continue;
    const b = badgesOf(g);
    if (badges.some((k) => !b[k])) continue;
    let text = { score: 0, matched: [] };
    if (hasQuery) {
      text = textMatch(g, terms, expanded);
      if (text.score < 0.3) continue;
    }
    items.push({ g, b, text });
  }

  // 2. 價格分數：在「符合的結果」中，越便宜越高分（免費 = 1）
  const prices = items.map((x) => x.g.price).sort((a, b) => a - b);
  const priceScore = (p) => {
    if (p === 0) return 1;
    if (prices.length < 2) return 0.5;
    const rank = prices.filter((x) => x < p).length;
    return 1 - rank / (prices.length - 1);
  };

  // 3. 權重（依偏好調整）
  const w = { ...WEIGHTS };
  if (!hasQuery) w.relevance = 0;
  if (intent.prefer.cheap) w.price *= PREFER_BOOST.cheap;
  if (intent.prefer.nearby) w.distance *= PREFER_BOOST.nearby;
  if (intent.prefer.immediate) w.urgency *= PREFER_BOOST.immediate;
  if (!location) w.distance = 0; // 不知道買家在哪就不比距離
  const wSum = Object.values(w).reduce((a, b) => a + b, 0);

  // 4. 逐筆評分
  for (const it of items) {
    const { g, b, text } = it;
    const age = (now - new Date(g.created_at).getTime()) / DAY;
    const dist = distanceInfo(location, g.location);
    const cond = conditionInfo(g);
    const ps = priceScore(g.price);

    let urgency = 0.3;
    if (b.sweet) urgency = Math.max(urgency, 0.8);
    if (b.immediate) urgency = Math.max(urgency, intent.prefer.immediate ? 1 : 0.65);
    if (b.urgent) urgency = 1;
    if (age > 3) urgency = Math.min(1, urgency + 0.1); // 上架超過 3 天未售出：稍微拉高曝光
    const fresh = Math.pow(0.5, Math.max(age, 0) / 7);

    const parts = {
      relevance: text.score, price: ps, distance: dist.score,
      condition: cond.score, urgency, freshness: fresh,
    };
    let score = Object.entries(w).reduce((s, [k, wt]) => s + wt * parts[k], 0) / wSum;
    // 有搜尋詞時，符合程度是「乘數」：弱相關的商品不能只靠便宜、急售就擠掉精準命中的商品
    if (hasQuery) score *= RELEVANCE_GATE[0] + RELEVANCE_GATE[1] * text.score;

    const reasons = [];
    const top = [...text.matched].sort((a, c) => c.score - a.score)[0];
    if (top) {
      reasons.push(top.strong || top.via === top.term ? `符合「${top.term}」` : `相近商品：${top.via}（你搜尋「${top.term}」）`);
    }
    if (maxPrice != null) reasons.push(g.price === 0 ? '免費' : `在預算 NT$${maxPrice} 內`);
    else if (ps >= 0.8 && prices.length >= 3) reasons.push('同類商品中價格偏低');
    if (dist.tier === 0 || dist.tier === 1) reasons.push(dist.label);
    if (cond.score >= 0.9) reasons.push(`狀況佳（${cond.label}）`);
    if (b.urgent) reasons.push('賣家急售，釋放空間中');
    if (b.sweet) reasons.push('甜甜價');
    if (b.immediate) reasons.push('可立即取貨');

    it.match = {
      score: Math.round(score * 100),
      parts: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, Math.round(v * 100) / 100])),
      distance: { tier: dist.tier, label: dist.label },
      condition: cond.label,
      badges: Object.entries(b).filter(([, v]) => v).map(([k]) => k),
      reasons: reasons.slice(0, 4),
    };
  }

  // 5. 排序
  const cmp = {
    smart: (a, b) => b.match.score - a.match.score || b.g.id - a.g.id,
    price_asc: (a, b) => a.g.price - b.g.price || b.match.score - a.match.score,
    price_desc: (a, b) => b.g.price - a.g.price || b.match.score - a.match.score,
    newest: (a, b) => new Date(b.g.created_at) - new Date(a.g.created_at),
    nearest: (a, b) => (a.match.distance.tier ?? 9) - (b.match.distance.tier ?? 9) || b.match.score - a.match.score,
  }[sort] || null;
  items.sort(cmp || ((a, b) => b.match.score - a.match.score));

  return { total: items.length, results: items.slice(0, limit).map(({ g, match }) => ({ ...g, match })) };
}
