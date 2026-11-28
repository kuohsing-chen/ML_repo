import { Router } from 'express';
import multer from 'multer';
import { pool } from '../db.js';
import { parseIntent, parseImageIntent, aiAvailable } from '../search/intent.js';
import { rankGoods } from '../search/rank.js';
import { DORM_LIST, LIMITS } from '../search/config.js';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, f, cb) => (/^image\/(jpeg|png|webp|gif)$/.test(f.mimetype) ? cb(null, true) : cb(new Error('只能上傳圖片'))),
});

const SORTS = ['smart', 'price_asc', 'price_desc', 'newest', 'nearest'];
const BADGES = ['sweet', 'urgent', 'immediate'];

/** 取出所有「在售」商品（含圖片、標籤）。校園規模（數百～數千筆）直接在記憶體評分即可。 */
async function loadCandidates() {
  const [goods] = await pool.query(
    `SELECT g.id, g.name, g.description, g.price, g.quantity, g.location, g.status, g.created_at,
            g.seller_id, u.username AS seller_name
     FROM goods g JOIN users u ON u.id = g.seller_id
     WHERE g.status = 'available' AND g.quantity > 0
     ORDER BY g.id DESC LIMIT ?`,
    [LIMITS.candidates],
  );
  if (!goods.length) return goods;
  const ids = goods.map((g) => g.id);
  const [imgs] = await pool.query('SELECT good_id, image_url FROM goods_images WHERE good_id IN (?) ORDER BY id', [ids]);
  const [tags] = await pool.query(
    'SELECT gt.good_id, t.name FROM goods_tags gt JOIN tags t ON t.id = gt.tag_id WHERE gt.good_id IN (?) ORDER BY t.id',
    [ids],
  );
  const imgMap = new Map(), tagMap = new Map();
  for (const i of imgs) (imgMap.get(i.good_id) || imgMap.set(i.good_id, []).get(i.good_id)).push(i.image_url);
  for (const t of tags) (tagMap.get(t.good_id) || tagMap.set(t.good_id, []).get(t.good_id)).push(t.name);
  for (const g of goods) { g.images = imgMap.get(g.id) || []; g.tags = tagMap.get(g.id) || []; }
  return goods;
}

function readOptions(src) {
  const sort = SORTS.includes(src.sort) ? src.sort : 'smart';
  const location = DORM_LIST.includes(src.location) || (src.location && String(src.location).length <= 100) ? String(src.location) : null;
  const badges = String(src.badge || '').split(',').filter((b) => BADGES.includes(b));
  const num = (v) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined);
  return {
    sort, location: location || null, badges,
    maxPrice: num(src.max_price), minPrice: num(src.min_price),
    limit: Math.min(num(src.limit) || LIMITS.results, 100),
  };
}

function respond(res, intent, opts, goods) {
  const { total, results } = rankGoods(goods, intent, opts);
  res.json({
    query: intent.raw,
    intent: {
      terms: intent.terms, synonyms: intent.synonyms, maxPrice: opts.maxPrice ?? intent.maxPrice,
      minPrice: opts.minPrice ?? intent.minPrice, prefer: intent.prefer, summary: intent.summary || null, source: intent.source,
    },
    sort: opts.sort, total, results,
  });
}

// GET /api/search?q=有沒有300元以下的除濕機&sort=smart&location=男一舍&badge=sweet,immediate&max_price=300
router.get('/', async (req, res, next) => {
  try {
    const q = String(req.query.q || '').slice(0, 200);
    const [intent, goods] = await Promise.all([parseIntent(q), loadCandidates()]);
    respond(res, intent, readOptions(req.query), goods);
  } catch (err) { next(err); }
});

// POST /api/search/image   multipart: image（必填）, text（補充說明，選填）, location, sort ...
router.post('/image', upload.single('image'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: '請選擇一張圖片' });
    const [intent, goods] = await Promise.all([
      parseImageIntent(req.file.buffer, req.file.mimetype, String(req.body.text || '').slice(0, 200)),
      loadCandidates(),
    ]);
    respond(res, intent, readOptions(req.body), goods);
  } catch (err) {
    if (err.status === 501) return res.status(501).json({ error: err.message });
    next(err);
  }
});

// GET /api/search/config  前端用：宿舍清單、AI 是否可用
router.get('/config', (_req, res) => res.json({ dorms: DORM_LIST, aiEnabled: aiAvailable() }));

export default router;
