import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import multer from 'multer';
import searchRouter from './routes/search.js';
import tagsRouter from './routes/tags.js';
import { PUBLIC_DIR, UPLOAD_DIR } from './paths.js';

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const app = express();
app.use(express.json());

// 前端靜態檔 + 使用者上傳的商品圖片
app.use(express.static(PUBLIC_DIR));
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '7d' }));

// ---- 各功能的路由：新功能請在這裡新增「自己的一行」----
app.use('/api/search', searchRouter);   // 買家：智慧搜尋、結果排序
app.use('/api/tags', tagsRouter);
// app.use('/api/goods', goodsRouter);              // 上架組員加在這裡
// app.use('/api/conversations', conversationsRouter); // 留言組員加在這裡

app.use('/api', (_req, res) => res.status(404).json({ error: 'API 不存在' }));

// 統一錯誤處理
app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? '圖片太大（上限 8MB）' : err.message });
  }
  if (err.message === '只能上傳圖片') return res.status(400).json({ error: err.message });
  console.error(err);
  res.status(500).json({ error: '伺服器發生錯誤，請稍後再試' });
});

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`✅ http://localhost:${port}/search.html`));
