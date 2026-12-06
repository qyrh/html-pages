'use strict';
/* HTML速跑 · Excel 表格页（sheet.js）
   运行视图里的"电子表格"：A1 记法的单元格引用、300 多个 Excel 函数、改一格全表自动重算。
   公式解析/计算用 hot-formula-parser（MIT），它缺的函数（VLOOKUP、INDEX、XLOOKUP…）从 formulajs（MIT）补。
   页面数据来自 window.__SHEET__（{data: 二维数组}），对外暴露 window.__sheet 供 App 和 AI 读写。 */
(function () {
  var CFG = window.__SHEET__ || {}, hook = !!CFG.hook;
  var MAXR = 400, MAXC = 52;                 /* 最多 400 行 × 52 列（AZ） */
  var grid = [], ROWS = 40, COLS = 12;
  var memo = {}, visiting = {}, state = {};   /* state[r,c] = {v: 值, e: 错误码} */
  var sel = { r: 0, c: 0 }, dirty = null;

  function colName(c) { var s = ''; c++; while (c > 0) { var m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = Math.floor((c - 1) / 26); } return s; }
  function a1(r, c) { return colName(c) + (r + 1); }
  function parseA1(s) { var m = String(s || '').toUpperCase().match(/^\$?([A-Z]{1,2})\$?(\d+)$/); if (!m) return null; var c = 0; for (var i = 0; i < m[1].length; i++) c = c * 26 + (m[1].charCodeAt(i) - 64); return { r: +m[2] - 1, c: c - 1 }; }
  function rt(type, p) { try { if (hook && parent !== window && parent.__hrRuntime) parent.__hrRuntime.push(type, p) } catch (e) { } }

  /* ── 数据 ── */
  function ensure(r, c) { for (var i = grid.length; i <= r; i++) grid.push([]); var row = grid[r]; for (var j = row.length; j <= c; j++) row.push(''); }
  (CFG.data || []).forEach(function (row, r) { if (r < MAXR) row.forEach(function (v, c) { if (c < MAXC) { ensure(r, c); grid[r][c] = String(v == null ? '' : v); } }); });
  ROWS = Math.min(MAXR, Math.max(40, grid.length + 10)); COLS = Math.min(MAXC, Math.max(12, Math.max.apply(null, [0].concat(grid.map(function (r) { return r.length; }))) + 4));

  /* ── 公式引擎 ── */
  var FP = window.formulaParser, FJ = window.formulajs || {};
  var parser = FP ? new FP.Parser() : null;
  function normalize(v) { if (v == null) return null; if (typeof v === 'number' && !isFinite(v)) return { e: v > 0 ? '#NUM!' : v < 0 ? '#NUM!' : '#DIV/0!' }; if (typeof v === 'object' && v && (v.code || v.error)) return { e: errCode(v) }; return v; }
  function errCode(e) { return typeof e === 'string' ? e : (e && (e.code || e.error || e.message)) || '#VALUE!'; }
  if (parser) {
    /* hot-formula-parser 回调里的单元格坐标：4.x 给 {label:'B2', row:'2', column:'B'}（行列标签），更新的版本给 {row:{index,label}, column:{index,label}} */
    function coord(ref) {
      if (typeof ref === 'string') return parseA1(ref);
      var row = ref.row, col = ref.column;
      if (row && typeof row === 'object') return { r: +row.index, c: +col.index };
      var rl = row && row.label != null ? row.label : row, cl = col && col.label != null ? col.label : col;
      if (/^\d+$/.test(String(rl)) && /^[A-Z]+$/i.test(String(cl))) return parseA1(cl + rl);
      return { r: +rl, c: +cl };
    }
    parser.on('callCellValue', function (ref, done) {
      var p = coord(ref);
      var st = compute(p.r, p.c);
      done(st.e ? { code: st.e } : (st.v == null ? 0 : st.v));
    });
    parser.on('callRangeValue', function (s, e, done) {
      var a = coord(s), b = coord(e);
      var out = [];
      for (var r = Math.min(a.r, b.r); r <= Math.max(a.r, b.r); r++) { var row = []; for (var c = Math.min(a.c, b.c); c <= Math.max(a.c, b.c); c++) { var st = compute(r, c); row.push(st.e ? { code: st.e } : (st.v == null ? 0 : st.v)); } out.push(row); }
      done(out);
    });
    /* hot-formula-parser 自带 385 个函数（SUPPORTED_FORMULAS）；它没有的（VLOOKUP、SUMIFS、IFERROR…）从 formulajs 补上。
       注册的函数收到的是一个参数：实参数组（区域是二维数组），和 formulajs 的调用约定一致 */
    var built = FP.SUPPORTED_FORMULAS || Object.keys(parser.functions || {});
    Object.keys(FJ).forEach(function (name) {
      if (typeof FJ[name] !== 'function' || built.indexOf(name) >= 0 || !/^[A-Z][A-Z0-9._]*$/.test(name)) return;
      try {
        parser.setFunction(name, function (a) {
          try { var v = FJ[name].apply(null, Array.isArray(a) ? a : Array.prototype.slice.call(arguments)); if (v instanceof Date) return v; return normalize(v); }
          catch (e) { return { code: '#VALUE!' }; }
        });
      } catch (e) { }
    });
  }
  /* 单元格取值：空白=null，= 开头算公式，纯数字转数值，其余是文本；带记忆化 + 循环引用检测 */
  function compute(r, c, override) {
    var k = r + ',' + c;
    if (!override && memo[k]) return memo[k];
    if (visiting[k]) return { v: null, e: '#循环引用!' };
    var raw = override != null ? String(override) : ((grid[r] && grid[r][c] != null) ? String(grid[r][c]) : '');
    if (!raw.trim()) return (memo[k] = { v: null });
    visiting[k] = true;
    var st;
    try {
      if (raw.charAt(0) === '=') {
        if (!parser) st = { v: null, e: '#NAME?' };
        else {
          var res = parser.parse(raw.slice(1)), nv = res.error ? null : normalize(res.result);
          /* normalize 返回的是"值"或错误对象 {e}，这里要包成状态 {v} / {v,e} */
          st = res.error ? { v: null, e: errCode(res.error) } : (nv && typeof nv === 'object' && nv.e !== undefined) ? nv : { v: nv == null ? null : nv };
        }
      } else if (/^-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(raw.trim())) st = { v: Number(raw) };
      else if (/^(true|false)$/i.test(raw.trim())) st = { v: /^true$/i.test(raw.trim()) };
      else st = { v: raw };
    } catch (e) { st = { v: null, e: '#VALUE!' }; }
    visiting[k] = false;
    return (memo[k] = st);
  }
  function recalc() { memo = {}; state = {}; dirty = null; reportErrors(); }
  function reportErrors() {
    var bad = [];
    for (var r = 0; r < grid.length; r++) for (var c = 0; c < grid[r].length; c++) {
      var st = compute(r, c); if (st.e && (grid[r][c] || '').charAt(0) === '=') bad.push(a1(r, c) + ': ' + st.e + '  ← ' + grid[r][c]);
    }
    try { if (hook && parent !== window && parent.__hrClearErrors) parent.__hrClearErrors(); } catch (e) { }
    bad.forEach(function (t) { rt('error', { msg: '单元格 ' + t, line: 0, col: 0, stack: '' }); });
  }
  function fmt(st) {
    if (st == null) return '';
    if (st.e) return st.e;
    var v = st.v;
    if (v == null) return '';
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    if (typeof v === 'number') { var n = Math.abs(v) < 1e-10 ? 0 : v; return String(+n.toFixed(10)); }
    if (v instanceof Date) return v.getFullYear() + '-' + ('0' + (v.getMonth() + 1)).slice(-2) + '-' + ('0' + v.getDate()).slice(-2);
    return String(v);
  }

  /* ── 界面 ── */
  document.title = 'Excel';
  var style = document.createElement('style');
  style.textContent = [
    'html,body{margin:0;height:100%;background:#fff;color:#1f2328;font-family:-apple-system,"HarmonyOS Sans SC","MiSans","PingFang SC","Microsoft YaHei",sans-serif;font-size:13px}',
    'body{display:flex;flex-direction:column}', '#tools{display:flex;gap:6px;align-items:center;padding:6px 8px;background:#f3f4f6;border-bottom:1px solid #e5e7eb;flex:0 0 auto}',
    /* 旧内核（compat.js 检测到 flex 不支持 gap 时给 <html> 加 nogap）：用 margin 补间距 */
    '.nogap #tools>*+*{margin-left:6px}',
    '#tools button{padding:6px 9px;border:1px solid #d1d5db;border-radius:8px;background:#fff;font-size:12.5px;font-family:inherit;color:#1f2328}',
    '#tools button.pri{background:#4f8cff;color:#fff;border-color:#4f8cff}', '#cell{min-width:54px;text-align:center;font-weight:600;color:#4f8cff;flex:0 0 auto}',
    '#fx{flex:1;min-width:0;padding:7px 9px;border:1px solid #d1d5db;border-radius:8px;font:13px ui-monospace,Consolas,monospace}',
    '#info{font-size:11.5px;color:#6b7280;flex:0 0 auto}',
    '#wrap{flex:1;overflow:auto;-webkit-overflow-scrolling:touch;position:relative}',
    'table{border-collapse:separate;border-spacing:0;table-layout:auto}', 'th{position:sticky;z-index:2;background:#f9fafb;color:#6b7280;font-weight:500;font-size:11.5px;min-width:22px;padding:0}',
    'th.h{top:0;height:26px;min-width:84px;border-right:1px solid #e5e7eb;border-bottom:1px solid #e5e7eb}', 'th.r{left:0;width:36px;min-width:36px;border-right:1px solid #e5e7eb;border-bottom:1px solid #e5e7eb}',
    'th.corner{left:0;top:0;z-index:3}', 'td{border-right:1px solid #e5e7eb;border-bottom:1px solid #e5e7eb;padding:0 6px;height:30px;min-width:84px;max-width:260px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}',
    'td.txt{text-align:left;color:#1f2328}', 'td.num{text-align:right;color:#111827}', 'td.f{background:#eff6ff;color:#1d4ed8}', 'td.e{color:#b91c1c;background:#fef2f2;text-align:center}',
    'td.on{outline:2px solid #4f8cff;outline-offset:-2px;background:#dbeafe!important}', 'td.empty{color:#9ca3af}',
    '#editor{position:absolute;display:none;z-index:5;padding:4px 6px;border:2px solid #4f8cff;font:13px ui-monospace,Consolas,monospace;box-sizing:border-box;min-width:84px}',
    /* left/top/right/bottom 是给不认 inset（Chrome 87+）的旧内核的：只写 inset 的话这个遮罩会缩成一小块 */
    '#pasteBox{display:none;position:fixed;left:0;top:0;right:0;bottom:0;inset:0;background:rgba(0,0,0,.45);z-index:9;padding:18px}',
    '#pasteBox.open{display:flex;flex-direction:column;justify-content:center}', '#pasteBox textarea{width:100%;height:38vh;font:12.5px ui-monospace,Consolas,monospace;padding:10px;border-radius:10px;border:none}',
    '#pasteBox div{margin-top:10px;text-align:right}', '#pasteBox button{padding:9px 16px;border:none;border-radius:10px;background:#4f8cff;color:#fff;font-size:14px;font-family:inherit;margin-left:8px}',
    '#pasteBox button.ghost{background:#fff;color:#374151}', '#pasteBox p{color:#fff;font-size:13px;margin:0 0 10px}'
  ].join('\n');
  document.head.appendChild(style);
  document.body.innerHTML = '<div id="tools"><span id="cell">A1</span><input id="fx" spellcheck="false" autocomplete="off" placeholder="选中单元格后在这里输入内容或 =公式，回车确认">'
    + '<span id="info"></span><button id="bAddR">+行</button><button id="bAddC">+列</button><button id="bPaste">粘贴表格</button></div>'
    + '<div id="wrap"><table id="t"><thead><tr id="hr"></tr></thead><tbody id="tb"></tbody></table><input id="editor" spellcheck="false"></div>'
    + '<div id="pasteBox"><p>把 Excel / WPS 里复制的区域（或用制表符分隔的文本）粘贴到下面，会从当前选中的单元格开始填入：</p><textarea id="pasteText" placeholder="姓名&#9;语文&#9;数学&#10;小明&#9;90&#9;85"></textarea><div><button class="ghost" id="bPasteCancel">取消</button><button id="bPasteOk">填入</button></div></div>';
  var $ = function (s) { return document.querySelector(s); };
  var table = $('#t'), hr = $('#hr'), tb = $('#tb'), fx = $('#fx'), cellLabel = $('#cell'), info = $('#info'), editor = $('#editor'), wrap = $('#wrap');

  function cellEl(r, c) { return tb.children[r] && tb.children[r].children[c + 1]; }
  function build() {
    hr.innerHTML = '<th class="corner"></th>';
    for (var c = 0; c < COLS; c++) { var h = document.createElement('th'); h.className = 'h'; h.textContent = colName(c); hr.appendChild(h); }
    tb.innerHTML = '';
    for (var r = 0; r < ROWS; r++) {
      var tr = document.createElement('tr'); var th = document.createElement('th'); th.className = 'r'; th.textContent = r + 1; tr.appendChild(th);
      for (var c2 = 0; c2 < COLS; c2++) { var td = document.createElement('td'); td.dataset.r = r; td.dataset.c = c2; tr.appendChild(td); }
      tb.appendChild(tr);
    }
  }
  function paint(r, c) {
    var td = cellEl(r, c); if (!td) return;
    var raw = (grid[r] && grid[r][c]) || '', st = compute(r, c), v = st.v;
    td.className = ''; td.title = raw;
    if (r === sel.r && c === sel.c) td.classList.add('on');
    if (raw.charAt(0) === '=') td.classList.add(st.e ? 'e' : 'f');
    if (v == null && !st.e) { td.textContent = ''; td.classList.add('empty'); return; }
    td.textContent = fmt(st);
    if (!st.e && raw.charAt(0) !== '=') td.classList.add(typeof v === 'number' ? 'num' : 'txt');
    if (st.e) td.classList.add('e');
  }
  function paintAll() {
    for (var r = 0; r < ROWS; r++) for (var c = 0; c < COLS; c++) paint(r, c);
    var n = 0, keys = Object.keys(memo);
    for (var i = 0; i < keys.length; i++) { var rc = keys[i].split(','); if ((((grid[+rc[0]] || [])[+rc[1]]) || '').charAt(0) === '=') n++; }
    info.textContent = ROWS + '×' + COLS + ' · 公式 ' + n;
  }
  function setSel(r, c) { var o = sel; sel = { r: r, c: c }; paint(o.r, o.c); paint(r, c); cellLabel.textContent = a1(r, c); fx.value = (grid[r] && grid[r][c]) || ''; }
  function commit(r, c, text) {
    ensure(r, c); grid[r][c] = String(text == null ? '' : text);
    recalc(); paintAll(); setSel(r, c); sync();
  }
  function sync() { try { if (hook && parent !== window && parent.__hrSheetSync) parent.__hrSheetSync(window.__sheet.getGrid()); } catch (e) { } }

  table.addEventListener('click', function (e) {
    var td = e.target.closest('td'); if (!td) return;
    var r = +td.dataset.r, c = +td.dataset.c;
    if (sel.r === r && sel.c === c && !editor.visible) return openEditor(r, c);
    closeEditor(); setSel(r, c);
  });
  /* 单元格内直接编辑：一个浮在格子上的输入框 */
  editor.visible = false;
  function openEditor(r, c) {
    var td = cellEl(r, c); if (!td) return;
    var wr = wrap.getBoundingClientRect(), tr = td.getBoundingClientRect();
    editor.visible = true; editor.style.display = 'block';
    editor.style.left = (tr.left - wr.left + wrap.scrollLeft) + 'px'; editor.style.top = (tr.top - wr.top + wrap.scrollTop) + 'px';
    editor.style.width = Math.max(tr.width, 120) + 'px'; editor.style.height = tr.height + 'px';
    editor.value = (grid[r] && grid[r][c]) || ''; editor.focus(); editor.select();
  }
  function closeEditor() { editor.visible = false; editor.style.display = 'none'; }
  editor.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); var r = sel.r, c = sel.c; closeEditor(); commit(r, c, editor.value); if (r + 1 < ROWS) setSel(r + 1, c); }
    else if (e.key === 'Escape') closeEditor();
    else if (e.key === 'Tab') { e.preventDefault(); var r2 = sel.r, c2 = Math.min(COLS - 1, sel.c + 1); closeEditor(); commit(sel.r, sel.c, editor.value); setSel(r2, c2); }
  });
  editor.addEventListener('blur', function () { if (editor.visible) { var r = sel.r, c = sel.c; closeEditor(); if (editor.value !== ((grid[r] && grid[r][c]) || '')) commit(r, c, editor.value); } });
  fx.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); var r = sel.r, c = sel.c; commit(r, c, fx.value); if (e.shiftKey) { if (c + 1 < COLS) setSel(r, c + 1); } else if (r + 1 < ROWS) setSel(r + 1, c); fx.focus(); }
    else if (e.key === 'Escape') { fx.value = (grid[sel.r] && grid[sel.r][sel.c]) || ''; fx.blur(); }
  });
  $('#bAddR').onclick = function () { if (ROWS < MAXR) { ROWS++; build(); paintAll(); setSel(sel.r, sel.c); } };
  $('#bAddC').onclick = function () { if (COLS < MAXC) { COLS++; build(); paintAll(); setSel(sel.r, sel.c); } };
  $('#bPaste').onclick = function () { $('#pasteBox').classList.add('open'); $('#pasteText').value = ''; $('#pasteText').focus(); };
  $('#bPasteCancel').onclick = function () { $('#pasteBox').classList.remove('open'); };
  $('#bPasteOk').onclick = function () {
    var text = $('#pasteText').value.replace(/\r\n?/g, '\n').split('\n').filter(function (l, i, arr) { return l !== '' || i < arr.length - 1; }).map(function (l) { return l.split('\t'); });
    if (!text.length) { $('#pasteBox').classList.remove('open'); return; }
    ROWS = Math.min(MAXR, Math.max(ROWS, sel.r + text.length + 5)); COLS = Math.min(MAXC, Math.max(COLS, sel.c + Math.max.apply(null, text.map(function (r) { return r.length; })) + 3));
    text.forEach(function (row, i) { row.forEach(function (v, j) { if (v !== '') { ensure(sel.r + i, sel.c + j); grid[sel.r + i][sel.c + j] = v; } }); });
    $('#pasteBox').classList.remove('open'); build(); recalc(); paintAll(); setSel(sel.r, sel.c); sync();
  };

  /* 对外接口：App（离开运行视图时取回数据）和 AI（sheet_get / sheet_set）都走这里 */
  window.__sheet = {
    getGrid: function () { return grid.map(function (r) { return r.slice(); }); },
    /* 调试/诊断用：单独算一个公式（不带 =） */
    parse: function (formula) { if (!parser) return { error: '#NAME?', result: null }; var st = compute(0, 0, '=' + String(formula)); return st.e ? { error: st.e, result: null } : { error: null, result: st.v === undefined ? null : st.v }; },
    _parser: parser,
    usedRange: function () { var r2 = -1, c2 = -1; for (var r = 0; r < grid.length; r++) for (var c = 0; c < grid[r].length; c++) if (String(grid[r][c] || '').trim()) { r2 = Math.max(r2, r); c2 = Math.max(c2, c); } return { r1: 0, c1: 0, r2: r2, c2: c2 }; },
    getRange: function (range) {
      var u = this.usedRange(), r1 = 0, c1 = 0, r2 = u.r2, c2 = u.c2, m = String(range || '').toUpperCase().match(/^\$?([A-Z]{1,2})\$?(\d+)(?::\$?([A-Z]{1,2})\$?(\d+))?$/);
      if (m) { var a = parseA1(m[1] + m[2]), b = m[3] ? parseA1(m[3] + m[4]) : a; r1 = a.r; c1 = a.c; r2 = b.r; c2 = b.c; }
      var out = [];
      for (var r = r1; r <= r2; r++) for (var c = c1; c <= c2; c++) { var raw = (grid[r] && grid[r][c]) || ''; if (!raw.trim()) continue; var st = compute(r, c); out.push({ a1: a1(r, c), raw: raw, f: raw.charAt(0) === '=', val: st.e ? st.e : fmt(st) }); }
      return out;
    },
    setCells: function (cells) {
      var out = this;
      (cells || []).forEach(function (pair) {
        var p = parseA1(pair[0]); if (!p) return;
        ROWS = Math.max(ROWS, Math.min(MAXR, p.r + 5)); COLS = Math.max(COLS, Math.min(MAXC, p.c + 3));
        ensure(p.r, p.c); grid[p.r][p.c] = String(pair[1] == null ? '' : pair[1]);
      });
      build(); recalc(); paintAll(); setSel(sel.r, sel.c); sync();
      return (cells || []).map(function (pair) { var p = parseA1(pair[0]); if (!p) return null; var raw = grid[p.r][p.c], st = compute(p.r, p.c); return { a1: pair[0].toUpperCase(), raw: raw, f: raw.charAt(0) === '=', val: st.e ? st.e : fmt(st) }; }).filter(Boolean);
    }
  };

  build(); recalc(); paintAll(); setSel(0, 0);
})();
