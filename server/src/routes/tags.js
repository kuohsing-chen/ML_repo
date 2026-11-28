import { Router } from 'express';
import { pool } from '../db.js';

const router = Router();

// GET /api/tags  依使用次數排序的熱門標籤（上架頁面當作建議標籤）
router.get('/', async (_req, res, next) => {
  try {
    const [rows] = await pool.query(
      `SELECT t.id, t.name, COUNT(gt.good_id) AS uses
       FROM tags t LEFT JOIN goods_tags gt ON gt.tag_id = t.id
       GROUP BY t.id ORDER BY uses DESC, t.id LIMIT 30`,
    );
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

export default router;
