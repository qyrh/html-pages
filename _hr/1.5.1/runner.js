'use strict';
/* HTML速跑 · 终端页（runner.js）
   运行视图里那个"终端"页面的全部逻辑：画输出、起 Worker、超时强杀、跑云端、把一切上报给父页。
   页面里只有一份内联数据 window.__CFG__（JSON），没有任何拼接出来的代码。
   云端部分见下方的 HRC：Wandbox / Compiler Explorer / JetBrains Kotlin Playground 三家公开的在线编译服务。 */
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
  function cut(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '…' : s }
  function buildErrText(sp) { return (sp.tagged || []).concat(sp.plain || []).join('\n') }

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
       Python 必须用模块 Worker（Pyodide 0.28+ 不支持普通 Worker）；其它引擎用普通 Worker（importScripts 加载脚本）。
       files：多文件项目的全部文件（单文件为 null），入口文件内容仍是 code */
    startWorker: function (engine, cfg, code, stdin, timeoutMs, files) {
      var worker, killed = false, why = '';
      /* 内核太旧时引擎文件根本解析不了（TypeScript / Python / C / SQL 的随包库用了新语法）：先说清楚，别让人对着"文件缺失"发愁 */
      try { why = HRCOMPAT.check(engine) } catch (x) { why = '' }
      if (why) { R.err(why + '\n'); R.error({ msg: why, line: 0, col: 0, stack: '' }); R.done({ exit: 1 }); return }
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
        var msg = (e && e.message) || '运行线程异常', hint = '';
        try { hint = HRCOMPAT.why(engine, e) } catch (x) { hint = '' }
        R.err((hint ? hint + '\n（' : '') + msg + (hint ? '）' : '') + '\n');
        R.error({ msg: hint ? hint + '（' + msg.slice(0, 120) + '）' : msg, line: 0, col: 0, stack: '' }); R.done({ exit: 1 });
      };
      R.elapsed(true);
      R.arm(function () { killed = true; clearTimeout(to); worker.terminate(); R.done({ exit: 130 }) });
      worker.postMessage({ type: 'start', engine: engine, cfg: cfg, code: code, stdin: stdin || '', module: engine === 'python', files: files || null, entry: files && files.length ? (CFG.entry || (files[0] && files[0].name)) : '' });
    },
    /* 云端编译运行：代码（多文件时连同其它文件）作为 JSON 数据 POST 到云端，本机不执行任何东西 */
    startCloud: function (info, code, stdin, files) {
      var started = Date.now(), stopped = false;
      var ac = HRCOMPAT.ac();                                   /* 原生 AbortController，旧内核上是兼容层的实现 */
      R.status('☁ 上传到云端，编译运行中…');
      R.elapsed(true);
      R.arm(function () { stopped = true; ac.abort(); R.done({ exit: 130, ms: Date.now() - started }) });
      var ctl = { signal: ac.signal, stopped: function () { return stopped }, onStatus: function (t) { if (!stopped) R.status(t) }, onLog: function (t) { if (!stopped) R.sys(t) } };
      R.sys('☁ ' + info.name + ' · ' + info.note + (info.checkOnly ? '（只做编译检查）' : '') + '\n  代码将发送到 ' + HRC.hostName(info) + ' 在线编译运行，结果返回本机显示。');
      HRC.run(info, code, stdin || '', files || null, ctl).then(function (r) {
        if (stopped) return;
        R.showCloud(info, r, Date.now() - started);
      }).catch(function (e) {
        if (stopped) return;
        var why = e && e.name === 'AbortError' ? '等待云端结果时被中止' : ((e && e.message) || String(e));
        R.err('☁ 云端运行失败：' + why + '\n'); R.error({ msg: '云端运行失败：' + why, line: 0, col: 0, stack: '' });
        R.done({ exit: 1, ms: Date.now() - started });
      });
    },
    /* 把一次云端结果画到终端上 */
    showCloud: function (info, r, ms) {
      var i, d;
      if (r.provider !== info.via[0][0]) R.sys('☁ ' + HRC.HOST[info.via[0][0]] + ' 不可用，已改用 ' + HRC.HOST[r.provider]);
      if (r.buildOut.trim()) R.log(r.buildOut.trim() + '\n');          /* 编译阶段自己打印的信息 */
      if (r.buildErr.trim()) {
        R.sys('—— 编译器 ——');
        var bl = r.buildErr.trim().replace(/<source>/g, info.file).split('\n');
        for (i = 0; i < Math.min(bl.length, 120); i++) (r.diags.length && /^\s*(error|warning)\b/i.test(bl[i]) ? R.warn : R.err)(bl[i] + '\n');
        if (bl.length > 120) R.sys('…（编译器输出共 ' + bl.length + ' 行，只显示前 120 行）');
      }
      if (r.out) R.log(/\n$/.test(r.out) ? r.out : r.out + '\n');
      if (r.err.trim()) R.err(r.err.trim() + '\n');
      for (i = 0; i < r.diags.length; i++) {
        d = r.diags[i];
        R.error({ msg: (d.severity === 'warning' ? '警告: ' : '') + d.msg, line: d.line || 0, col: d.col || 0, stack: d.stack || cut(r.buildErr, 600), file: d.file || '' });
      }
      if (r.timedOut) R.warn('⏱ 超过云端的运行时限被强制结束：检查是否有死循环、漏了结束条件，或程序在等输入。');
      if (info.checkOnly && !r.compileFailed) R.sys('✓ 编译通过' + (r.buildErr.trim() ? '（有警告，见上）' : '') + '——这类代码只能检查能否编译，云端不能执行它。');
      var note = explainExit(r.exit, r.signal);
      if (note) R.warn(note);
      if (r.exit !== 0 && !r.diags.length && !r.compileFailed && !r.err.trim() && !note) R.warn('程序以退出码 ' + r.exit + ' 结束，没有输出错误信息。');
      R.done({ exit: r.compileFailed ? 1 : r.exit, ms: ms, provider: r.provider });
    }
  };
  R.arm = function (fn) { kill = fn; if (stopBtn) stopBtn.style.display = '' };
  R.disarm = function () { kill = null; if (stopBtn) stopBtn.style.display = 'none' };

  /* ═══════════ 云端适配器 ═══════════
     w = Wandbox          POST https://wandbox.org/api/compile.json             { code, codes:[{file,code}], compiler, stdin }
     g = Compiler Explorer POST https://godbolt.org/api/compiler/<id>/compile   { source, files:[{filename,contents}], options:{…} }
     k = Kotlin Playground POST https://api.kotlinlang.org/api/<ver>/compiler/run { args, files:[{name,text,publicId}], confType:'java' }
     统一返回 { provider, exit, signal, timedOut, out, err, buildOut, buildErr, diags:[{file,line,col,severity,msg}], compileFailed }
     服务本身不可用时抛 provider 错误 → run() 自动换下一个后端；代码编译错误不算服务失败。 */
  var HRC = window.HRC = {
    HOST: { w: 'wandbox.org', g: 'godbolt.org', k: 'api.kotlinlang.org' },
    KVER: '2.5.0',
    ANSI: /\u001b\[[0-9;]*[A-Za-z]/g,
    ProviderError: function (msg) { var e = new Error(msg); e.provider = true; return e },
    aborted: function () { var e = new Error('aborted'); e.name = 'AbortError'; return e },
    hostName: function (info) {
      var hs = [], seen = {};
      for (var i = 0; i < info.via.length; i++) { var h = HRC.HOST[info.via[i][0]]; if (!seen[h]) { seen[h] = 1; hs.push(h) } }
      return hs.join(' / ');
    },
    /* Compiler Explorer 的 stdout/stderr 是"每行一项"的数组：拼回整段文本，去掉 ANSI 颜色码 */
    txt: function (arr) {
      if (!arr || !arr.length) return '';
      if (typeof arr === 'string') return arr.replace(HRC.ANSI, '');
      var lines = [];
      for (var i = 0; i < arr.length; i++) { var t = arr[i] == null ? '' : (typeof arr[i] === 'string' ? arr[i] : (arr[i].text || '')); lines.push(String(t).replace(HRC.ANSI, '')) }
      return lines.join('\n');
    },
    /* 带超时 + 可中止的 JSON POST（超时和中止都走兼容层 HRCOMPAT，没有原生 AbortController 的旧内核上同样生效）；HTTP 非 200 / 非 JSON → provider 错误 */
    fetchJson: function (url, opts, ctl, ms) {
      return HRCOMPAT.readText(url, opts, ms, ctl && ctl.signal)
        .then(function (r) {
          var j = null; try { j = JSON.parse(r.text) } catch (e) { j = null }
          if (!r.ok) throw HRC.ProviderError('HTTP ' + r.status + (r.status === 429 ? '（请求太频繁）' : /^(502|503|504)$/.test(String(r.status)) ? '（服务繁忙）' : '') + (j && j.error ? ' ' + cut(String(j.error), 120) : ''));
          if (!j) throw HRC.ProviderError('返回内容不是 JSON：' + cut(r.text.replace(/\s+/g, ' '), 100));
          return j;
        })
        .catch(function (e) {
          if (e && e.name === 'AbortError') { if (ctl && ctl.signal && ctl.signal.aborted) throw HRC.aborted(); throw HRC.ProviderError(Math.round(ms / 1000) + ' 秒内没有拿到结果（网络不通或服务繁忙）') }
          if (e && e.name === 'TimeoutError') throw HRC.ProviderError(Math.round(ms / 1000) + ' 秒内没有拿到结果（网络不通或服务繁忙）');
          throw e;
        });
    },
    /* 主入口：按 via 顺序尝试。files = 多文件项目的全部文件（含入口）；多文件时只用支持多文件的后端 */
    run: function (info, code, stdin, files, ctl) {
      ctl = ctl || {};
      var multi = !!(files && files.length > 1);
      var aux = multi ? files.filter(function (f) { return f.name !== info.file }) : [];
      HRC.projNames = {}; (files || []).forEach(function (f) { if (f && f.name) HRC.projNames[f.name] = 1 });   /* 运行期栈里哪些文件是用户项目的（多文件时报错要指回对应文件） */
      HRC.mergeMap = null;
      var list = info.via.filter(function (v) { return !multi || (info.multi && info.multi[v[0]]) });
      var mg = null;
      if (multi && HRC.merge[info.kind]) {                          /* 云端收不了这些文件（.NET / Go / PHP / 脚本类只收一个源文件；C/C++ 只把别的文件当头文件）：按语言规则合并后再发，报错行号映射回各文件 */
        mg = HRC.merge[info.kind](info, code, aux);
        if (mg) {
          code = mg.code; HRC.mergeMap = mg.map;
          if (mg.aux && mg.aux.length) aux = mg.aux;                 /* 还要作为附件上传的（C/C++ 的 .h）：仍走支持多文件的那家 */
          else { aux = []; multi = false; list = info.via.slice(); }
          ctl.onLog && ctl.onLog('☁ 云端收不了多个源文件：已把 ' + mg.names + ' 合并后发送' + (aux.length ? '（' + aux.map(function (f) { return f.name }).join('、') + ' 仍作为附件）' : '') + '，报错仍对应到各自文件。');
        }
      }
      if (!list.length) { list = [info.via[0]]; if (!(mg && mg.aux && mg.aux.length)) ctl.onLog && ctl.onLog('⚠ ' + info.name + ' 的云端服务不支持多文件，只运行入口文件 ' + info.file + '（请把其它文件的内容合并进去）。') }
      var i = 0;
      function attempt(n) {
        var v = list[i];
        ctl.onStatus && ctl.onStatus('☁ ' + HRC.HOST[v[0]] + ' 编译运行中…');
        var fn = v[0] === 'w' ? HRC.wandbox : v[0] === 'g' ? HRC.godbolt : HRC.kotlin;
        ctl.hasNext = i + 1 < list.length;   /* 后面还有别的后端：这一家繁忙时就不用等几秒重试了，直接换下一家（它家 504 一次就要等 60 秒） */
        return fn(info, code, stdin, aux, v, ctl, n || 1).catch(function (e) {
          if (e && e.name === 'AbortError') throw e;
          if (e && e.provider) {
            ctl.onLog && ctl.onLog('☁ ' + HRC.HOST[v[0]] + ' 不可用（' + cut(e.message, 120) + '）' + (i + 1 < list.length ? '，改用 ' + HRC.HOST[list[i + 1][0]] + '…' : ''));
            if (++i < list.length) return attempt(1);
          }
          throw e;
        });
      }
      return attempt(1).then(function (r) { return HRC.finish(info, r) });
    },
    /* ── Wandbox ── */
    wandbox: async function (info, code, stdin, aux, v, ctl, n) {
      var body = { code: code, compiler: v[1], stdin: stdin };
      if (aux.length) body.codes = aux.map(function (f) { return { file: f.name, code: info.kind === 'java' ? HRC.stripPackage(f.content) : f.content } });
      if (v[2]) body['compiler-option'] = v[2];
      var j;
      try { j = await HRC.fetchJson('https://wandbox.org/api/compile.json', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, ctl, 150000) }
      catch (e) {
        /* 云端偶发 502/503/504（它自己编译超时）：等几秒重试一次 */
        if (e && e.provider && /繁忙|不是 JSON/.test(e.message) && n === 1 && !ctl.hasNext && !ctl.stopped()) {
          ctl.onLog && ctl.onLog('☁ wandbox.org 服务繁忙，3 秒后重试一次…');
          await new Promise(function (res) { setTimeout(res, 3000) });
          if (ctl.stopped()) throw HRC.aborted();
          return HRC.wandbox(info, code, stdin, aux, v, ctl, 2);
        }
        throw e;
      }
      var ce = String(j.compiler_error || ''), co = String(j.compiler_output || ''), po = String(j.program_output || ''), pe = String(j.program_error || ''), cm = String(j.compiler_message || '');
      /* Zig 的运行期 panic 走的是 compiler_error：按程序错误处理 */
      if (/^thread \d+ panic: /m.test(ce)) { pe += (pe ? '\n' : '') + ce; ce = '' }
      var exit = parseInt(j.status, 10) || 0, sig = String(j.signal || '');
      /* 编译器镜像自己坏了（/opt/wandbox/… 找不到文件 / 没权限 / 被文件大小限制杀掉 153 / 容器起不来）：这家跑不了这个语言 */
      var realErr = /:\d+:\d+: (?:fatal )?error|:\d+: error|\(\d+,\d+\): error|^\s*error(\[|:)/m.test(ce);
      if (!realErr && ((exit === 126 || exit === 127 || exit === 153) || /catatonit|failed to exec|OCI runtime error|crun:/.test(ce + pe + cm) || /\/opt\/wandbox\/[^\n]*:( No such file| Permission denied| error while loading)/.test(ce + cm + pe))) {
        if (n < 3 && /catatonit|failed to exec|Resource temporarily|crun:|OCI runtime error/.test(ce + pe + cm) && !ctl.stopped()) {   /* 容器一时没起来（它家负载高时常有）：隔几秒再试，最多 3 次 */
          ctl.onLog && ctl.onLog('☁ wandbox.org 容器一时没起来（第 ' + n + ' 次），' + Math.round((3000 + n * 2000) / 1000) + ' 秒后重试…');
          await new Promise(function (res) { setTimeout(res, 3000 + n * 2000) });
          if (ctl.stopped()) throw HRC.aborted();
          return HRC.wandbox(info, code, stdin, aux, v, ctl, n + 1);
        }
        throw HRC.ProviderError('编译器 ' + v[1] + ' 在 wandbox.org 上不可用' + (cm || ce ? '（' + cut((cm || ce).split('\n').filter(function (x) { return /\S/.test(x) }).pop() || '', 100) + '）' : ''));
      }
      var shown = ce.split('\n').filter(function (l) { return !/^\s*(Hint:|CC:|\.{4,}|Note:|$)/.test(l) }).join('\n');   /* Nim 的 Hint/进度点不显示 */
      /* Free Pascal 这类把报错打到 compiler_output（而不是 compiler_error）的：其中带 error/fatal 的行也拿去解析、也显示 */
      var coErr = co.split('\n').filter(function (l) { return /\b(error|fatal)\b/i.test(l) && !/returned an error exitcode/.test(l) }).join('\n');
      var diags = HRC.parseTextDiags(shown + '\n' + coErr);
      var compileFailed = diags.some(function (d) { return d.severity === 'error' }) || (exit !== 0 && !po && !pe.trim() && /error|Error/.test(ce + co));
      /* PHP 的报错走程序输出（display_errors），位置有 "…prog.php on line 2" 和 "…prog.php:2" 两种写法，行首可能带 "PHP "：
         Parse / Fatal error 是错误（Fatal 也算运行失败），Warning / Notice / Deprecated 只是警告——不能让一条警告把后面真正的致命错误挡住 */
      if (info.kind === 'php' && exit !== 0) {
        var phpErr = [];
        po = po.split('\n').filter(function (l) {
          var m = l.match(/^(?:PHP\s+)?(Parse error|Fatal error|Warning|Notice|Deprecated|Error):\s*(.*?) in (\S+?)(?::(\d+)| on line (\d+))\s*$/);
          if (!m) return true;
          phpErr.push({ file: HRC.mapFile(m[3]), line: +(m[4] || m[5]), col: 0, severity: /error/i.test(m[1]) ? 'error' : 'warning', msg: cut(m[2], 400), stack: '' });
          return false;
        }).join('\n');
        phpErr = phpErr.filter(function (d) { return d.line > 0 });
        if (phpErr.length) {
          diags = diags.concat(phpErr);
          if (phpErr.some(function (d) { return d.severity === 'error' })) compileFailed = true;
          shown += (shown.trim() ? '\n' : '') + 'PHP: ' + phpErr.map(function (d) { return d.msg + '（第 ' + d.line + ' 行）' }).join('；')
        }
      }
      return { provider: 'w', exit: exit, signal: sig, timedOut: false, out: po, err: pe, buildOut: /error|Error/.test(co) ? '' : HRC.cleanBuild(co),
        buildErr: [shown, coErr].filter(function (s) { return s.trim() }).join('\n'), diags: diags, compileFailed: compileFailed, raw: j };
    },
    /* ── Compiler Explorer（godbolt.org）── */
    godbolt: async function (info, code, stdin, aux, v, ctl, n) {
      var url = 'https://godbolt.org/api/compiler/' + encodeURIComponent(v[1]) + '/compile';
      var body = { source: code, options: { userArguments: v[2] || '', filters: { execute: !info.checkOnly }, executeParameters: { args: [], stdin: stdin || '' } } };
      if (aux.length) body.files = aux.map(function (f) { return { filename: f.name, contents: info.kind === 'java' ? HRC.stripPackage(f.content) : f.content } });
      var j;
      try { j = await HRC.fetchJson(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body) }, ctl, 100000) }
      catch (e) {
        if (e && e.provider && /太频繁/.test(e.message) && n === 1 && !ctl.hasNext && !ctl.stopped()) {     /* 它家的限流：后面没有别的后端时等 15 秒再试一次 */
          ctl.onLog && ctl.onLog('☁ godbolt.org 限流，15 秒后重试一次…');
          await new Promise(function (res) { setTimeout(res, 15000) });
          if (ctl.stopped()) throw HRC.aborted();
          return HRC.godbolt(info, code, stdin, aux, v, ctl, 2);
        }
        throw e;
      }
      var apiMsg = HRC.txt(j.stderr || []) + ' ' + HRC.txt(j.stdout || []);
      if (j.code === -1 || (/do not have a filename|has no content or file is missing|Compiler with ID .* not found|Internal server error/.test(apiMsg) && !/error/.test(apiMsg.replace(/<[^>]*>/g, ''))))
        throw HRC.ProviderError('编译器 ' + v[1] + ' 在 godbolt.org 上不可用（' + cut(apiMsg.trim().split('\n')[0], 120) + '）');
      var ex = j.execResult || null;
      var useExec = !info.checkOnly && info.outFrom !== 'build' && !!(ex && ex.didExecute);
      var sp = HRC.splitTagged(j.stdout), spErr = HRC.splitTagged(j.stderr);   /* 拆成"普通输出行"和"带定位的诊断" */
      var outTxt, errTxt, exit, sig, timedOut;
      if (useExec) { outTxt = HRC.txt(ex.stdout); errTxt = HRC.txt(ex.stderr); exit = ex.code || 0; sig = String(ex.signal || ''); timedOut = !!ex.timedOut; }
      else if (info.outFrom === 'build' || info.checkOnly) { outTxt = sp.plain.join('\n'); errTxt = ''; exit = j.code || 0; sig = ''; timedOut = false; }   /* 只编译检查：警告留在"编译器"一栏 */
      else { outTxt = sp.plain.join('\n'); errTxt = spErr.plain.join('\n'); exit = j.code || 0; sig = ''; timedOut = false; }
      var rawDiags = sp.diags.concat(spErr.diags), k;
      /* "note" 不进错误列表；还有几条是云端环境自己造成的噪音（入口文件被改名、rustc 按库方式分析、文件末尾没换行），不算用户的错 */
      var clean = function (d) { return d.severity !== 'note' && !HRC.noiseDiag(info, d) };
      var diags = rawDiags.filter(clean);
      var bStderr = ex && ex.buildResult ? HRC.txt(ex.buildResult.stderr) : '', bStdout = ex && ex.buildResult ? HRC.txt(ex.buildResult.stdout) : '';
      var spBs = HRC.splitTagged(ex && ex.buildResult ? ex.buildResult.stderr : []), spBo = HRC.splitTagged(ex && ex.buildResult ? ex.buildResult.stdout : []);
      if (!rawDiags.length) {
        /* 顶层输出里没有带标签的诊断：再看编译阶段的输出（命中缓存时汇编器的报错只出现在这里），最后才按纯文本格式解析（Go / OCaml / Fortran / Crystal / Perl…） */
        spErr.tagged = spErr.tagged.concat(spBs.tagged, spBo.tagged);
        diags = (spBs.diags.concat(spBo.diags).filter(clean).length) ? spBs.diags.concat(spBo.diags).filter(clean)
          : HRC.parseTextDiags([buildErrText(spErr), bStderr, bStdout].join('\n')).filter(clean);
      } else if (ex && ex.buildResult && ex.buildResult.code) {       /* 编译失败时执行阶段里还有一份编译器输出 */
        var extra = HRC.parseTextDiags(bStderr).filter(clean);
        for (k = 0; k < extra.length; k++) if (!diags.some(function (d) { return d.line === extra[k].line && d.msg === extra[k].msg })) diags.push(extra[k]);
        for (k = 0; k < spBs.diags.length; k++) if (clean(spBs.diags[k]) && !diags.some(function (d) { return d.line === spBs.diags[k].line && d.msg === spBs.diags[k].msg })) diags.push(spBs.diags[k]);
        spErr.tagged = spErr.tagged.concat(spBs.tagged);
      }
      var buildFailed = diags.some(function (d) { return d.severity === 'error' })
        || (ex && ex.buildResult && ex.buildResult.code ? ex.buildResult.code !== 0 : (!useExec && info.outFrom !== 'build' && !info.checkOnly && (j.code !== 0) && !!buildErrText(spErr)));
      var noise = function (l) { return !/^(Free Pascal|Copyright|Note:|Target OS|Compiling|Linking|\d+ lines compiled)/.test(l) };
      var buildOut = info.outFrom === 'build' || info.checkOnly ? '' : HRC.cleanBuild(sp.plain.join('\n'));
      /* Julia 这类"编译 = 先跑一遍"的语言：顶层 stdout 和执行阶段的 stdout 是同一份程序输出，只显示一次 */
      if (useExec && buildOut.trim() && outTxt.trim() && (outTxt === buildOut || outTxt.indexOf(buildOut) >= 0)) buildOut = '';
      /* "编译器"一栏：带定位的诊断行（.NET 的报错在 stdout 里，Lean 的在顶层输出里，所以两边的 tagged 都算），外加 stderr 里的说明行 */
      var buildErr = (buildFailed || diags.length)
        ? sp.tagged.concat(spErr.tagged).concat(spErr.plain.filter(noise)).join('\n') : '';
      /* 一条诊断都没有、编译进程又被杀（云端的 Crystal / Julia 偶发 SIGKILL）：把编译阶段那句"被信号终止"带上，否则只剩一句"编译失败" */
      var killed = spBs.plain.concat(spBo.plain).filter(function (l) { return /signal|Killed|Killed|timed out|out of memory|rror:/i.test(l) });
      if (buildFailed && !diags.length && killed.length && !buildErr) buildErr = killed.join('\n');
      if (timedOut && exit === 0) exit = 124;
      return { provider: 'g', exit: buildFailed ? (exit || 1) : exit, signal: sig, timedOut: timedOut, out: outTxt, err: errTxt, topErr: spErr.plain.join('\n'),
        buildOut: buildOut, buildErr: buildErr, diags: diags, compileFailed: buildFailed, raw: j };
    },
    /* 云端环境自己造成的"警告"，不算用户的错：入口文件被改名（Ada 的 unit 名、Java 的 -noverify）、rustc 按库方式分析多报的 main 未使用、文件末尾没换行 */
    noiseDiag: function (info, d) {
      if (info.kind === 'rust' && HRC.projNames && Object.keys(HRC.projNames).length > 1 && /function `[^`]+` is never used$/.test(d.msg || '')) return true;   /* 多文件时 Godbolt 按库方式编译，别的模块里的 pub 函数会被说成"没用到" */
      return /function `?main`? is never used|never constructed|never read|never used: `main`|file name does not match unit name|-noverify|line not terminated by a newline|Options -Xverify:none|parameter 'args' is never used/.test(d.msg || '');
    },
    /* 把 Compiler Explorer 的一行项拆开：带 tag（文件/行/列）的是诊断，其余是普通输出 */
    splitTagged: function (arr) {
      var plain = [], tagged = [], diags = [], seen = {};
      (arr || []).forEach(function (x) {
        var t = String(x == null ? '' : (typeof x === 'string' ? x : (x.text || ''))).replace(HRC.ANSI, '');
        var tag = typeof x === 'object' && x.tag;
        if (tag && tag.text && /\S/.test(tag.text) && !/^\s*:?\s*$/.test(tag.text) && tag.line) {
          var msg = tag.text.replace(/^\s*(error|warning|note):?\s*/i, ''), key = (tag.file || '') + ':' + tag.line + ':' + tag.column + ':' + msg;
          if (!seen[key]) { seen[key] = 1; diags.push({ file: HRC.mapFile(tag.file), line: +tag.line || 0, col: +tag.column || 0, severity: tag.severity === 3 ? 'error' : tag.severity === 2 ? 'warning' : 'note', msg: cut(tag.text, 400) }) }
          tagged.push(t);
        } else plain.push(t);
      });
      return { plain: plain.filter(function (l) { return /\S/.test(l) }), tagged: tagged, diags: diags };
    },
    /* 编译阶段自己打印的杂音：Free Pascal 的版本横幅、Perl 的 "<source> syntax OK"、JVM 的 -noverify 提示、Dart 的 Generated: …、
       以及云端回显的编译 / 链接命令行（gcc -c …、gnatbind …）和 "[1 of 2] Compiling …" 这类进度行——它们不是程序的输出 */
    cleanBuild: function (t) {
      return String(t || '').split('\n').filter(function (l) {
        return !/^\s*(Free Pascal Compiler version|Copyright \(c\) 1993|Note: |Target OS|Compiling |Linking |\d+ lines compiled|.*syntax OK$|\[0\.\d+s\]\[warning\]|# command-line-arguments$|Generated: |Info: Compiling|Building builtin|Compiling example|Asm files written|Object files written)/.test(l)
          && !/^(?:\$ )?(?:gcc|g\+\+|cc|c\+\+|clang(?:-[0-9.]+)?|tcc|gnat(?:bind|link|make|prep)?|gprbuild|gprclean|rustc|cargo|rustup|javac|java|kotlinc|kotlin|dotnet|csc|mcs|vbc|swiftc?|fpc|ppcx?64|gfortran|cobc|zig|nim|nimcache|dmd|gdc|ldc2?|crystal|valac?|gm2|as|nasm|yasm|ld(?:\.gold|\.bfd|\.lld|\.musl)?|mcjs|mongo|mojo|solc|lean|lake|ghc|runghc|ocaml(?:find|c|opt|mktop)?|dune|scalac?|groovy[cs]?|perl6?|rakudo|p6|julia|ruby|erb|php|node|deno|bun|python[0-9.]*|pypy[0-9.]*|lua[0-9.]*|luajit|tclsh|wish|wish8[0-9.]*|Rscript|R|octave|matlab|nbfc|iverilog|vvp|ghdl|verilator)\s/.test(l)
          && !/^\s*\[\d+ of \d+\]\s/.test(l);
      }).join('\n');
    },
    /* ── JetBrains Kotlin Playground ── */
    kotlin: async function (info, code, stdin, aux, v, ctl) {
      var fl = [{ name: info.file, text: code, publicId: '' }], i;
      for (i = 0; i < aux.length; i++) fl.push({ name: aux[i].name, text: aux[i].content, publicId: '' });
      /* 它不支持 stdin：塞一个同包的 readLine() 把标准库的遮蔽掉（Kotlin 里同包声明优先于默认导入），从预置的 stdin 逐行取 */
      if (stdin) {
        var ls = stdin.replace(/\r/g, '').replace(/\n$/, '').split('\n').map(function (l) { return JSON.stringify(l) }).join(', ');
        fl.push({ name: '_hr_stdin.kt', text: 'private val __hrStdinLines: Array<String?> = arrayOf(' + ls + ', null)\nprivate var __hrStdinPos = 0\nfun readLine(): String? = if (__hrStdinPos < __hrStdinLines.size) __hrStdinLines[__hrStdinPos++] else null\nfun readln(): String = readLine() ?: throw java.util.NoSuchElementException("No line found in stdin（程序输入已读完）")\nfun readlnOrNull(): String? = readLine()\n', publicId: '' });
      }
      var j = await HRC.fetchJson('https://api.kotlinlang.org/api/' + HRC.KVER + '/compiler/run', { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ args: '', files: fl, confType: 'java' }) }, ctl, 60000);
      if (!j || typeof j !== 'object' || j.error) throw HRC.ProviderError('接口返回异常' + (j && j.error ? '：' + cut(String(j.error), 120) : ''));
      var diags = [], name, arr, k, e;
      for (name in (j.errors || {})) {
        if (name === '_hr_stdin.kt') continue;
        arr = j.errors[name] || [];
        for (k = 0; k < arr.length; k++) { e = arr[k]; diags.push({ file: name, line: e.interval && e.interval.start ? e.interval.start.line + 1 : 0, col: e.interval && e.interval.start ? e.interval.start.ch + 1 : 0, severity: e.severity === 'ERROR' ? 'error' : 'warning', msg: cut(e.message, 400), stack: '' }) }
      }
      var text = String(j.text || ''), m = text.match(/<outStream>([\s\S]*?)<\/outStream>/), me = text.match(/<errStream>([\s\S]*?)<\/errStream>/);
      var outTxt = m ? m[1] : '', errTxt = me ? me[1] : '';
      var compileFailed = diags.some(function (d) { return d.severity === 'error' }), timedOut = /taking too long|OutOfTime/i.test(errTxt + String(j.exception || ''));
      /* 运行期异常是结构化的：{fullName, message, stackTrace:[{fileName,lineNumber}]}（以前按字符串找 Exception 字样，漏掉了它） */
      var exc = j.exception, rt = null, st = exc && typeof exc === 'object' ? (exc.stackTrace || []) : [], fr = null, si;
      for (si = 0; si < st.length; si++) if (st[si] && st[si].fileName && st[si].lineNumber > 0 && st[si].fileName !== '_hr_stdin.kt') { fr = st[si]; break }
      if (exc && typeof exc === 'object') rt = { file: fr ? fr.fileName : info.file, line: fr ? fr.lineNumber : 0, msg: (exc.fullName ? String(exc.fullName).replace(/^java\.lang\./, '') + ': ' : '') + (exc.message || '运行时异常') };
      else if (typeof exc === 'string' && exc.trim() && !/taking too long|OutOfTime/.test(exc)) rt = { file: info.file, line: 0, msg: exc.trim() };
      if (rt && !compileFailed && !timedOut) {
        errTxt = (errTxt ? errTxt.replace(/\n$/, '') + '\n' : '') + rt.msg + (rt.line ? '（' + rt.file + ':' + rt.line + '）' : '') + '\n';
        diags.push({ file: HRC.mapFile(rt.file), line: rt.line, col: 0, severity: 'error', msg: cut(rt.msg, 400), stack: cut(st.map(function (f) { return (f && f.className ? 'at ' + f.className + '.' + f.methodName : '') + '(' + (f && f.fileName) + ':' + (f && f.lineNumber) + ')' }).join('\n'), 600), runtime: true });
      }
      var exit = compileFailed || timedOut || rt ? 1 : (/Exception|Error/.test(errTxt) ? 1 : 0);
      return { provider: 'k', exit: timedOut ? 124 : exit, signal: timedOut ? 'Killed' : '', timedOut: timedOut, out: outTxt, err: errTxt, buildOut: '', buildErr: '',
        diags: diags, compileFailed: compileFailed, raw: j };
    },
    /* ── 诊断解析 ──
       纯文本格式的诊断：file:行:列: error: …（gcc/clang/tcc）、file:行:列: 信息（Go）、file:行: error: …（javac/rustc）、
       file(行,列): error …（mcs/fpc/Nim，前面可带 /home/wandbox/ 之类的目录）、<source>(行,列): error CSxxxx（.NET）、rustc 的 --> file:行:列、
       Fortran 的 "file:行:列:" 独占一行 + 后面的 Error:、OCaml 的 File "x", line N, characters a-b: + Error:、Crystal 的 In file:行:列、
       Perl 的 "… at file line N" */
    parseTextDiags: function (text) {
      var res = [], seen = {}, lines = String(text || '').replace(HRC.ANSI, '').split('\n'), m, me, i, j, l, k, msg, sev;
      function push(file, line, col, kind, msg, isErr) {
        var f = HRC.mapFile(file), key = f + ':' + line + ':' + msg;
        if (seen[key]) return; seen[key] = 1;
        res.push({ file: f, line: line || 0, col: col || 0, severity: isErr ? 'error' : 'warning', msg: cut(msg, 400), stack: '' });
      }
      /* 位置行的后面几行里找说明（Error: xxx / SyntaxError: xxx） */
      function lookAhead(from, re) {
        for (var j = from + 1; j < lines.length && j <= from + 8; j++) {
          if ((me = lines[j].match(re))) return me;
          if (/^(?:File "|In |\/[\w./]+:\d+)/.test(lines[j])) return null;      /* 已经是下一条诊断的位置行 */
        }
        return null;
      }
      for (i = 0; i < lines.length; i++) {
        l = lines[i];
        if ((m = l.match(/^(?:\.{1,2}\/)?([\w.+#\-]+):(\d+):(\d+):\s*(fatal error|error|warning|note):\s*(.*)$/))) { if (!/note/.test(m[4])) push(m[1], +m[2], +m[3], m[4], m[5], /error/.test(m[4])) }
        else if ((m = l.match(/^(?:\.{1,2}\/)?([\w.+#\-]+):(\d+):\s*(fatal error|error(?:\[[^\]]+\])?|warning(?:\[[^\]]+\])?):\s*(.*)$/))) push(m[1], +m[2], 0, m[3], m[4], /^fatal|^error/.test(m[3]))
        else if ((m = l.match(/^\/?(?:[\w.\-]+\/)*([\w.+#\-]+\.[A-Za-z0-9]{1,6}):(\d+):(\d+):\s*(.*)$/))) {
          /* Go：file:行:列: 信息（没有 error: 字样）；gfortran：file:行:列: 单独一行，说明在后面的 Error: 行 */
          msg = m[4]; j = i;
          if (!msg.trim()) { me = lookAhead(i, /^\s*Error:\s*(.*)$/); if (me) { msg = me[1]; j = lines.indexOf(me.input, i) } }
          if (msg.trim()) { push(m[1], +m[2], +m[3], 'error', msg, true); i = j }
        }
        else if ((m = l.match(/^\/?(?:[\w.\-]+\/)*([\w.+#\-]+)\((\d+),\s*(\d+)\)\s*:?\s*(?:fatal\s+)?(error|warning)\b\s*[A-Za-z]*\d*:?\s*(.*)$/i))) push(m[1], +m[2], +m[3], m[4], m[5], /error/i.test(m[4]))
        else if ((m = l.match(/^\/?(?:[\w.\-]+\/)*([\w.+#\-]+)\((\d+)\)\s+(?:Fatal|Error|Warning):\s*(.*)$/i))) push(m[1], +m[2], 0, m[3], m[4], !/warning/i.test(m[3]))     /* Free Pascal 只给行号 */
        else if ((m = l.match(/^<source>\((\d+),\s*(\d+)\):\s*(error|warning)\s*([A-Za-z]+\d*):\s*(.*)$/))) push('<source>', +m[1], +m[2], m[3], m[4] + ': ' + m[5], /error/.test(m[3]))
        else if ((m = l.match(/^\s*-->\s*(?:\.{1,2}\/)?([\w.+#\-]+):(\d+):(\d+)/))) {                 /* rustc：位置行，信息在上面最近的 error 行 */
          msg = '编译错误'; for (k = i - 1; k >= 0 && k >= i - 6; k--) if (/^error(\[[^\]]+\])?:/.test(lines[k])) { msg = lines[k].replace(/^error(\[[^\]]+\])?:\s*/, ''); break }
          push(m[1], +m[2], +m[3], 'error', msg, true);
        }
        else if ((m = l.match(/^File "([^"]+)", line (\d+)(?:, characters (\d+)-\d+)?:/))) {            /* OCaml */
          me = lookAhead(i, /^\s*(Error|Warning[\s\d]*):\s*(.*)$/); j = i;
          if (me) { j = lines.indexOf(me.input, i) }
          push(m[1], +m[2], +(m[3] || 0), me ? me[1] : 'error', me ? me[2] : '编译错误', !me || /^error/i.test(me[1])); i = j;
        }
        else if ((m = l.match(/^In ([\w.+#\-]+):(\d+):(\d+)\s*$/))) {                                  /* Crystal */
          me = lookAhead(i, /^\s*Error:\s*(.*)$/); j = i;
          if (me) { j = lines.indexOf(me.input, i) }
          push(m[1], +m[2], +m[3], 'error', me ? me[1] : '编译错误', true); i = j;
        }
        else if ((m = l.match(/^(.+?) at (?:[\w.\-]+\/)?(<source>|[\w.<>+#\-]+) line (\d+)(?:,\s*(.*))?/))) {   /* Perl */
          if (!/^(?:Useless|Unquoted|Scalar value|Subroutine|Name ".*" used only once)/.test(m[1])) push(m[2], +m[3], 0, 'error', m[1] + (m[4] ? ', ' + m[4] : ''), true);
        }
      }
      return res;
    },
    /* 云端把入口文件改名了（prog.java / example.java / <source> / output.s）：报错里的文件名换回用户的 */
    mapFile: function (f) { f = String(f || '').replace(/\\/g, '/').split('/').pop(); return /^(example|prog|main|output)\.\w+$|^<source>$|^output$/.test(f) ? (HRC.curFile || f) : f },
    /* 运行期异常里能对上源码行的。一行一行认位置，一行里只认一种：
       Python 的 File "x.py", line N；rustc 的 --> x:行:列；Java/Groovy/Kotlin 的 at X.main(File.java:5)；Rust panic 的 x.rs:行:列: / Ruby 的 x.rb:行:in；
       C# 的 in /app/x.cs:line 4；PHP 的 in /…/x.php on line 2；Perl/Raku 的 at x line N；Julia 的 # Error @ x:行:列；Nim/Pascal 的 x(行)
       多个帧时：Python / Julia 的栈是"最外层在前"，取最靠后的用户帧（出错的地方）；其它语言栈是"出错的地方在前"，取第一个用户帧
       （多文件合并后各帧的文件名是一样的，取错帧就会指到别的文件）。库文件里的帧只在没有用户帧时才用。
       信息取第一行有内容的报错行（Traceback / at … / ^ 这类跳过） */
    runtimeError: function (text) {
      var lines = String(text || '').replace(HRC.ANSI, '').split('\n'), msg = '', line = 0, src = '', altLine = 0, altSrc = '', l, m, fm, jm, i, j, skip = 0, ctxLines;
      var isUser = function (f) { f = HRC.mapFile(f); return f === (HRC.curFile || '') || !!(HRC.projNames && HRC.projNames[f]) };
      /* 第一条有内容的报错行是信息；它只是个开头（"ERROR: LoadError:"、"Unhandled exception:"）时，下一条有内容的行补上来 */
      var setMsg = function (s) { s = String(s == null ? '' : s).trim(); if (s && (!msg || /^(?:ERROR:\s*)?(?:[\w.]*Error|Exception|ParseError|LoadError)(?::\s*(?:[\w.]*Error|LoadError))?[:：]\s*$/.test(msg))) msg = s };
      /* topDown = 这种栈最外层在前（后面的帧更深）；否则第一个用户帧就是出错处，后面的不再覆盖 */
      var note = function (s, n, topDown) {
        if (isUser(s)) { if (topDown || !line) { src = s; line = n } } else if (topDown || !altLine) { altSrc = s; altLine = n }
      };
      for (i = 0; i < lines.length; i++) {
        l = lines[i];
        if ((m = l.match(/File "(?:[^"\/]*\/)?([^"\/]+)", line (\d+)/))) { note(m[1], +m[2], 1); skip = 1; continue }   /* Python：下一行是回显的源码 */
        if ((m = l.match(/# Error @ (<source>|(?:~\/|\.\/|\/app\/)?[\w.\-]+\.\w+):(\d+):(\d+)/))) {   /* Julia 语法错误：位置行 → 回显卡码（出错行之前可能还带一行上下文）→ "# ╙ ── 说明" */
          note(m[1], +m[2]);
          ctxLines = [];
          for (j = i + 1; j < lines.length && !/^\s*#\s*[╙└]?\s*─+/.test(lines[j]); j++) ctxLines.push(lines[j]);
          jm = j < lines.length ? ((lines[j].match(/^\s*#\s*[╙└]?\s*─+\s*(.*)$/) || [])[1] || '') : '';
          setMsg('语法错误' + (ctxLines.length ? '（' + cut(ctxLines[ctxLines.length - 1].trim(), 80) + '）' : '') + (jm ? '：' + cut(jm.trim(), 200) : ''));
          i = j; continue;
        }
        if ((m = l.match(/starting at (?:~\/|\.\/|\/app\/)?([\w.\-]+\.\w+):(\d+)/))) { note(m[1], +m[2]); continue }   /* Julia："in expression starting at" 指最外层表达式，只在前面没找到帧时才用 */
        if ((m = l.match(/(?:^|\s)at [\w.$/<>\-]+\(([\w.\-]+\.\w+):(\d+)\)/))) { note(m[1], +m[2]); continue }
        if ((m = l.match(/^\/?(?:[\w.\-]+\/)*([\w.\-]+\.\w+):(\d+):in\b\s*(.*)$/))) {                 /* Ruby：file:行:in '…': 信息 (类名) */
          note(m[1], +m[2]); m[3] = m[3].replace(/^'[^']*':\s*/, '').trim(); if (m[3]) setMsg(m[3]); continue }
        if ((m = l.match(/^(?:thread '[^']*' panicked at )?\/?(?:[\w.\-]+\/)*([\w.\-]+\.\w+):(\d+):\d+\s*[:,]?/))) { note(m[1], +m[2]); continue }   /* Rust panic */
        if ((m = l.match(/\bin (?:\/[\w./]*\/)?([\w.\-]+\.\w+):(?:line )?(\d+)/)) || (m = l.match(/\bin (?:\/[\w./]*\/)?([\w.\-]+\.\w+) on line (\d+)/))) {   /* C# / PHP */
          note(m[1], +m[2]);
          fm = l.match(/^\s*(?:PHP\s+)?(?:Fatal error|Parse error|Warning|Notice|Deprecated|Error):\s*(.*?)\s+in\s+[\w./\-]+\.\w+(?::\d+| on line \d+)\s*$/);   /* PHP 致命错误那一行自带信息 */
          if (fm) setMsg(fm[1]);
          continue;
        }
        if ((m = l.match(/\bat (?:\/[\w./]*\/)?([\w.\-]+\.\w+) line (\d+)/))) { note(m[1], +m[2]); continue }   /* Perl / Raku */
        if ((m = l.match(/^\s*(?:[\w.\-]+\/)*([\w.\-]+\.\w+):(\d+)\s+\+0x/))) { note(m[1], +m[2]); continue }    /* Go panic 的栈帧 */
        if ((m = l.match(/^\s*@\s+(?:[\w.]+\s+)?(?:~\/|\.\/|\/app\/)?([\w.\-]+\.\w+):(\d+)\s*$/))) { note(m[1], +m[2]); continue }    /* Julia 栈帧（@ ~/x.jl:4，可带模块名 @ Main.Godbolt ~/x.jl:4；它的栈也是出错处在前） */
        if ((m = l.match(/^\s*#\d+\s+[\w.<>$]+\s+\((?:file:\/\/)?\/?(?:[\w.\-]+\/)*([\w.\-]+\.\w+):(\d+)(?::\d+)?\)/))) { note(m[1], +m[2]); continue }    /* Dart 栈帧：#0 add (file:///app/example.dart:3:5)，列号可省 */
        if ((m = l.match(/^(?:[\w.\-]+\/)*([\w.\-]+\.\w+):(\d+):\s*Fatal error:\s*(.*)$/)) || (m = l.match(/\bat (?:\/[\w./]*\/)?([\w.\-]+\.\w+):(\d+):\d+\s*$/))) { note(m[1], +m[2]); if (m[3]) setMsg(m[3]); continue }    /* Swift：example.swift:3: Fatal error: … / 栈帧 … at /app/example.swift:3:5 */
        if ((m = l.match(/^\s*\/?(?:[\w.\-]+\/)*([\w.\-]+\.\w+):(\d+)\s*$/))) { note(m[1], +m[2]); skip = 1; continue }    /* Node：file:行 独占一行，后面回显卡源 */
        if ((m = l.match(/^([\w.\-]+(?:Error|Exception|Defect))@\/?(?:[\w.\-]+\/)*([\w.\-]+\.\w+)\((\d+)\)/))) { note(m[2], +m[3]); setMsg(m[1]); continue }    /* D */
        if ((m = l.match(/^In (?:[\w.\-]+\/)*([\w.\-]+\.\w+):(\d+):(\d+)/))) { note(m[1], +m[2]); continue }    /* Crystal 编译错误的位置 */
        if ((m = l.match(/^\s*from (?:\/[\w./]*\/)?(?:[\w.\-]+\/)*([\w.\-]+\.\w+)[(:](\d+)(?:[,:]\s*\d+)?\)?\s+in\s+'/))) { note(m[1], +m[2]); continue }    /* Crystal 运行期栈帧：from /app/example.cr:3:3 in 'add' */
        if ((m = l.match(/^\s*\/?(?:[\w.\-]+\/)*([\w.\-]+\.\w+)\((\d+)(?:,\s*\d+)?\)\s*\S/))) { note(m[1], +m[2], /\.nim$/i.test(m[1])); continue }    /* Nim / Pascal 运行期；Nim 的栈是最外层在前（main 在最上面） */
        if (skip > 0 && /\S/.test(l) && !/\w*(Error|Exception)\b/.test(l)) { skip--; continue }
        skip = 0;
        l = l.replace(/^Unhandled exception[.:]?\s*/, '');                                     /* .NET："Unhandled exception. System.Exception: …"；Dart / Crystal：信息在下一行 */
        if (!l.trim()) continue;
        if (/\S/.test(l) && !/^\s*(at |File |\.\.\.|in |traceback|stack traceback|Stacktrace|in <|--|\^|goroutine \d+|thread |\*\*\*|Platform:|Registers:|#{1,3} |Program terminated|\tat |Caused by|killed|Killed|Execution halted|Full report|\[|Warning|Note:|Hint:|Showing last frame)/i.test(l) && !/syntax OK\s*$/.test(l)) setMsg(l);
      }
      if (!line && altLine) { src = altSrc; line = altLine }
      /* CLISP 的括号不配对：报错文本里只说"左括号大概在第 N 行"（多文件合并后 N 是合并结果里的行号，要换算回原文件） */
      if (!line && (fm = String(text || '').match(/Last opening parenthesis probably in line (\d+)/))) {
        line = +fm[1]; src = HRC.curFile || '';
        jm = HRC.lineToFile(line);
        msg = '括号不配对（READ 错误）：' + (jm ? jm.file + ' 第 ' + jm.line + ' 行' : '第 ' + fm[1] + ' 行') + '的左括号没有闭合';
      }
      return { msg: msg || '运行时错误', line: line, file: HRC.mapFile(src) };
    },
    /* ── 多文件合并 ──
       有的云端编译器一次只收一个源文件（.NET 的 C# / VB.NET、Go、PHP、多数脚本语言）。把这些文件按语言规则拼成一个再发送，
       并记下每个文件在合并结果里占的行区间（HRC.mergeMap），云端报回来的行号再映射回"原文件 + 文件内行号"。
       返回 null = 合不了（比如 Go 的包名不一致、PHP 文件用了命名空间），调用方退回"只发入口文件" */
    merge: {
      /* 通用做法：把各文件开头的 using / Imports 指令（前面只允许空行、注释、程序集特性）提到最前面并去重，其余内容原样按"入口在前"拼接 */
      csharp: function (info, code, aux) { return HRC.mergeHoist(info, code, aux, '\\.cs$', /^using\s[^;]*;$/, '//') },
      vb_cloud: function (info, code, aux) { return HRC.mergeHoist(info, code, aux, '\\.vb$', /^Imports\s+[\w.]+$/, "'") },
      /* C / C++：云端只编译入口这一个源文件（其它文件只当头文件提供）。别的 .c/.cpp/.cc 文件并进入口（入口在前），.h / .hpp 仍作为附件上传 */
      cpp: function (info, code, aux) { return HRC.mergeUnits(info, code, aux) },
      c_gcc: function (info, code, aux) { return HRC.mergeUnits(info, code, aux) },
      /* PHP：去掉各文件的 <?php 开头（declare(strict_types) 只留第一处）；其它文件在前、入口在最后（入口里的顶层代码要用到前面定义的类）；
         引入本项目里另一个 .php 文件的那一行去掉（内容已经在同一个文件里了，云端上那个路径不存在） */
      php: function (info, code, aux) {
        var order = aux.filter(function (f) { return /\.php$/i.test(f.name) }).concat([{ name: info.file, content: code }]);
        var names = {}; order.forEach(function (f) { names[f.name] = 1 });
        var stmtRe = /^\s*(?:require|require_once|include|include_once)\b/;                   /* PHP 的四种引入语句 */
        var pathRe = /(['"])([^'"]+\.php)\1/;                                                 /* 引入语句里写的路径 */
        var bodies = [], map = [], ln = 2, i, k, lines, body, orig, t, pm;
        for (i = 0; i < order.length; i++) {
          lines = String(order[i].content || '').replace(/\r\n?/g, '\n').split('\n'); body = []; orig = [];
          for (k = 0; k < lines.length; k++) {
            t = lines[k];
            if (k === 0) t = t.replace(/^\s*<\?php\s*/, '');                                  /* 开标签只认第一行开头 */
            if (k === lines.length - 1) t = t.replace(/\?>\s*$/, '');
            if (k === 0 && t.trim() === '' && lines.length > 1) continue;                      /* 这一行只有 <?php：去掉后不留空行 */
            if (i > 0 && /^\s*declare\s*\(\s*strict_types\s*=\s*1\s*\)\s*;?\s*$/.test(t)) continue;
            if (stmtRe.test(t)) {                                                             /* 引入的是项目里的文件 → 这一行不要了 */
              pm = t.match(pathRe);
              if (pm && names[pm[2].split('/').pop()]) continue;
            }
            if (/^\s*namespace\b/.test(t)) return null;                                       /* 有命名空间的文件并进全局脚本会直接语法错误 */
            body.push(t); orig.push(k + 1);
          }
          /* "第一个语句就是 return"的文件是被 $x = require 'config.php' 这样当配置用的：合并后 return 会把后面的入口代码全截掉，不合并 */
          if (/^\s*(?:\$[\w\[\]'"]+\s*=\s*)?return\b/.test(body.join('\n').replace(/^(?:\s*\/\/[^\n]*|\/\*[\s\S]*?\*\/)\s*/, '').trim())) return null;
          bodies.push('// ===== ' + order[i].name + ' =====\n' + body.join('\n')); ln++;
          map.push({ file: order[i].name, start: ln, end: ln + body.length - 1, orig: orig }); ln += body.length;
        }
        return { code: '<?php\n' + bodies.join('\n'), map: map, names: order.map(function (f) { return f.name }).join('、') };
      },
      /* Go：所有文件必须是同一个包；import（单行或括号块）全部收拢成一个块放在最前，其余声明原样拼接 */
      go: function (info, code, aux) {
        var order = [{ name: info.file, content: code }].concat(aux.filter(function (f) { return /\.go$/i.test(f.name) }));
        var bodies = [], map = [], imps = [], pkg = '', ln = 1, i, k, lines, body, orig, head, t, p, inImp, blk, inCm, uniq, head2;
        var collect = function (x) { x = x.trim().replace(/\s*\/\/.*$/, ''); if (/^(?:[\w.]+\s+)?"[^"]+"\s*,?$/.test(x)) imps.push(x.replace(/,$/, '')) };
        for (i = 0; i < order.length; i++) {
          lines = String(order[i].content || '').replace(/\r\n?/g, '\n').split('\n'); body = []; orig = []; head = true; inImp = false; inCm = false; blk = [];
          for (k = 0; k < lines.length; k++) {
            t = lines[k].trim();
            if (inImp) { if (/^\)/.test(t)) { inImp = false; blk.forEach(collect) } else blk.push(t); continue }
            if (inCm) { body.push(lines[k]); orig.push(k + 1); if (/\*\//.test(t)) inCm = false; continue }
            if (head && /^package\s+\w+\s*$/.test(t)) { p = t.replace(/^package\s+/, ''); if (pkg && pkg !== p) return null; pkg = p; continue }
            if (head && /^import\s*\($/.test(t)) { inImp = true; blk = []; continue }
            if (head && /^import\s+[\w.]*\s*"[^"]+"\s*$/.test(t)) { collect(t.replace(/^import\s+/, '')); continue }
            if (head && (t === '' || /^\/\//.test(t))) { body.push(lines[k]); orig.push(k + 1); continue }
            if (head && /^\/\*/.test(t) && !/\*\//.test(t)) { inCm = true; body.push(lines[k]); orig.push(k + 1); continue }
            head = false; body.push(lines[k]); orig.push(k + 1);
          }
          bodies.push('// ===== ' + order[i].name + ' =====\n' + body.join('\n')); ln++;
          map.push({ file: order[i].name, start: ln, end: ln + body.length - 1, orig: orig }); ln += body.length;
        }
        uniq = []; imps.forEach(function (x) { if (uniq.indexOf(x) < 0) uniq.push(x) });
        head2 = 'package ' + (pkg || 'main') + '\n' + (uniq.length ? '\nimport (\n' + uniq.map(function (x) { return '\t' + x }).join('\n') + '\n)\n' : '');
        ln = head2.split('\n').length - 1;                   /* head2 以换行结尾：map 里记的是相对拼接正文的行号，整体后移这么多行 */
        map.forEach(function (e) { e.start += ln; e.end += ln });
        return { code: head2 + bodies.join('\n'), map: map, names: order.map(function (f) { return f.name }).join('、') };
      },
      /* 脚本类语言：其它文件在前、入口在最后（入口里的顶层代码要用到前面定义的函数 / 类 / 模块），引入项目内文件的那条语句去掉 */
      ruby: function (info, code, aux) {
        return HRC.mergeJoin(info, code, aux, { ext: /\.rb$/i, cm: '#', strip: /^\s*(?:require_relative|require)\s*\(?\s*(?:File\.join\(\s*__dir__\s*,\s*)?['"]([^'"]+)['"]/ });
      },
      r: function (info, code, aux) {
        return HRC.mergeJoin(info, code, aux, { ext: /\.r$/i, cm: '#', strip: /^\s*source\s*\(\s*['"]([^'"]+)['"]/ });
      },
      julia: function (info, code, aux) {
        return HRC.mergeJoin(info, code, aux, { ext: /\.jl$/i, cm: '#', strip: /^\s*include\s*\(\s*['"]([^'"]+)['"]/ });
      },
      crystal: function (info, code, aux) {
        return HRC.mergeJoin(info, code, aux, { ext: /\.cr$/i, cm: '#', strip: /^\s*require\s*['"]([^'"]+)['"]/ });
      },
      dart: function (info, code, aux) {
        return HRC.mergeJoin(info, code, aux, { ext: /\.dart$/i, cm: '//', strip: /^\s*(?:import|export|part)\s*['"]([^'"]+)['"]/, bail: /^\s*part\s+of\b/m });
      },
      fortran: function (info, code, aux) {
        return HRC.mergeJoin(info, code, aux, { ext: /\.(f90|f95|f03|f08)$/i, cm: '!' });
      },
      perl: function (info, code, aux) {
        return HRC.mergeJoin(info, code, aux, { ext: /\.p[lm]$/i, cm: '#', strip: /^\s*use\s+([\w:]+)\s*;/, name: 1, bail: /^__(?:END|DATA)__\s*$/m, pre: function (entry) { return entry ? 'package main;' : '' } });
      },
      lisp: function (info, code, aux) {
        return HRC.mergeJoin(info, code, aux, { ext: /\.lisp$/i, cm: ';;', strip: /^\s*\(load\s*['"]([^'"]+)['"]/, bail: /\((?:in-package|defpackage|defsystem)\b/i });
      },
      nim: function (info, code, aux) {
        return HRC.mergeJoin(info, code, aux, { ext: /\.nim$/i, cm: '#', strip: /^\s*(?:import|include|from)\s+(.+)$/, tokens: 1 });
      },
      /* Swift：没有"引入本目录文件"的语句，各文件的声明直接拼在一起（入口的顶层代码排在最后） */
      swift: function (info, code, aux) {
        return HRC.mergeJoin(info, code, aux, { ext: /\.swift$/i, cm: '//' });
      },
      /* D：一个文件里可以写多个模块。其它文件带着自己的 module x; 声明放在前面，入口排在最后
         （入口代码归到最后那个模块里，main 在哪个模块都行）；import x; 的 x 是项目内文件的那条去掉 */
      d: function (info, code, aux) {
        return HRC.mergeJoin(info, code, aux, { ext: /\.d$/i, cm: '//', strip: /^\s*import\s+([\w.]+)\s*;/, name: 1 });
      },
      /* OCaml：一个 .ml 文件就是一个模块（模块名 = 文件名首字母大写）。其它文件包成 module X = struct … end 放在前面，
         入口前补上 open X（入口里写 Util.add 或直接写 add 都能用） */
      ocaml: function (info, code, aux) {
        var order = aux.filter(function (f) { return /\.ml$/i.test(f.name) }), bodies = [], map = [], opens = [], ln = 1, i, k, lines, body, orig, stem;
        for (i = 0; i < order.length; i++) {
          stem = HRC.capName(order[i].name); opens.push('open ' + stem);
          lines = String(order[i].content || '').replace(/\r\n?/g, '\n').split('\n');
          body = ['module ' + stem + ' = struct'].concat(lines, ['end']); orig = [0]; for (k = 0; k < lines.length; k++) orig.push(k + 1); orig.push(0);
          bodies.push('(* ===== ' + order[i].name + ' ===== *)\n' + body.join('\n')); ln++;
          map.push({ file: order[i].name, start: ln, end: ln + body.length - 1, orig: orig }); ln += body.length;
        }
        lines = String(code || '').replace(/\r\n?/g, '\n').split('\n'); body = opens.concat(lines); orig = []; for (k = 0; k < body.length; k++) orig.push(k < opens.length ? 0 : k - opens.length + 1);
        bodies.push('(* ===== ' + info.file + ' ===== *)\n' + body.join('\n')); ln++;
        map.push({ file: info.file, start: ln, end: ln + body.length - 1, orig: orig });
        return { code: bodies.join('\n'), map: map, names: order.concat([{ name: info.file }]).map(function (f) { return f.name }).join('、') };
      },
      /* F#：文件必须以 module / namespace 开头，不能直接拼。统一放进 namespace App，每个文件变成一个嵌套模块：
         顶层的 "module Util" → "module Util =" + 整体缩进；已经是 "module X =" 或 namespace 的保留原样；入口放在最后（EntryPoint 必须在最后） */
      fsharp: function (info, code, aux) {
        var order = aux.filter(function (f) { return /\.fs$/i.test(f.name) }).concat([{ name: info.file, content: code }]);
        var out = ['namespace App', ''], map = [], ln = 2, i, k, lines, body, orig, m, mod, nested, isEntry, t, hdrRe = /^module\s+([\w.]+)\s*(=?)\s*$/;
        for (i = 0; i < order.length; i++) {
          lines = String(order[i].content || '').replace(/\r\n?/g, '\n').split('\n'); body = []; orig = []; nested = false; isEntry = i === order.length - 1;
          k = 0;
          while (k < lines.length && !lines[k].trim()) k++;
          if (k < lines.length && /^namespace\s+[\w.]+\s*$/.test(lines[k].trim())) k++;
          while (k < lines.length && !lines[k].trim()) k++;
          mod = ''; m = k < lines.length ? lines[k].trim().match(hdrRe) : null;
          if (m) { mod = m[1]; nested = m[2] === '='; if (!nested) k++; }
          if (!mod) mod = isEntry ? 'Program' : HRC.capName(order[i].name);
          if (!nested) { body.push('module ' + mod + ' ='); orig.push(m ? k : 0) }        /* 用户那行 module X 变成了 module X =：报错行号仍指回那一行 */
          for (; k < lines.length; k++) { t = lines[k]; body.push(t.trim() && !nested ? '    ' + t : t); orig.push(k + 1) }   /* 已经是 "module X =" 的自带缩进，原样保留 */
          map.push({ file: order[i].name, start: ln + 1, end: ln + body.length, orig: orig });   /* ln = out 里已有的行数：这个模块的正文从下一行开始 */
          out.push(body.join('\n')); out.push('');                                            /* 模块之间空一行 */
          ln += body.length + 1;
        }
        return { code: out.join('\n'), map: map, names: order.map(function (f) { return f.name }).join('、') };
      },
      /* Odin：整个文件只能有一个 package 声明、import 都在文件开头。各文件的 package 去掉（必须同名）、import 收拢去重放到最前，
         引入项目内 .odin 文件的 import 去掉；其它文件在前、入口在最后 */
      odin: function (info, code, aux) {
        var order = aux.filter(function (f) { return /\.odin$/i.test(f.name) }).concat([{ name: info.file, content: code }]);
        var stems = {}, bodies = [], map = [], imps = [], pkg = '', ln, i, k, lines, body, orig, t, m, p, key, head, impRe = /^import\s+(?:[\w.]+\s+)?(['"]?)([\w.:/\-]+)\1\s*$/;
        for (i = 0; i < order.length; i++) stems[order[i].name.toLowerCase().replace(/\.[^.]*$/, '')] = 1;
        for (i = 0; i < order.length; i++) {
          lines = String(order[i].content || '').replace(/\r\n?/g, '\n').split('\n'); body = []; orig = [];
          for (k = 0; k < lines.length; k++) {
            t = lines[k].trim();
            if (/^package\s+[\w.]+\s*$/.test(t)) { p = t.replace(/^package\s+/, ''); if (pkg && pkg !== p) return null; pkg = p; continue }
            m = t.match(impRe);
            if (m) {
              key = m[2].split('/').pop().replace(/\.[^.]*$/, '').toLowerCase();
              if (stems[key]) continue;                                        /* import util / import "util.odin"：文件内容已经在同一个文件里 */
              if (imps.indexOf(t) < 0) imps.push(t);
              continue;
            }
            body.push(lines[k]); orig.push(k + 1);                               /* import { … } 这种写法原样留着 */
          }
          bodies.push('// ===== ' + order[i].name + ' =====\n' + body.join('\n'));
          map.push({ file: order[i].name, start: 0, end: 0, orig: orig });
        }
        head = 'package ' + (pkg || 'main') + '\n' + (imps.length ? '\n' + imps.join('\n') + '\n' : '');
        ln = head.split('\n').length - 1;
        for (i = 0; i < map.length; i++) { map[i].start = ln + 2; map[i].end = map[i].start + map[i].orig.length - 1; ln = map[i].end }   /* 标记注释占一行，正文从它的下一行开始 */
        return { code: head + bodies.join('\n'), map: map, names: order.map(function (f) { return f.name }).join('、') };
      }
    },
    /* 文件名 → 模块名：去掉目录和扩展名，首字母大写（util.ml → Util） */
    capName: function (name) { var s = String(name).split('/').pop().replace(/\.[^.]*$/, ''); return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'M'; },
    /* 通用拼接的实现。o.ext 参与合并的文件扩展名；o.cm 分隔注释的写法；o.strip 匹配"引入别的文件"的语句，第 1 组是文件路径
       （o.name：第 1 组是模块名，如 Perl 的 use Util; o.tokens：第 1 组里出现任一项目文件名就算，如 Nim 的 import util, strutils）；
       路径 / 模块名对得上项目里的文件才去掉这一行；o.pre 给每个文件开头补一行（orig 记 0）；o.bail 文件内容匹配就不合并 */
    mergeJoin: function (info, code, aux, o) {
      var order = aux.filter(function (f) { return o.ext.test(f.name) }).concat([{ name: info.file, content: code }]);
      var stems = {}, bodies = [], map = [], ln = 1, i, k, lines, body, orig, t, m, toks, key, low;
      for (i = 0; i < order.length; i++) {
        if (o.bail && o.bail.test(order[i].content)) return null;
        low = order[i].name.toLowerCase();
        stems[low] = 1; stems[low.replace(/\.[^.]*$/, '')] = 1; stems[low.split('/').pop().replace(/\.[^.]*$/, '')] = 1;
      }
      for (i = 0; i < order.length; i++) {
        lines = String(order[i].content || '').replace(/\r\n?/g, '\n').split('\n'); body = []; orig = [];
        if (o.pre) { t = o.pre(i === order.length - 1); if (t) { body.push(t); orig.push(0) } }
        for (k = 0; k < lines.length; k++) {
          t = lines[k];
          m = o.strip ? t.match(o.strip) : null;
          if (m) {
            if (o.tokens) { toks = m[1].split(/[^\w.]+/); if (toks.some(function (x) { return stems[x.toLowerCase()] })) continue }
            else {
              key = o.name ? m[1].split(/::/).pop() : m[1].split('/').pop().replace(/\.[^.]*$/, '');
              if (stems[key.toLowerCase()]) continue;
            }
          }
          body.push(t); orig.push(k + 1);
        }
        bodies.push(o.cm + ' ===== ' + order[i].name + ' =====\n' + body.join('\n')); ln++;
        map.push({ file: order[i].name, start: ln, end: ln + body.length - 1, orig: orig }); ln += body.length;
      }
      return { code: bodies.join('\n'), map: map, names: order.map(function (f) { return f.name }).join('、') };
    },
    /* C / C++ 的合并：入口原样在最前（行号不变），其它 .c/.cpp 文件跟在后面；返回的 aux = 还要作为附件上传的头文件。
       只有头文件时返回 null（云端本来就能带着头文件编译，不用合并） */
    mergeUnits: function (info, code, aux) {
      var units = aux.filter(function (f) { return /\.(c|cc|cpp|cxx|c\+\+)$/i.test(f.name) }), heads = aux.filter(function (f) { return /\.(h|hh|hpp|hxx)$/i.test(f.name) });
      if (!units.length) return null;
      var lines = String(code || '').replace(/\r\n?/g, '\n').split('\n'), body = lines.slice(), ln = lines.length, i, ul;
      var map = [{ file: info.file, start: 1, end: lines.length, orig: lines.map(function (x, k) { return k + 1 }) }];
      for (i = 0; i < units.length; i++) {
        ul = String(units[i].content || '').replace(/\r\n?/g, '\n').split('\n');
        body.push('// ===== ' + units[i].name + ' ====='); ln++;
        map.push({ file: units[i].name, start: ln + 1, end: ln + ul.length, orig: ul.map(function (x, k) { return k + 1 }) });
        body = body.concat(ul); ln += ul.length;
      }
      return { code: body.join('\n'), map: map, aux: heads, names: [info.file].concat(units.map(function (f) { return f.name })).join('、') };
    },
    mergeHoist: function (info, code, aux, extRe, usingRe, cm) {
      var order = [{ name: info.file, content: code }].concat(aux.filter(function (f) { return new RegExp(extRe, 'i').test(f.name) }));
      var usings = [], bodies = [], map = [], ln, i, k, lines, body, orig, head, t, inBlock, nsOpen;
      for (i = 0; i < order.length; i++) {
        lines = String(order[i].content || '').replace(/\r\n?/g, '\n').split('\n'); body = []; orig = []; head = true; inBlock = false; nsOpen = false;
        for (k = 0; k < lines.length; k++) {
          t = lines[k].trim();
          if (inBlock) { if (/\*\//.test(t)) inBlock = false; body.push(lines[k]); orig.push(k + 1); continue }
          if (head && /^\/\*/.test(t) && !/\*\//.test(t)) { inBlock = true; body.push(lines[k]); orig.push(k + 1); continue }
          if (head && usingRe.test(t)) { if (usings.indexOf(t) < 0) usings.push(t); continue }       /* 提走的行不进 body，所以每行都记着原来的行号 */
          if (head && /^namespace\s+[\w.]+\s*;$/.test(t)) { nsOpen = true; head = false; body.push(t.slice(0, -1).trim() + ' {'); orig.push(k + 1); continue }   /* 文件级命名空间（C# 10）：并进来之后必须改成块 */
          if (head && (t === '' || /^\/\//.test(t) || /^\/\*/.test(t) || /^\[(assembly|module)\s*:/.test(t))) { body.push(lines[k]); orig.push(k + 1); continue }
          head = false; body.push(lines[k]); orig.push(k + 1);
        }
        if (nsOpen) { body.push('}'); orig.push(0) }          /* 关掉这个文件自己的命名空间块（先于后面拼接进来的文件）；0 = 不是用户的行 */
        bodies.push(cm + ' ===== ' + order[i].name + ' =====\n' + body.join('\n'));
        map.push({ file: order[i].name, start: 0, end: 0, orig: orig });
      }
      /* 行号：using 块（n 行）+ 1 个空行之后是第一个文件的标记行，再下一行才是它的内容 */
      ln = usings.length ? usings.length + 3 : 2;
      for (i = 0; i < map.length; i++) { map[i].start = ln; map[i].end = ln + map[i].orig.length - 1; ln += map[i].orig.length + 1 }
      return { code: (usings.length ? usings.join('\n') + '\n\n' : '') + bodies.join('\n'), map: map, names: order.map(function (f) { return f.name }).join('、') };
    },
    /* 合并结果里的第 line 行原来是哪个文件的第几行；不是用户的行（标记、补的括号、提到最前面的 using）返回 null */
    lineToFile: function (line) {
      var m = HRC.mergeMap, i;
      if (!m || !line) return null;
      for (i = 0; i < m.length; i++) if (line >= m[i].start && line <= m[i].end) return m[i].orig[line - m[i].start] ? { file: m[i].file, line: m[i].orig[line - m[i].start] } : null;
      return null;
    },
    /* 把报错文本里的位置换成"原文件 + 文件内行号"：<source>(4,35): / prog.cs(7,38): / ./main.go:12:3: / example.cs:line 8 */
    remapText: function (text) {
      if (!HRC.mergeMap || !text) return text || '';
      return String(text).replace(/(<source>|[\w.\-]+\.[A-Za-z0-9]{1,5})(?:\((\d+)(?:,\s*(\d+))?\)|:line\s*(\d+)|:(\d+)(?::(\d+))?)/g, function (all, f, a, c1, b, c, c2) {
        var m = HRC.lineToFile(+(a || b || c)); if (!m) return all;
        return m.file + '(' + m.line + ((a ? c1 : c2) ? ',' + (a ? c1 : c2) : '') + ')';
      });
    },
    /* 三家后端共用的收尾：程序没正常结束时，错误列表里必须有一条说得清的记录
       ① 先按运行期异常解析 stderr（能对上源码行的带行号）；
       ② 编译失败却没解析出定位 → 用编译器输出的头两行当一条错误；
       ③ 超时 / 被杀且没有任何报错文本的不硬造（终端里的超时提示已经说明了一切） */
    finish: function (info, r) {
      /* 各处的 return 都要经过它：多文件是合并后发出去的，行号换算回各自的文件，报错文本里的位置也一起换 */
      function done(r) {
        if (HRC.mergeMap) {
          r.diags.forEach(function (d) { var m = HRC.lineToFile(d.line); if (m) { d.file = m.file; d.line = m.line } if (d.stack) d.stack = HRC.remapText(d.stack) });
          r.buildErr = HRC.remapText(r.buildErr); r.err = HRC.remapText(r.err); r.topErr = HRC.remapText(r.topErr || '');
        }
        return r;
      }
      if (r.exit === 0 && !r.compileFailed) return done(r);
      /* PHP 的致命错误是 display_errors 直接打到 stdout 的，不在 stderr 里；stdout 里警告在前、致命错误在后，先只拿"Fatal error"那一行往后的部分去定位
         （定位规则是"第一个用户帧"，把警告也喂进去会指到警告那一行）。topErr（编译阶段那次运行的 stderr）排在最前：
         Julia 这类"编译 = 先跑一遍"的语言，执行阶段偶发被杀时，完整的报错只在这一份里 */
      var phpOut = info.kind === 'php' ? String(r.out || '') : '', phpFatal = phpOut && /Fatal error/.test(phpOut) ? phpOut.slice(phpOut.search(/^(?:PHP )?Fatal error:/m)) : '';
      var errTxt = String(r.topErr || '') + '\n' + String(r.err || '') + '\n' + phpFatal, re, first;
      var has = function (x) { return r.diags.some(function (d) { return d.line === x.line && (d.file || '') === (x.file || '') }) };
      if (r.compileFailed && r.diags.length) return done(r);      /* 编译错误已经有文件和行号 */
      if (!r.compileFailed) {
        re = HRC.runtimeError(errTxt);
        if (re.line && !has(re)) r.diags.push({ file: re.file || info.file, line: re.line, col: 0, severity: 'error', msg: cut(re.msg, 400), stack: cut(String(r.err || '').trim() || (phpFatal || phpOut).trim(), 600), runtime: true });   /* stdout 里先有几条警告（PHP）时，致命错误那行要补上 */
        if (r.diags.length) return done(r);
      }
      /* 到这里还没有任何定位（有编译诊断的直接用，不再到编译器输出里找行号——那会把 gcc 的报错位置当成运行期栈帧）：先在编译器输出里再找一遍（Julia / Crystal 这类编译、运行不分家的），
         程序非零退出时连 stdout 也找一遍（有的语言把异常打在 stdout），再按"超时 / 崩溃 / 无信息"归类，保证错误列表里有一条说得清的记录 */
      re = HRC.runtimeError(errTxt + '\n' + String(r.buildErr || '') + (r.exit !== 0 && !r.compileFailed ? '\n' + String(r.out || '') : ''));
      if (re.line) r.diags.push({ file: re.file || info.file, line: re.line, col: 0, severity: 'error', msg: cut(re.msg, 400), stack: cut((errTxt.trim() || r.buildErr || '').slice(0, 600), 600), runtime: true });
      else if (r.timedOut || /Killed|SIGKILL|SIGSEGV|SIGFPE|SIGABRT|timed out|processing time exceeded|Command terminated|Program terminated with signal|Uncaught exception|signal:/i.test(errTxt))
        r.diags.push({ file: info.file, line: 0, col: 0, severity: 'error', msg: explainExit(r.exit, r.signal) || (r.timedOut ? '⏱ 运行超时，被云端强制结束：检查是否有死循环、漏了结束条件，或程序在等输入。' : '✗ 程序异常崩溃（' + (r.signal ? '信号 ' + r.signal : '退出码 ' + r.exit) + '）：' + (re.msg !== '运行时错误' ? re.msg : '常见原因是数组越界、空指针、递归太深、整数除以 0')), runtime: true });
      else if (!r.compileFailed)
        r.diags.push({ file: info.file, line: 0, col: 0, severity: 'error', msg: cut(explainExit(r.exit, r.signal) || (re.msg !== '运行时错误' ? re.msg : '程序以退出码 ' + r.exit + ' 结束，没有输出错误信息'), 400), stack: cut(String(r.err || '').trim(), 600), runtime: true });
      else {
        first = String(r.buildErr || '').split('\n').map(function (l) { return l.trim() }).filter(function (l) { return l && !/^(Showing last frame|Build failed)/.test(l) }).slice(0, 2);
        r.diags.push({ file: info.file, line: 0, col: 0, severity: 'error', msg: cut(first.join(' ‖ ').replace(/<source>/g, info.file) || '编译失败', 400), stack: cut(r.buildErr, 600) });
      }
      return done(r);
    }
  };

  /* 云端执行前对入口代码做的适配：Java 的入口文件会被云端改名（prog.java / example.java），public 类名必须和文件名一致——
     所以去掉顶层的 public，再删掉 package 行（否则运行时找不到类）。类内部的 public（方法、字段、嵌套类）不动；多文件项目里只有入口文件需要这样。 */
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
  HRC.javaAdapt = javaAdapt;
  /* Java 的附属文件（多文件项目里的 Util.java 等）：只去掉 package 行，public 保留（云端按原文件名保存，类名与文件名一致） */
  HRC.stripPackage = function (code) { return String(code).replace(/^[ \t]*package\s+[\w.]+\s*;?[ \t]*\r?\n?/m, '') };
  /* 把字符串字面量、字符字面量、注释都抹成同样长度的空白，方便只看代码结构 */
  function maskCode(s) {
    var out = s.split(''), i = 0, n = s.length;
    function blank(a, b) { for (var k = a; k < b && k < n; k++) if (out[k] !== '\n') out[k] = ' ' }
    while (i < n) {
      var c = s.charAt(i), d = s.charAt(i + 1);
      if (c === '/' && d === '/') { var j = s.indexOf('\n', i); j = j < 0 ? n : j; blank(i, j); i = j; continue }
      if (c === '/' && d === '*') { var j2 = s.indexOf('*/', i + 2); j2 = j2 < 0 ? n : j2 + 2; blank(i, j2); i = j2; continue }
      if (c === '"' && d === '"' && s.charAt(i + 2) === '"') { var k3 = s.indexOf('"""', i + 3); k3 = k3 < 0 ? n : k3 + 3; blank(i, k3); i = k3; continue }
      if (c === '"' || c === "'") { var k = i + 1; while (k < n && s.charAt(k) !== c) { if (s.charAt(k) === '\\') k++; k++ } blank(i, Math.min(k + 1, n)); i = k + 1; continue }
      i++;
    }
    return out.join('');
  }
  /* 退出码 → 人话 */
  function explainExit(exit, signal) {
    var s = String(signal || '');
    if (exit === 137 || exit === 124 || exit === 143 || /killed|timeout/i.test(s)) return '⏱ 超过云端的运行时限被强制结束：检查是否有死循环、漏了结束条件，或程序在等输入。';
    if (exit === 139 || /segmentation/i.test(s)) return '✗ 段错误（Segmentation fault）：常见原因是数组越界、空指针/野指针、递归太深。';
    if (exit === 134 || /abort/i.test(s)) return '✗ 程序 abort：常见原因是断言失败、C++ 未捕获的异常、double free。';
    if (exit === 136 || /floating/i.test(s)) return '✗ 浮点异常：整数除以 0 或溢出。';
    return '';
  }

  /* ── 启动 ── */
  function showCode() {
    R.status('源代码', '');
    var ls = String(CFG.code || '').split('\n');
    R.log(ls.map(function (l, i) { return String(i + 1).padStart(3, ' ') + ' │ ' + l }).join('\n') + '\n');
    R.done({ exit: 0 });
  }
  function runButton(label, fn) {
    var b = document.createElement('button'); b.id = 'runbtn'; b.className = 'cloud'; b.textContent = label;
    b.onclick = function () { b.disabled = true; b.remove(); fn() };
    out.parentNode.insertBefore(b, out);
    R.status('就绪', 'done');
  }
  if (CFG.cloud) HRC.curFile = CFG.cloud.file;          /* 云端会把入口文件改名，报错里的文件名据此换回来 */
  function prepared(CF) { return CF.cloud.kind === 'java' ? javaAdapt(CF.code) : CF.code }
  if (CFG.mode === 'worker') {
    var L = CFG.limit || 10000;
    if (CFG.auto) R.startWorker(CFG.engine, CFG.cfg, CFG.code, CFG.stdin, CFG.timeoutMs || L, CFG.files || null);
    /* 发布到公网的页面：不自动跑（Python 引擎 10 多 MB，等访客点了再加载） */
    else runButton('▶ 运行' + (CFG.title ? '（' + CFG.title + '）' : ''), function () { R.startWorker(CFG.engine, CFG.cfg, CFG.code, CFG.stdin, CFG.timeoutMs || L, CFG.files || null) });
  } else if (CFG.mode === 'cloud' && CFG.cloud) {
    if (CFG.auto) R.startCloud(CFG.cloud, prepared(CFG), CFG.stdin, CFG.files || null);
    else runButton('☁️ 运行（代码将发送到 ' + HRC.hostName(CFG.cloud) + '）', function () { R.startCloud(CFG.cloud, prepared(CFG), CFG.stdin, CFG.files || null) });
  } else if (CFG.mode === 'ai') {
    if (hasParent && parent.__hrAiSim) parent.__hrAiSim(CFG.code, R, CFG.sim || null);
    else { R.sys('这类语言只能由 AI 模拟运行，需要在 HTML速跑 App 里使用；本页只展示源代码。'); showCode() }
  } else showCode();
})();
