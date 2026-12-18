// 純文字轉 HTML：信件內容一律先跳脫再組版，使用者輸入不會變成標籤
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

// 跳脫 & < > " '（& 在同一個 regex 一次處理，不會把產生的實體再轉一次）
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

// 多行純文字轉 HTML：\r\n、\r 先統一成 \n，跳脫之後 \n 換成 <br>
function textToHtml(s) {
  return escapeHtml(String(s ?? '').replace(/\r\n|\r/g, '\n')).replace(/\n/g, '<br>');
}

module.exports = { escapeHtml, textToHtml };
