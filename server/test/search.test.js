// 執行：npm test   （不需要資料庫，用假資料驗證解析與排序）
import test from 'node:test';
import assert from 'node:assert/strict';
import { ruleIntent, cnToNumber } from '../src/search/intent.js';
import { rankGoods } from '../src/search/rank.js';

const now = Date.now();
const mk = (id, name, price, location, tags = [], description = '', daysAgo = 1) => ({
  id, name, price, location, tags, description, quantity: 1, images: [],
  created_at: new Date(now - daysAgo * 86400000).toISOString(),
});
const GOODS = [
  mk(1, '國際牌除濕機', 500, '男一舍'),
  mk(2, '小型乾燥機', 280, '女三舍'),
  mk(3, '大同電風扇', 250, '男一舍', ['可立即取貨']),
  mk(4, '財務管理 課本', 300, '男二舍', [], '財金系用書'),
  mk(5, '統計學教科書', 200, '男一舍', ['九成新', '甜甜價']),
  mk(6, '吹風機', 100, '男一舍', [], '風扇故障，不能用'),
  mk(7, '雨傘', 0, '男一舍', ['急售']),
];
const search = (q, opts = {}) => rankGoods(GOODS, ruleIntent(q), opts).results;

test('中文數字', () => {
  assert.equal(cnToNumber('三百'), 300);
  assert.equal(cnToNumber('三百五'), 350);
  assert.equal(cnToNumber('一千二'), 1200);
});

test('價格與搜尋詞解析', () => {
  const a = ruleIntent('有沒有300元以下的除濕機或電風扇？');
  assert.deepEqual(a.terms, ['除濕機', '電風扇']);
  assert.equal(a.maxPrice, 300);
  assert.equal(ruleIntent('200到400的吹風機').minPrice, 200);
  assert.equal(ruleIntent('免費').maxPrice, 0);
  assert.ok(ruleIntent('快考試了，找課本').prefer.immediate);
});

test('預算是硬性條件', () => {
  assert.ok(search('300元以下的除濕機或電風扇').every((g) => g.price <= 300));
});

test('同義詞：搜除濕機找得到乾燥機', () => {
  assert.ok(search('除濕機').some((g) => g.name === '小型乾燥機'));
});

test('描述裡剛好提到「風扇」不算電風扇', () => {
  assert.ok(!search('電風扇').some((g) => g.name === '吹風機'));
});

test('類別＋內容：財務管理課本排在一般課本前面', () => {
  assert.equal(search('財金系財務管理課本')[0].name, '財務管理 課本');
  assert.equal(search('財管課本')[0].name, '財務管理 課本');
});

test('距離：同棟優先', () => {
  const r = search('除濕機', { location: '男一舍' });
  assert.equal(r[0].match.distance.tier, 0);
});

test('排序方式', () => {
  assert.deepEqual(search('', { sort: 'price_asc' }).map((g) => g.price).slice(0, 2), [0, 100]);
  assert.equal(search('', { sort: 'nearest', location: '男二舍' })[0].location, '男二舍');
});

test('標籤篩選（只看急售）', () => {
  const r = search('', { badges: ['urgent'] });
  assert.deepEqual(r.map((g) => g.name), ['雨傘']);
});

test('每筆結果都有推薦理由', () => {
  for (const g of search('電風扇')) assert.ok(g.match.reasons.length > 0);
});
