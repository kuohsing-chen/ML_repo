/**
 * 目前登入使用者（暫時版本）
 *
 * 登入/註冊功能由其他組員負責。在他們完成之前，這裡先用「開發用使用者」代替，
 * 這樣上架功能可以獨立開發與測試。
 *
 * 登入功能完成後，只要改這一個函式：
 *   例如改成從 session / JWT 取出 userId，沒登入就回傳 401。
 * 其他程式碼一律使用 req.userId，不需要再改。
 */
export function requireUser(req, res, next) {
  const id = Number(req.header('x-user-id') || process.env.DEV_USER_ID || 1);
  if (!Number.isInteger(id) || id < 1) {
    return res.status(401).json({ error: '請先登入' });
  }
  req.userId = id;
  next();
}
