'use strict';
/* HTML速跑 · 终端页（runner.js）
   运行视图里那个"终端"页面的全部逻辑：画输出、起 Worker、超时强杀、跑云端、把一切上报给父页。
   页面里只有一份内联数据 window.__CFG__（JSON），没有任何拼接出来的代码。 */
(function () {
  var CFG = window.__CFG__ || {};
  var out = document.getElementById('out'), bar = document.getElementById('bar');
  var st = document.getElementById('st'), tm = document.getElementById('tm');
  var hasParent = parent !== window;
  var rt = function (t, p) { try { if (hasParent && parent.__hrRuntime) parent.__hrRuntime.push(t, p) } catch (e) { } };
  var t0 = 0, lines = 0, LIMIT = 6000;

  /* 流式输出按"行"落盘：一段输出没以换行结尾时，下一段续写到同一行（printf 分几次写出的内容不会被打成两行）；
     以换行结尾时不再多补一个空行 */
  var pending = null;
  function add(text, cls) {
    if (lines > LIMIT) return;
    var parts = String(text == null ? '' : text).split('\n'), klass = 'l ' + (cls || '');
    for (var i = 0; i < parts.length; i++) {
      var last = i === parts.length - 1;
      if (last && parts[i] === '') { pending = null; continue }
      var d = (i === 0 && pending && pending.className === klass && pending.parentNode === out) ? pending : null;
      if (!d) {
        if (lines > LIMIT) { var tip = document.createElement('div'); tip.className = 'l sys'; tip.textContent = '…输出太多，后面的不再显示（AI 仍可用 get_console 分段读取）'; out.appendChild(tip); lines++; break }
        d = document.createElement('div'); d.className = klass; out.appendChild(d); lines++;
      }
      d.textContent += parts[i];
      pending = last ? d : null;
    }
    out.scrollTop = out.scrollHeight;
  }
  var clip = function (s) { return String(s == null ? '' : s).slice(0, 2000) };

  /* 运行中顶栏出现「⏹」：杀掉 Worker / 中止云端请求（死循环、等输入、包加载太久时不用干等超时） */
  var kill = null, stopBtn = document.getElementById('stop');
  if (stopBtn) stopBtn.onclick = function () { if (!kill) return; var k = kill; R.disarm(); R.warn('⏹ 已手动停止。'); k() };

  var R = window.R = {
    cfg: CFG,
    status: function (text, cls) { st.textContent = text; bar.className = cls || '' },
    elapsed: function (on) {
      clearInterval(tm._iv);
      if (on) { t0 = Date.now(); tm._iv = setInterval(function () { tm.textContent = ((Date.now() - t0) / 1000).toFixed(1) + 's' }, 100) }
      else if (t0) tm.textContent = ((Date.now() - t0) / 1000).toFixed(2) + 's';
    },
    log: function (s) { add(s, ''); rt('console', { level: 'log', text: clip(s) }) },
    err: function (s) { add(s, 'err'); rt('console', { level: 'error', text: clip(s) }) },
    sys: function (s) { add(s + '\n', 'sys') },
    warn: function (s) { add(s + '\n', 'warn'); rt('console', { level: 'warn', text: clip(s) }) },
    echo: function (s) { add(s, 'in') },
    image: function (url) { var im = document.createElement('img'); im.className = 'plot'; im.src = url; out.appendChild(im); out.scrollTop = out.scrollHeight },
    error: function (p) { rt('error', p) },
    done: function (info) {
      R.disarm();
      R.elapsed(false);
      var ms = info.ms != null ? info.ms : (t0 ? Date.now() - t0 : 0);
      if (info.exit === 0) R.status('✓ 运行完成 · ' + (ms / 1000).toFixed(2) + 's', 'done');
      else if (info.timeout) R.status('⏱ 超时终止（超过 ' + Math.round(info.timeout / 1000) + ' 秒）', 'fail');
      else R.status('✗ 退出码 ' + info.exit + ' · ' + (ms / 1000).toFixed(2) + 's', 'fail');
      try { if (hasParent && parent.__hrDone) parent.__hrDone(info) } catch (e) { }
    },
    /* 起一个 Web Worker（hr-worker.js）跑本机引擎：超时就 terminate，死循环不会卡住界面。
       Python 必须用模块 Worker（Pyodide 0.28+ 不支持普通 Worker）；其它引擎用普通 Worker（importScripts 加载脚本） */
    startWorker: function (engine, cfg, code, stdin, timeoutMs) {
      var worker, killed = false;
      try { worker = new Worker(cfg.workerUrl, engine === 'python' ? { type: 'module' } : undefined) }
      catch (e) { R.err('无法启动运行线程：' + e.message); R.done({ exit: 1 }); return }
      var to = setTimeout(function () {
        killed = true; worker.terminate();
        R.warn('⏱ 运行超过 ' + Math.round(timeoutMs / 1000) + ' 秒，已强制停止（多半是死循环，或在等输入）。');
        R.done({ exit: 124, timeout: timeoutMs });
      }, timeoutMs);
      worker.onmessage = function (e) {
        var m = e.data;
        if (m.t === 'log') R.log(m.text); else if (m.t === 'err') R.err(m.text); else if (m.t === 'sys') R.sys(m.text);
        else if (m.t === 'warn') R.warn(m.text); else if (m.t === 'echo') R.echo(m.text); else if (m.t === 'image') R.image(m.url);
        else if (m.t === 'error') R.error(m.p);
        else if (m.t === 'done') { if (!killed) { clearTimeout(to); worker.terminate(); R.done(m) } }
      };
      worker.onerror = function (e) {
        if (killed) return; clearTimeout(to); worker.terminate();
        var msg = (e && e.message) || '运行线程异常';
        R.err(msg + '\n'); R.error({ msg: msg, line: 0, col: 0, stack: '' }); R.done({ exit: 1 });
      };
      R.elapsed(true);
      R.arm(function () { killed = true; clearTimeout(to); worker.terminate(); R.done({ exit: 130 }) });
      worker.postMessage({ type: 'start', engine: engine, cfg: cfg, code: code, stdin: stdin || '', module: engine === 'python' });
    },
    /* 云端编译运行（Wandbox）：代码作为 JSON 数据 POST 过去，本机不执行任何东西 */
    startCloud: async function (info, code, stdin) {
      var started = Date.now(), stopped = false;
      R.status('☁ 上传到云端，编译运行中…');
      R.sys('☁ ' + info.name + ' · ' + info.note + '（代码发送到 wandbox.org 在线编译，单次限时约 30 秒）');
      R.elapsed(true);
      var ctl = new AbortController(), tid = setTimeout(function () { ctl.abort() }, 150000), j;
      R.arm(function () { stopped = true; clearTimeout(tid); ctl.abort(); R.done({ exit: 130, ms: Date.now() - started }) });
      var body = JSON.stringify({ code: cloudPrepare(info, code), compiler: info.compiler, stdin: stdin || '' });
      try {
        var r = await fetch('https://wandbox.org/api/compile.json', { method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'application/json' }, body: body });
        if (r.status >= 500) {                              /* 云端偶发 502/503/504（它自己编译超时）：等几秒重试一次 */
          clearTimeout(tid);
          R.sys('☁ 云端服务繁忙（HTTP ' + r.status + '），3 秒后重试一次…');
          await new Promise(function (res) { setTimeout(res, 3000) });
          if (stopped) return;
          tid = setTimeout(function () { ctl.abort() }, 150000);
          r = await fetch('https://wandbox.org/api/compile.json', { method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'application/json' }, body: body });
        }
        clearTimeout(tid);
        if (!r.ok) throw new Error('云端接口 HTTP ' + r.status + (r.status === 429 ? '（请求太频繁，稍等几秒再试）' : ''));
        j = await r.json();
      } catch (e) {
        if (stopped) return;
        clearTimeout(tid);
        var why = e && e.name === 'AbortError' ? '150 秒内没有拿到结果（网络不通或服务繁忙）' : ((e && e.message) || String(e));
        R.err('☁ 云端运行失败：' + why + '\n'); R.error({ msg: '云端运行失败：' + why, line: 0, col: 0, stack: '' });
        R.done({ exit: 1, ms: Date.now() - started }); return;
      }
      var ce = j.compiler_error || '', co = j.compiler_output || '', po = j.program_output || '', pe = j.program_error || '';
      var exit = parseInt(j.status, 10) || 0, i, e;
      if (ce.trim() || co.trim()) {
        R.sys('—— 编译器 ——');
        if (ce.trim()) R.err(ce.trim() + '\n');
        if (co.trim()) R.log(co.trim() + '\n');
      }
      if (po) R.log(/\n$/.test(po) ? po : po + '\n');
      if (pe.trim()) R.err(pe.trim() + '\n');
      var errs = parseCompileErrors(info.file, ce);
      for (i = 0; i < errs.length; i++) R.error({ msg: errs[i].msg, line: errs[i].line, col: errs[i].col || 0, stack: cut(ce, 600) });
      if (exit !== 0 && !errs.length) {
        var re = runtimeError(info.file, pe);
        R.error({ msg: re.msg, line: re.line, col: 0, stack: cut(pe, 600) });
      }
      var note = explainExit(exit, j.signal);
      if (note) R.warn(note);
      if (exit !== 0 && !errs.length && !pe.trim() && !note) R.warn('程序以退出码 ' + exit + ' 结束，没有输出错误信息。');
      R.done({ exit: exit, ms: Date.now() - started });
    }
  };
  R.arm = function (fn) { kill = fn; if (stopBtn) stopBtn.style.display = '' };
  R.disarm = function () { kill = null; if (stopBtn) stopBtn.style.display = 'none' };
  function cut(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '…' : s }

  /* 云端执行前对代码做的适配 */
  function cloudPrepare(info, code) {
    if (info.kind === 'java') return javaAdapt(code);
    return code;
  }
  /* Java：云端文件名固定叫 prog.java，public 类名必须和文件名一致——所以去掉顶层的 public，
     再删掉 package 行（否则运行时找不到类）。类内部的 public（方法、字段、嵌套类）不动。 */
  function javaAdapt(code) {
    var s = code.replace(/^[ \t]*package\s+[\w.]+\s*;?[ \t]*\r?\n?/m, '');
    var mask = maskCode(s), depth = 0, out = '';
    for (var i = 0; i < s.length; i++) {
      var ch = mask.charAt(i);
      if (ch === '{') depth++;
      else if (ch === '}') depth = Math.max(0, depth - 1);
      else if (ch === 'p' && depth === 0 && mask.slice(i, i + 6) === 'public' && !/[\w$]/.test(mask.charAt(i + 6) || '')
        && /^\s+(?:(?:final|abstract|static|sealed|non-sealed|strictfp)\s+)*(?:class|interface|enum|record|@interface)\b/.test(mask.slice(i + 6, i + 120))) {
        out += '      '; i += 5; continue;
      }
      out += s.charAt(i);
    }
    return out;
  }
  /* 把字符串字面量、字符字面量、注释都抹成同样长度的空白，方便只看代码结构 */
  function maskCode(s) {
    var out = s.split(''), i = 0, n = s.length;
    function blank(a, b) { for (var k = a; k < b && k < n; k++) if (out[k] !== '\n') out[k] = ' ' }
    while (i < n) {
      var c = s.charAt(i), d = s.charAt(i + 1);
      if (c === '/' && d === '/') { var j = s.indexOf('\n', i); j = j < 0 ? n : j; blank(i, j); i = j; continue }
      if (c === '/' && d === '*') { var j2 = s.indexOf('*/', i + 2); j2 = j2 < 0 ? n : j2 + 2; blank(i, j2); i = j2; continue }
      if (c === '"' || c === "'") { var k = i + 1; while (k < n && s.charAt(k) !== c) { if (s.charAt(k) === '\\') k++; k++ } blank(i, Math.min(k + 1, n)); i = k + 1; continue }
      i++;
    }
    return out.join('');
  }
  /* 把各家编译器的报错统一成 {line, col, msg} */
  function parseCompileErrors(file, text) {
    var res = [], patterns = [
      /* gcc / clang / rustc / go:  file:行:列: error: 信息   或  --> file:行:列 */
      new RegExp('^(?:\\.\\/)?' + file + ':(\\d+):(\\d+):\\s*(?:fatal error|error):\\s*([^\\n]*)$', 'gm'),
      new RegExp('^\\s*-->\\s*(?:\\.\\/)?' + file + ':(\\d+):(\\d+)', 'gm'),
      /* javac:  file:行: error: 信息    ·   mcs:  file(行,列): error CSxxxx: 信息   ·   fpc: file(行,列) Error: 信息 */
      new RegExp('^' + file + ':(\\d+):\\s*error:\\s*([^\\n]*)$', 'gm'),
      new RegExp('^' + file + '\\((\\d+),(\\d+)\\):\\s*(?:error|fatal)\\s*[A-Z]*\\d*:\\s*([^\\n]*)$', 'gim'),
    ];
    patterns.forEach(function (re, pi) {
      var m, all = text.matchAll(re);
      for (m of all) res.push({ line: +m[1], col: pi === 0 || pi === 1 || pi === 3 ? +(m[2] || 0) : 0, msg: (pi === 1 ? rustMessage(text, m.index) : m[pi === 0 ? 3 : (pi === 3 ? 3 : 2)]).trim() });
    });
    return res;
  }
  /* rustc 的格式是 error[E0384]: 信息 换行 --> 位置：按位置反推出它上面那条 error 行 */
  function rustMessage(text, idx) {
    var before = text.slice(0, idx).split('\n');
    for (var i = before.length - 1; i >= 0 && i >= before.length - 6; i--) if (/^error(\[[^\]]+\])?:/.test(before[i])) return before[i].replace(/^error(\[[^\]]+\])?:\s*/, '');
    return '编译错误';
  }
  /* 运行期错误里能对上源码行的：Python 的 File "...", line N；Java 的 类名.java:行；Rust 的 prog.rs:行:列 */
  function runtimeError(file, text) {
    var lines = String(text || '').split('\n'), msg = '', line = 0, base = file.replace(/^\w+\./, '').replace(/\.\w+$/, '');
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i];
      var py = l.match(/File "[^"]*\/?([\w.]+)", line (\d+)/);
      if (py && py[1] === file) { line = +py[2]; continue }
      var ja = l.match(/\(([\w$]+)\.java:(\d+)\)/);
      if (ja && ja[1] === base) { line = +ja[2]; continue }
      var rs = l.match(/^(?:thread '[^']*' panicked at )?([\w.]+):(\d+):\d+:/);
      if (rs && rs[1] === file) { line = +rs[2]; }
      if (/\S/.test(l) && !/^\s+(at |File |\.\.\.|traceback|in <|--)/i.test(l) && !/^\s*$/.test(l)) msg = l.trim();
    }
    return { msg: msg || '运行时错误', line: line };
  }
  /* 退出码 → 人话 */
  function explainExit(exit, signal) {
    var s = String(signal || '');
    if (exit === 137 || exit === 124 || exit === 143 || /killed|timeout/i.test(s)) return '⏱ 超过云端的运行时限（约 30 秒）被强制结束：检查是否有死循环、漏了结束条件，或程序在等输入。';
    if (exit === 139 || /segmentation/i.test(s)) return '✗ 段错误（Segmentation fault）：常见原因是数组越界、空指针/野指针、递归太深。';
    if (exit === 134 || /abort/i.test(s)) return '✗ 程序 abort：常见原因是断言失败、C++ 未捕获的异常、double free。';
    if (exit === 136 || /floating/i.test(s)) return '✗ 浮点异常：整数除以 0 或溢出。';
    return '';
  }

  /* ── 启动 ── */
  function showCode() {
    R.status('源代码', '');
    var lines = String(CFG.code || '').split('\n');
    R.log(lines.map(function (l, i) { return String(i + 1).padStart(3, ' ') + ' │ ' + l }).join('\n') + '\n');
    R.done({ exit: 0 });
  }
  function runButton(label, fn) {
    var b = document.createElement('button'); b.id = 'runbtn'; b.className = 'cloud'; b.textContent = label;
    b.onclick = function () { b.disabled = true; b.remove(); fn() };
    out.parentNode.insertBefore(b, out);
    R.status('就绪', 'done');
  }
  if (CFG.mode === 'worker') {
    var L = CFG.limit || 10000;
    if (CFG.auto) R.startWorker(CFG.engine, CFG.cfg, CFG.code, CFG.stdin, CFG.timeoutMs || L);
    /* 发布到公网的页面：不自动跑（Python 引擎 10 多 MB，等访客点了再加载） */
    else runButton('▶ 运行' + (CFG.title ? '（' + CFG.title + '）' : ''), function () { R.startWorker(CFG.engine, CFG.cfg, CFG.code, CFG.stdin, CFG.timeoutMs || L) });
  } else if (CFG.mode === 'cloud') {
    if (CFG.auto) R.startCloud(CFG.cloud, CFG.code, CFG.stdin);
    else runButton('☁️ 运行（代码将发送到 wandbox.org）', function () { R.startCloud(CFG.cloud, CFG.code, CFG.stdin) });
  } else if (CFG.mode === 'ai') {
    if (hasParent && parent.__hrAiSim) parent.__hrAiSim(CFG.code, R);
    else { R.sys('Lean 4 需要在 HTML速跑 App 里用 AI 模拟编译；本页只展示源代码。'); showCode() }
  } else showCode();
})();
