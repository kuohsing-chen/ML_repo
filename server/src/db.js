import mysql from 'mysql2/promise';
import 'dotenv/config';

// 全專案共用的資料庫連線池，其他人也直接 import { pool } from '../db.js' 即可
export const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || 'root',
  database: process.env.DB_NAME || 'marketplace',
  waitForConnections: true,
  connectionLimit: 10,
  charset: 'utf8mb4',
  decimalNumbers: true, // DECIMAL 回傳數字而不是字串
});
