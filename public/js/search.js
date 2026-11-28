// 智慧搜尋頁面邏輯
const $ = (id) => document.getElementById(id);
const state = { badges: new Set(), image: null, aiEnabled: false, seq: 0 };

// ---------- 小工具 ----------
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 2600);
}

/** 建立元素；文字一律用 textContent，避免使用者輸入的內容被當成 HTML（XSS） */
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

const BADGE_LABEL = { sweet: '🍬 甜甜價', urgent: '⏰ 急售', immediate: '⚡ 可立即取貨' };
const ICONS = [
  [/風扇|電扇|循環扇/, '🌀'], [/除濕|乾燥|防潮/, '💧'], [/課本|教科書|原文書|書/, '📚'], [/燈/, '💡'],
  [/吹風機/, '💨'], [/收納|置物|櫃|架/, '🗄️'], [/電鍋|快煮壺|熱水壺/, '🍲'], [/冰箱/, '🧊'],
  [/被|枕|床/, '🛏️'], [/椅/, '🪑'], [/桌/, '🪵'], [/延長線|插座/, '🔌'], [/腳踏車|單車/, '🚲'],
  [/螢幕|電腦|筆電/, '🖥️'], [/傘/, '☂️'], [/瑜珈|運動/, '🧘'],
];
const iconFor = (name) => (ICONS.find(([re]) => re.test(name)) || [null, '📦'])[1];
const hueFor = (id) => (id * 47) % 360;

// ---------- 讀取 / 寫入設定 ----------
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* 無痕模式等情況，忽略 */ } },
};

// ---------- 初始化 ----------
async function init() {
  try {
    const cfg = await fetch('/api/search/config').then((r) => r.json());
    state.aiEnabled = cfg.aiEnabled;
    for (const d of cfg.dorms) $('location').add(new Option(d, d));
    $('camBtn').hidden = !cfg.aiEnabled;
  } catch { /* 沒有設定也能搜尋 */ }

  // 還原：網址參數 > 上次的設定
  const p = new URLSearchParams(location.search);
  $('location').value = p.get('location') ?? store.get('sd_location') ?? '';
  $('sort').value = p.get('sort') || 'smart';
  $('maxPrice').value = p.get('max_price') || '';
  $('q').value = p.get('q') || '';
  (p.get('badge') || '').split(',').filter(Boolean).forEach((b) => state.badges.add(b));
  syncChips();
  search();
}

function syncChips() {
  document.querySelectorAll('#filters .chip').forEach((c) => c.classList.toggle('on', state.badges.has(c.dataset.badge)));
}

// ---------- 搜尋 ----------
function params() {
  const p = new URLSearchParams();
  const q = $('q').value.trim();
  if (q && !state.image) p.set('q', q);
  if ($('location').value) p.set('location', $('location').value);
  p.set('sort', $('sort').value);
  if ($('maxPrice').value !== '') p.set('max_price', $('maxPrice').value);
  if (state.badges.size) p.set('badge', [...state.badges].join(','));
  return p;
}

async function search() {
  const p = params();
  // 把條件寫進網址（可分享、重新整理不會消失；圖片搜尋除外）
  history.replaceState(null, '', p.toString() ? `?${p}` : location.pathname);

  const mySeq = ++state.seq;
  $('empty').hidden = true;
  $('count').textContent = '搜尋中…';
  const box = $('results');
  box.replaceChildren(el('div', 'skeleton'), el('div', 'skeleton'), el('div', 'skeleton'));

  try {
    let r;
    if (state.image) {
      const fd = new FormData();
      fd.append('image', state.image);
      if ($('q').value.trim()) fd.append('text', $('q').value.trim());
      for (const [k, v] of p) if (k !== 'q') fd.append(k, v);
      r = await fetch('/api/search/image', { method: 'POST', body: fd });
    } else {
      r = await fetch(`/api/search?${p}`);
    }
    const data = await r.json();
    if (mySeq !== state.seq) return; // 已經有更新的搜尋，丟掉這次結果
    if (!r.ok) throw new Error(data.error || '搜尋失敗');
    render(data);
  } catch (e) {
    if (mySeq !== state.seq) return;
    box.replaceChildren();
    $('count').textContent = '';
    showEmpty('😵', e.message || '搜尋失敗，請稍後再試');
  }
}

// ---------- 顯示結果 ----------
function renderIntent(intent, query) {
  const box = $('intent');
  box.replaceChildren();
  const hasInfo = intent.terms.length || intent.maxPrice != null || intent.minPrice != null || intent.summary;
  if (!hasInfo || (!query && !state.image)) { box.hidden = true; return; }
  box.hidden = false;
  box.append(el('b', '', '🤖 我理解你想找：'));
  if (intent.summary) box.append(document.createTextNode(intent.summary));

  const tags = el('div', 'tags');
  intent.terms.forEach((t) => tags.append(el('span', 'tag', t)));
  if (intent.minPrice != null && intent.maxPrice != null) tags.append(el('span', 'tag', `NT$${intent.minPrice}～${intent.maxPrice}`));
  else if (intent.maxPrice != null) tags.append(el('span', 'tag', intent.maxPrice === 0 ? '免費' : `NT$${intent.maxPrice} 以內`));
  else if (intent.minPrice != null) tags.append(el('span', 'tag', `NT$${intent.minPrice} 以上`));
  const pref = { cheap: '偏好便宜', nearby: '偏好附近', immediate: '想盡快取貨' };
  Object.entries(intent.prefer).filter(([, v]) => v).forEach(([k]) => tags.append(el('span', 'tag', pref[k])));
  box.append(tags);
  if (intent.synonyms?.length) box.append(el('div', 'src', `也一併搜尋相近的：${intent.synonyms.join('、')}`));
}

function card(g) {
  const a = el('a', 'card');
  a.href = `/item.html?id=${g.id}`; // 商品詳細頁（其他組員負責）

  const cover = el('div', 'cover');
  if (g.images[0]) {
    const img = el('img');
    img.src = g.images[0];
    img.alt = g.name;
    img.loading = 'lazy';
    cover.append(img);
  } else {
    cover.style.background = `hsl(${hueFor(g.id)} 55% 90%)`;
    cover.textContent = iconFor(g.name);
  }

  const body = el('div', 'body');
  const row = el('div', 'row1');
  row.append(el('h3', 'name', g.name));
  if ($('sort').value === 'smart') row.append(el('span', 'score', `${g.match.score}% 推薦`));
  body.append(row);

  body.append(el('div', g.price === 0 ? 'price free' : 'price', g.price === 0 ? '免費' : `NT$ ${g.price.toLocaleString()}`));

  const where = [g.location, g.match.distance.label && g.match.distance.tier !== 2 ? g.match.distance.label : null].filter(Boolean);
  body.append(el('div', 'meta', `📍 ${where.join(' · ')}${g.quantity > 1 ? ` · 剩 ${g.quantity} 件` : ''}`));

  const badges = el('div', 'badges');
  g.match.badges.forEach((b) => badges.append(el('span', `badge ${b}`, BADGE_LABEL[b])));
  if (g.match.condition) badges.append(el('span', 'badge', g.match.condition));
  if (badges.children.length) body.append(badges);

  if (g.match.reasons.length) {
    const why = el('p', 'why');
    why.append(el('b', '', '為什麼推薦：'), document.createTextNode(g.match.reasons.join('、')));
    body.append(why);
  }
  a.append(cover, body);
  return a;
}

function render(data) {
  renderIntent(data.intent, data.query);
  const box = $('results');
  box.replaceChildren();
  if (!data.total) {
    $('count').textContent = '';
    showEmpty('🔍', '找不到符合的商品', ['免費', '除濕機', '課本', '檯燈']);
    return;
  }
  $('count').textContent = `找到 ${data.total} 件商品` + (data.results.length < data.total ? `（顯示前 ${data.results.length} 件）` : '');
  data.results.forEach((g) => box.append(card(g)));
}

function showEmpty(icon, msg, suggestions = []) {
  const e = $('empty');
  e.replaceChildren(el('div', 'big', icon), el('p', '', msg));
  if (suggestions.length) {
    e.append(el('p', '', '試試看：'));
    suggestions.forEach((s) => {
      const b = el('button', '', s);
      b.type = 'button';
      b.onclick = () => runText(s);
      e.append(b);
    });
  }
  e.hidden = false;
}

// ---------- 事件 ----------
function runText(text) {
  clearImage(false);
  $('q').value = text;
  search();
}

$('searchForm').addEventListener('submit', (e) => { e.preventDefault(); if (!state.image) clearImage(false); search(); });
$('examples').addEventListener('click', (e) => { if (e.target.tagName === 'BUTTON') runText(e.target.textContent); });
$('sort').addEventListener('change', search);
$('maxPrice').addEventListener('change', search);
$('location').addEventListener('change', () => { store.set('sd_location', $('location').value); search(); });
$('filters').addEventListener('click', (e) => {
  const b = e.target.closest('.chip');
  if (!b) return;
  const k = b.dataset.badge;
  state.badges.has(k) ? state.badges.delete(k) : state.badges.add(k);
  syncChips();
  search();
});

// ---------- 圖片搜尋 ----------
function clearImage(rerun = true) {
  if (!state.image) return;
  state.image = null;
  $('imgChip').hidden = true;
  if (rerun) search();
}
$('camBtn').onclick = () => $('imgInput').click();
$('imgInput').addEventListener('change', (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  if (f.size > 8 * 1024 * 1024) return toast('圖片太大（上限 8MB）');
  state.image = f;
  const url = URL.createObjectURL(f);
  $('imgThumb').src = url;
  $('imgChip').hidden = false;
  search();
});
$('imgClear').onclick = () => clearImage(true);

// ---------- 語音搜尋（瀏覽器內建，Chrome / Edge / Safari）----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
if (SR) {
  const btn = $('micBtn');
  btn.hidden = false;
  let rec = null;
  btn.onclick = () => {
    if (rec) { rec.stop(); return; }
    rec = new SR();
    rec.lang = 'zh-TW';
    rec.interimResults = false;
    rec.onresult = (e) => {
      $('q').value = [...e.results].map((r) => r[0].transcript).join('');
      runText($('q').value);
    };
    rec.onerror = () => toast('無法使用麥克風，請確認權限');
    rec.onend = () => { rec = null; btn.classList.remove('recording'); };
    rec.start();
    btn.classList.add('recording');
  };
}

init();
