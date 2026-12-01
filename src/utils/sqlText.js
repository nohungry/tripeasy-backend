// LIKE／ILIKE 的字面值跳脫：把 \、%、_ 前加 \。SQL 端要寫 ILIKE $n ESCAPE '\'。
function escapeLike(s) {
  return String(s).replace(/[\\%_]/g, '\\$&');
}

module.exports = { escapeLike };
