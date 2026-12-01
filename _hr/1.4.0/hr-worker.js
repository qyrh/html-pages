'use strict';
/* ═════════════════════════════════════════════════════════════════════════════
   HTML速跑 · 运行线程（hr-worker.js）
   所有"本机引擎"（Python / C / VB / SQL / Lua / PHP，以及 TypeScript 转译、Markdown 渲染）
   都在这个 Web Worker 里跑。用户代码通过 postMessage 传进来，再以"文件 + 解释器"或
   "参数数组"的方式交给引擎（不把用户输入拼进任何要执行的字符串）；死循环、崩溃、
   内存越界只会影响这个线程，父页可以按超时直接 terminate，界面不会卡死。

   协议
     收到  {type:'start', engine, cfg, code, stdin}
     回发  {t:'log',text}    程序 stdout            {t:'err',text}   程序 stderr / 编译错误
           {t:'echo',text}   回显的程序输入         {t:'sys',text}   引擎状态说明
           {t:'warn',text}   提醒                  {t:'image',url}  图片（如 matplotlib 图）
           {t:'result',text} 文本结果（转译/渲染类） {t:'error',p:{msg,line,col,stack}}  可定位到行的错误
           {t:'done',exit,ms}                       结束
   ═════════════════════════════════════════════════════════════════════════════ */
var HR = { engines: {} };
if (typeof window === 'undefined') self.window = self;   /* 内置 VB 解释器的文件按浏览器习惯写 window.VB，在 Worker 里把 window 指向 self */

/* 依次尝试 importScripts 一组候选地址（App 内置 → 国内镜像 → jsdelivr），成功一个就停；返回生效的基址。
   失败原因记在 lastLoadError 里，报错时带上，方便排查（证书 / 跨域 / 路径） */
var lastLoadError = '';
function loadFrom(bases, file) {
  lastLoadError = '';
  for (var i = 0; i < bases.length; i++) { try { importScripts(bases[i] + file); return bases[i] } catch (e) { lastLoadError = (e && e.message) || String(e) } }
  return null;
}
function loadFail(what) { return new Error(what + '文件缺失或加载失败' + (lastLoadError ? '（' + lastLoadError + '）' : '')) }
function dec(s) { return typeof s === 'string' ? s : new TextDecoder('utf-8').decode(s) }
function cut(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '…' : s }
/* 取出字符串里第一个 "line N"，用于把报错对上源码行 */
function lineOf(text) { var m = String(text || '').match(/line (\d+)/); return m ? +m[1] : 0 }

/* 每次运行一套输出/输入句柄 */
HR.setup = function (stdinText) {
  var post = function (m) { try { self.postMessage(m) } catch (e) { } };
  var ob = '', eb = '';
  var flush = function (force) {
    if (ob.length && (force || /\n/.test(ob) || ob.length > 2000)) { post({ t: 'log', text: ob }); ob = '' }
    if (eb.length && (force || /\n/.test(eb) || eb.length > 2000)) { post({ t: 'err', text: eb }); eb = '' }
  };
  var stdin = String(stdinText || ''), spos = 0, t0 = Date.now();
  var h = {
    post: post,
    stdinText: stdin,                                 /* 整段 stdin（C 的 TinyCC 要一次性给它） */
    out: function (s) { ob += String(s == null ? '' : s); flush(false) },
    err: function (s) { eb += String(s == null ? '' : s); flush(false) },
    sys: function (s) { flush(true); post({ t: 'sys', text: String(s) }) },
    warn: function (s) { flush(true); post({ t: 'warn', text: String(s) }) },
    echo: function (s) { post({ t: 'echo', text: String(s) }) },
    /* 预置的 stdin：像终端一样先原样回显，程序读多读少都不会乱序 */
    showStdin: function () { if (stdin) h.echo(stdin) },
    readLine: function () {
      if (spos >= stdin.length) return null;
      var i = stdin.indexOf('\n', spos), line = i < 0 ? stdin.slice(spos) : stdin.slice(spos, i + 1);
      spos += line.length; return line;
    },
    readNumber: function () {
      var m = stdin.slice(spos).match(/^[\t\n\v\f\r ]*(-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)/);
      if (!m) return null; spos += m[0].length; return Number(m[1]);
    },
    error: function (msg, line, stack) { flush(true); post({ t: 'error', p: { msg: cut(msg, 300), line: line || 0, col: 0, stack: cut(stack, 600) } }) },
    result: function (text, extra) { flush(true); var m = { t: 'result', text: String(text) }; if (extra) for (var k in extra) m[k] = extra[k]; post(m) },
    done: function (exit, extra) { flush(true); var m = { t: 'done', exit: exit, ms: Date.now() - t0 }; if (extra) for (var k in extra) m[k] = extra[k]; post(m) },
    fail: function (msg, line) { h.error(msg, line, ''); h.done(1) }
  };
  return h;
};

/* ─────────── Python（Pyodide，CPython 3.14）───────────
   程序写成虚拟文件 /hr_main.py，再用标准库 runpy 执行（等价于 `python main.py`），
   这样报错里的文件名和行号都直接对应编辑器里的代码。 */
HR.engines.python = async function (h, cfg, code) {
  /* Pyodide 0.28+ 不再支持普通(classic) Worker（报 "Classic web workers are not supported"），所以 Python 引擎跑在模块 Worker 里，
     用 ES 模块入口 pyodide.mjs 导出的 loadPyodide；本文件同时也能被当普通 Worker 加载（其它引擎靠 importScripts），两种都支持 */
  var base, loadPy = null;
  if (!HR.module) {
    base = loadFrom(cfg.pyBases, 'pyodide.js');
    if (!base) throw loadFail('Python 引擎');
    loadPy = loadPyodide;
  } else {
    var mods = cfg.pyModules || [], lastErr = '';
    for (var mi = 0; mi < mods.length && !loadPy; mi++) {
      try { var mod = await import(mods[mi]); if (mod && mod.loadPyodide) { loadPy = mod.loadPyodide; base = mods[mi].replace(/[^/]*$/, ''); } }
      catch (e) { lastErr = (e && e.message) || String(e) }
    }
    if (!loadPy) throw new Error('Python 引擎文件缺失或加载失败（' + lastErr + '）');
  }
  h.sys('正在启动 Python 3.14（Pyodide）…');
  var py = await loadPy({ indexURL: base, stdLibURL: cfg.pyStdlib || base + 'python_stdlib.zip', packageBaseUrl: cfg.pyPkg });
  /* Pyodide 0.27+ 的输出回调：raw(码点)、batched(按行字符串)、write(Uint8Array)。用 write + 流式解码，多字节汉字跨块也不会乱码 */
  var tdOut = new TextDecoder('utf-8'), tdErr = new TextDecoder('utf-8');
  /* 回调必须返回"消费了多少字节"，返回 undefined 会被 Pyodide 当成 I/O 错误（Errno 29） */
  var sink = function (h, td, fn) {
    return function (a) {
      var n = a && typeof a.byteLength === 'number' ? a.byteLength : (a && a.length) || 0;
      try { fn(td.decode(a, { stream: true })) }
      catch (e) { h.warn('输出解码异常：' + (e && e.message || e) + ' [' + Object.prototype.toString.call(a) + ']'); try { fn(typeof a === 'string' ? a : String(a)) } catch (_) { } }
      return n;
    }
  };
  py.setStdout({ write: sink(h, tdOut, function (s) { h.out(s) }) });
  py.setStderr({ write: sink(h, tdErr, function (s) { h.err(s) }) });
  py.setStdin({ stdin: function () { return h.readLine() } });
  /* 自动装包：认识的直接 loadPackage，其余非标准库的交给 micropip 试装（需联网） */
  var imps = [], re = /^[ \t]*(?:from[ \t]+([A-Za-z_]\w*)[ \t]+import|import[ \t]+([A-Za-z_][\w.]*))/gm, m;
  var found = code.match(re) || [];
  for (var f = 0; f < found.length; f++) {
    var one = found[f].match(/(?:from[ \t]+|import[ \t]+)([A-Za-z_][\w.]*)/), n = one ? one[1].split('.')[0] : '';
    if (n && imps.indexOf(n) < 0) imps.push(n);
  }
  for (var k = 0; k < imps.length; k++) {
    var nm = imps[k];
    try {
      if (cfg.pyWheels[nm]) { h.sys('正在加载 ' + cfg.pyWheels[nm] + '…'); await py.loadPackage(cfg.pyWheels[nm]) }
      else if (cfg.pyStd.indexOf(nm) < 0 && nm.charAt(0) !== '_') {
        h.sys('正在尝试安装 ' + nm + '（纯 Python 包，需联网）…');
        await py.loadPackage('micropip');
        var micropip = py.pyimport('micropip');
        await micropip.install(nm);
      }
    } catch (e) { h.warn('加载 ' + nm + ' 失败：' + cut(String(e && e.message || e).split('\n').pop(), 160)) }
  }
  h.sys('运行中…');
  h.showStdin();
  py.FS.writeFile('/hr_main.py', code);
  var runpy = py.pyimport('runpy');
  try {
    /* 关键字参数要用 callKwargs 传：直接传 JS 对象会变成 JsProxy，Python 那边报 "JsProxy object is not iterable" */
    runpy.run_path.callKwargs('/hr_main.py', { run_name: '__main__' });
  } catch (e) {
    var type = String(e && e.type || ''), msg = String(e && e.message || e);
    if (type === 'SystemExit') {
      var lastLine = msg.trim().split('\n').pop() || '', cm = lastLine.match(/^SystemExit:\s*(.*)$/), codeTxt = cm ? cm[1].trim() : '';
      if (codeTxt && !/^\d+$/.test(codeTxt)) h.err('SystemExit: ' + codeTxt + '\n');
      h.done(/^\d+$/.test(codeTxt) ? Number(codeTxt) : 0); return;
    }
    var text = HR.cleanTraceback(msg);
    h.err(text + '\n');
    var last = text.trim().split('\n').pop() || type || '运行出错', users = text.match(/File "\/hr_main\.py", line (\d+)/g), lastUser = users ? users[users.length - 1].match(/line (\d+)/) : null;
    h.error(last, lastUser ? +lastUser[1] : 0, text);   /* 行号指向最里层的用户代码帧（出错的那一行） */
    h.done(1); return;
  }
  /* 画了图没保存：自动截图显示出来 */
  if (imps.indexOf('matplotlib') >= 0) {
    try {
      var plt = py.pyimport('matplotlib.pyplot'), nums = plt.get_fignums();
      if (nums && nums.length) {
        var io = py.pyimport('io'), b64 = py.pyimport('base64'), buf = io.BytesIO();
        plt.savefig.callKwargs(buf, { format: 'png', dpi: 110, bbox_inches: 'tight' });
        plt.close('all');
        h.post({ t: 'image', url: 'data:image/png;base64,' + String(b64.b64encode(buf.getvalue()).decode('ascii')) });
      }
    } catch (e) { h.warn('图表输出失败：' + cut(String(e && e.message || e).split('\n').pop(), 120)) }
  }
  h.done(0);
};
/* Pyodide 的报错里夹着它自己的调用栈帧（_pyodide/_base.py、runpy.py），只留用户程序的帧 */
HR.cleanTraceback = function (msg) {
  var lines = String(msg).split('\n'), out = [], i = 0;
  if (!/^Traceback/.test(lines[0] || '')) return String(msg).trim();
  out.push('Traceback (most recent call last):');
  while (i < lines.length) {
    var l = lines[i];
    if (/^\s*File "\/hr_main\.py", line \d+/.test(l)) {
      out.push(l);
      var nxt = lines[i + 1] || '';
      if (/^\s{4}\S/.test(nxt) && !/^\s*File "|^[A-Za-z_.]+(Error|Exception|Exit|Interrupt|Warning)/.test(nxt)) { out.push(nxt); i++ }
    } else if (i > 0 && /\S/.test(l) && !/^\s/.test(l) && !/^File "/.test(l)) { out.push(l) }
    i++;
  }
  return out.join('\n');
};

/* ─────────── C（tinyc-web：TinyCC 编译到 wasm32 并就地运行）─────────── */
HR.engines.c = async function (h, cfg, code) {
  var base = loadFrom(cfg.tinycBases, 'tinyc-web.js');
  if (!base) throw loadFail('C 编译器');
  h.sys('正在加载 C 编译器（TinyCC → WebAssembly）…');
  /* 程序输出边跑边显示（死循环时也能看到之前打印的东西）；编译器的 stderr 先攒着，结束后按行过滤告警再显示 */
  var ob = '', eb = '', errLive = '', errHold = '';
  var TMPMAX = /In file included from \/src\/main\.c:\d+:\n\/sysroot\/include\/stdio\.h:\d+: warning: TMP_MAX redefined\n?/g;
  /* 随包 sysroot 每次包含 <stdio.h> 都会报这条无意义的告警（两行），过滤掉；程序自己的 stderr 原样显示 */
  function feedLine(line) {
    if (/^In file included from \/src\/main\.c:\d+:\s*\n?$/.test(line)) { errHold = line; return }   /* 先攥着，等下一行一起判断 */
    if (errHold) { line = errHold + line; errHold = '' }
    line = line.replace(TMPMAX, '');
    if (line.trim()) h.err(line);
  }
  var tinyc = await TinycWeb.loadTinyc({
    baseUrl: base,
    sysroot: { includeBinaries: true, baseUrl: base + 'sysroot/' },
    io: {
      out: function (s) { var t = dec(s); ob += t; h.out(t) },
      err: function (s) { var t = dec(s); eb += t; errLive += t; var nl; while ((nl = errLive.indexOf('\n')) >= 0) { var line = errLive.slice(0, nl + 1); errLive = errLive.slice(nl + 1); feedLine(line) } },
      in: function () { return null }
    }
  });
  h.sys('编译并运行中…');
  h.showStdin();
  await tinyc.addFile('/src/main.c', code);
  var rc = null, trap = null;
  try {
    rc = HR.cMain(tinyc, h.stdinText);
    if (rc && typeof rc.then === 'function') rc = await rc;
  } catch (e) { trap = String(e && e.message || e) }
  if (errLive) { feedLine(errLive + '\n'); errLive = '' }
  if (errHold) { h.err(errHold); errHold = '' }
  var errors = [], re = /\/src\/main\.c:(\d+):\s*(error|warning|fatal error):\s*([^\n]*)/g, mm;
  var all = eb.matchAll(re);
  for (mm of all) errors.push({ line: +mm[1], kind: mm[2], msg: mm[3] });
  var real = errors.filter(function (e) { return e.kind !== 'warning' });
  if (real.length) {                                   /* 诊断信息已经逐行显示过了，这里只补可定位到行的错误 */
    for (var i = 0; i < real.length; i++) h.error(real[i].msg, real[i].line, eb);
    h.done(1); return;
  }
  if (trap) {
    var tl = trap.toLowerCase(), exit = 134, why = '程序异常终止';
    if (/divide by zero/.test(tl)) { exit = 136; why = '整数除以 0' }
    else if (/out of bounds|out of range/i.test(tl)) { exit = 139; why = '内存越界（数组下标越界、野指针、递归太深或局部数组太大；本机编译器的栈只有 64KB）' }
    else if (/unreachable/.test(tl)) { exit = 134; why = '执行到了不可达代码（abort 或未定义行为）' }
    h.warn('✗ ' + why + '：' + trap.replace(/^Error:\s*tinyc:\s*thread \d+ trapped:\s*/i, ''));
    h.error(why, 0);
    h.done(exit); return;
  }
  h.done(rc || 0);
};
/* 以参数数组方式调用编译器入口（argv 风格） */
HR.cMain = function (tinyc, stdin) {
  return tinyc.callMain(['-nostdlib', '-I/sysroot/include', '-run', '/src/main.c'], { stdin: stdin });
};

/* ─────────── VB（App 内置解释器，7 个文件 vb-1-lex.js … vb-4b-objects.js）─────────── */
HR.engines.vb = function (h, cfg, code) {
  if (typeof VB === 'undefined' || !VB.run) {            /* 按顺序加载一次，之后的运行直接复用 */
    var urls = cfg.vbUrls || [cfg.vbUrl];
    for (var i = 0; i < urls.length; i++) { try { importScripts(urls[i]); } catch (e) { throw new Error('VB 解释器文件缺失或加载失败：' + urls[i]); } }
  }
  h.sys('运行中（内置 VB 解释器）…');
  h.showStdin();
  var r = VB.run(code, {
    stdinReadLine: function () { return h.readLine() },
    stdout: function (s) { h.out(s) }, stderr: function (s) { h.err(s) },
    timeLimitMs: cfg.limit || 8000
  });
  if (r.errors && r.errors.length) for (var i = 0; i < r.errors.length; i++) h.error(r.errors[i].msg, r.errors[i].line, r.errors[i].detail || '');
  h.done(r.exit || 0);
};

/* ─────────── SQL（sql.js，SQLite）：自己切分语句，逐条 prepare/step 取结果 ─────────── */
HR.engines.sql = async function (h, cfg, code) {
  var dir = loadFrom(cfg.sqlDirs, 'sql-wasm.js');
  if (!dir) throw loadFail('SQLite 引擎');
  h.sys('正在加载 SQLite…');
  var SQL = await initSqlJs({ locateFile: function (f) { return dir + f } });
  var db = new SQL.Database(), printed = 0;
  h.sys('运行中…');
  var stmts = HR.splitSql(code);
  for (var k = 0; k < stmts.length; k++) {
    var text = stmts[k];
    if (!text.trim()) continue;
    var st = null;
    try { st = db.prepare(text) }
    catch (e) { db.close(); h.fail('SQL 错误：' + (e && e.message || e), 0); return }
    if (!st) { db.close(); h.fail('SQL 语法错误，无法解析第 ' + (k + 1) + ' 条语句', 0); return }
    var cols = st.getColumnNames(), rows = [];
    try { while (st.step()) rows.push(st.get()) } catch (e) { st.free(); db.close(); h.fail('SQL 运行错误：' + (e && e.message || e), 0); return }
    st.free();
    if (cols.length) { HR.printTable(h, cols, rows); printed++ }
  }
  db.close();
  if (!printed) h.out('(语句执行成功，没有返回结果集；想看数据请在末尾加 SELECT)\n');
  h.done(0);
};
/* 按 ; 切分 SQL 语句（跳过引号内、注释内，以及 BEGIN…END 块内的分号） */
HR.splitSql = function (sql) {
  var out = [], buf = '', depth = 0, i = 0, n = sql.length;
  while (i < n) {
    var c = sql.charAt(i), d = sql.charAt(i + 1);
    if (c === '-' && d === '-') { var j = sql.indexOf('\n', i); if (j < 0) j = n; buf += sql.slice(i, j); i = j; continue }
    if (c === '/' && d === '*') { var j2 = sql.indexOf('*/', i + 2); j2 = j2 < 0 ? n : j2 + 2; buf += sql.slice(i, j2); i = j2; continue }
    if (c === "'" || c === '"' || c === '`' || c === '[') {
      var close = c === '[' ? ']' : c, j3 = i + 1;
      while (j3 < n) {
        if (close !== ']' && sql.charAt(j3) === close && sql.charAt(j3 + 1) === close) { j3 += 2; continue }
        if (sql.charAt(j3) === close) break;
        j3++;
      }
      buf += sql.slice(i, Math.min(j3 + 1, n)); i = j3 + 1; continue;
    }
    var rest = sql.slice(i, i + 6).toLowerCase();
    if (/^begin\b/.test(rest)) depth++;
    if (/^end\b/.test(sql.slice(i, i + 4).toLowerCase())) depth = Math.max(0, depth - 1);
    if (c === ';' && depth === 0) { out.push(buf); buf = ''; i++; continue }
    buf += c; i++;
  }
  out.push(buf);
  return out;
};
HR.printTable = function (h, cols, rows) {
  function width(s) { return String(s == null ? '' : s).replace(/[^\x00-\xff]/g, 'aa').length }
  function pad(s, w) { s = String(s == null ? '' : s); var sw = width(s); return sw >= w ? s : s + ' '.repeat(w - sw) }
  function cell(v) { return v == null ? 'NULL' : typeof v === 'object' ? '<BLOB>' : String(v) }
  var show = rows.slice(0, 500);
  var ws = cols.map(function (c, j) {
    var w = width(c);
    for (var n = 0; n < show.length; n++) w = Math.max(w, width(cell(show[n][j])));
    return Math.min(w, 60);
  });
  h.out(ws.map(function (w, j) { return pad(cols[j], w) }).join(' | ') + '\n');
  h.out(ws.map(function (w) { return '-'.repeat(w) }).join('-+-') + '\n');
  for (var n = 0; n < show.length; n++) h.out(show[n].map(function (v, j) { return pad(cell(v), ws[j]) }).join(' | ') + '\n');
  if (rows.length > 500) h.out('…共 ' + rows.length + ' 行，只显示前 500 行\n');
  else if (!rows.length) h.out('(0 行)\n');
  h.out('\n');
};

/* ─────────── Lua（Fengari，Lua 5.3）─────────── */
HR.engines.lua = function (h, cfg, code) {
  if (!loadFrom([cfg.fengariUrl], '') || typeof fengari === 'undefined') throw loadFail('Lua 引擎');
  h.sys('运行中（Fengari / Lua 5.3）…');
  h.showStdin();
  var lua = fengari.lua, lauxlib = fengari.lauxlib, to_luastring = fengari.to_luastring, to_jsstring = fengari.to_jsstring, L = fengari.L;
  /* 它没有 io 表、print 直接走 console.log：接管成终端输出，并补一个 io.write / io.read */
  lua.lua_pushcfunction(L, function (LS) {
    var parts = [];
    for (var i = 1; i <= lua.lua_gettop(LS); i++) { lauxlib.luaL_tolstring(LS, i); parts.push(to_jsstring(lua.lua_tostring(LS, -1))); lua.lua_pop(LS, 1) }
    h.out(parts.join('\t') + '\n'); return 0;
  });
  lua.lua_setglobal(L, to_luastring('print'));
  lua.lua_newtable(L);
  lua.lua_pushcfunction(L, function (LS) {
    var s = '';
    for (var i = 1; i <= lua.lua_gettop(LS); i++) { lauxlib.luaL_tolstring(LS, i); s += to_jsstring(lua.lua_tostring(LS, -1)); lua.lua_pop(LS, 1) }
    h.out(s); return 0;
  });
  lua.lua_setfield(L, -2, to_luastring('write'));
  lua.lua_pushcfunction(L, function (LS) {
    var fmt = lua.lua_gettop(LS) === 0 || lua.lua_isnoneornil(LS, 1) ? 'l' : to_jsstring(lua.lua_tostring(LS, 1)).replace(/^\*/, '');
    if (fmt === 'n') { var v = h.readNumber(); if (v === null) { lua.lua_pushnil(LS); return 1 } lua.lua_pushnumber(LS, v); return 1 }
    var line = h.readLine();
    if (line === null) { lua.lua_pushnil(LS); return 1 }
    lua.lua_pushstring(LS, to_luastring(fmt === 'l' ? line.replace(/\n$/, '') : line)); return 1;
  });
  lua.lua_setfield(L, -2, to_luastring('read'));
  lua.lua_setglobal(L, to_luastring('io'));
  /* 把用户代码当成名为 main.lua 的文件交给 Lua 编译；再用 xpcall 包一层，出错时拿到带行号的栈 */
  var status = lauxlib.luaL_loadbuffer(L, to_luastring(code), code.length, to_luastring('@main.lua'));
  if (status !== lua.LUA_OK) {
    var msg = lua.lua_tojsstring(L, -1); lua.lua_pop(L, 1);
    h.err('语法错误：' + msg + '\n'); h.error(msg, lineOf(msg), ''); h.done(1); return;
  }
  lua.lua_setglobal(L, to_luastring('__hrChunk'));
  lua.lua_getglobal(L, to_luastring('xpcall'));
  lua.lua_getglobal(L, to_luastring('__hrChunk'));
  lua.lua_getglobal(L, to_luastring('debug'));
  lua.lua_getfield(L, -1, to_luastring('traceback'));
  lua.lua_remove(L, -2);
  var ok = lua.lua_pcall(L, 2, 2, 0);
  if (ok !== lua.LUA_OK) {
    var em0 = lua.lua_tojsstring(L, -1); lua.lua_pop(L, 1);
    h.err('运行时错误：' + String(em0 || '').split('\n')[0] + '\n'); h.error(String(em0 || '').split('\n')[0], lineOf(em0), em0); h.done(1); return;
  }
  var okv = lua.lua_toboolean(L, -2);
  if (!okv) {
    var em = lua.lua_tojsstring(L, -1); lua.lua_pop(L, 2);
    var first = String(em || '').split('\n')[0];
    h.err('运行时错误：' + String(em || '').split('\n').slice(0, 4).join('\n') + '\n');
    h.error(first, lineOf(first), em); h.done(1); return;
  }
  lua.lua_pop(L, 2);
  h.done(0);
};

/* ─────────── PHP（php-wasm，引擎需联网加载）─────────── */
HR.engines.php = async function (h, cfg, code) {
  h.sys('正在加载 PHP 8.4（需联网）…');
  var mod = null, lastErr = null;
  for (var i = 0; i < cfg.phpBases.length && !mod; i++) { try { mod = await import(cfg.phpBases[i] + 'PhpWeb.mjs') } catch (e) { lastErr = e } }
  if (!mod) throw new Error('PHP 引擎加载失败（需要联网）：' + (lastErr && lastErr.message || lastErr));
  var php = new mod.PhpWeb(), tail = '';
  php.addEventListener('output', function (e) {
    var s = dec(e.detail && e.detail[0] != null ? e.detail[0] : e.detail);
    tail = (tail + s).slice(-4000);
    if (/\b(Fatal error|Parse error|Warning|Notice|Deprecated)\b/.test(s)) h.err(s); else h.out(s);
  });
  await new Promise(function (res, rej) { php.addEventListener('ready', res); setTimeout(function () { rej(new Error('PHP 引擎初始化超时')) }, 30000) });
  h.sys('运行中…');
  h.showStdin();
  var rc = await HR.phpRun(php, code);
  var fm = tail.match(/run script:(\d+)/);
  if (rc) h.error('PHP 以错误码 ' + rc + ' 结束（语法错误或致命错误，详见输出）', fm ? +fm[1] : 0, '');
  h.done(rc || 0);
};
HR.phpRun = function (php, code) { return php.run(code) };

/* ─────────── TypeScript 转译（只转译，不执行；结果由父页按 JS 页面运行）─────────── */
HR.engines.ts = function (h, cfg, code) {
  if (!loadFrom(cfg.tsUrls, '')) throw loadFail('TypeScript 编译器');
  h.sys('正在转译 TypeScript…');
  var errs = [], out;
  try { out = ts.transpileModule(code, { fileName: 'main.ts', reportDiagnostics: true, compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ES2020, removeComments: false } }) }
  catch (e) { h.fail('TypeScript 转译失败：' + (e && e.message || e), 0); return }
  (out.diagnostics || []).forEach(function (d) {
    var pos = d.file && d.start != null ? d.file.getLineAndCharacterOfPosition(d.start) : { line: 0, character: 0 };
    errs.push({ msg: cut(ts.flattenDiagnosticMessageText(d.messageText, '\n'), 240), line: pos.line + 1, kind: d.category === 0 ? 'warning' : 'error' });
  });
  h.result(out.outputText, { diagnostics: errs });
  h.done(0);
};

/* ─────────── Markdown 渲染（只产出安全 HTML，html:false）─────────── */
HR.engines.md = function (h, cfg, code) {
  if (!loadFrom(cfg.mdUrls, '')) throw loadFail('Markdown 渲染器');
  h.sys('正在排版…');
  var md = markdownit({ html: false, breaks: true, linkify: false, typographer: false });
  h.result(md.render(code));
  h.done(0);
};

/* ─────────── 入口 ─────────── */
self.onmessage = function (e) {
  var m = e.data;
  if (!m || m.type !== 'start') return;
  self.onmessage = null;
  HR.module = !!m.module;                             /* 模块 Worker 里没有可用的 importScripts（调用会抛错），引擎按这个标志选加载方式 */
  var h = HR.setup(m.stdin), fn = HR.engines[m.engine];
  if (!fn) { h.fail('未知引擎：' + m.engine, 0); return }
  try {
    var p = fn(h, m.cfg || {}, String(m.code || ''));
    if (p && typeof p.then === 'function') p.catch(function (err) { h.fail('运行异常：' + (err && err.message || err), 0) });
  } catch (err) { h.fail('运行异常：' + (err && err.message || err), 0) }
};
