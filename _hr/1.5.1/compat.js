/* HTML速跑 · compat.js —— 旧版 WebView 兼容层
   App 主页面、终端页、表格页都在最前面加载它。【只用 ES5 语法写】：这个文件必须在任何内核上都能解析，
   否则后面的补丁和提示都轮不到执行。做四件事：
   1) 补上首方代码用到、但旧内核还没有的 API（AbortController、padStart、Promise.finally…）
   2) 带超时 / 可中止的 fetch（C.fetch）：没有原生 AbortController（Chrome 66 以前）时请求也一定能结束
   3) 引擎门槛检查（C.check）：TypeScript / Python / C / SQL 随包的第三方库用了较新的语法，内核太旧时给出看得懂的提示
   4) 旧内核的 flex 不支持 gap（Chrome 84 以前）：给 <html> 加 nogap，样式里用 margin 兜底 */
(function (g) {
  'use strict';
  var C = g.HRCOMPAT = {};
  var hop = Object.prototype.hasOwnProperty;

  /* ── 1. 补丁（都只在缺失时才补）── */
  function fill(obj, name, fn) {
    if (!obj || typeof obj[name] === 'function') return;
    try { Object.defineProperty(obj, name, { value: fn, writable: true, configurable: true, enumerable: false }); }
    catch (e) { obj[name] = fn; }
  }
  function pad(str, len, s, left) {
    str = String(str); len = len >> 0;
    if (len <= str.length) return str;
    s = s === undefined ? ' ' : String(s); if (!s) s = ' ';
    if (left) { while (str.length < len) str = s + str; return str.slice(-len); }
    while (str.length < len + s.length) str += s;
    return str.slice(0, len);
  }
  var Sp = String.prototype;
  fill(Sp, 'padStart', function (n, s) { return pad(this, n, s, true) });
  fill(Sp, 'padEnd', function (n, s) { return pad(this, n, s, false) });
  fill(Sp, 'trimStart', function () { return String(this).replace(/^\s+/, '') });
  fill(Sp, 'trimEnd', function () { return String(this).replace(/\s+$/, '') });
  fill(Object, 'entries', function (o) { var r = [], k; for (k in o) if (hop.call(o, k)) r.push([k, o[k]]); return r });
  fill(Object, 'values', function (o) { var r = [], k; for (k in o) if (hop.call(o, k)) r.push(o[k]); return r });
  try {
    if (typeof g.Promise === 'function' && g.Promise.prototype && typeof g.Promise.prototype['finally'] !== 'function') {
      Object.defineProperty(g.Promise.prototype, 'finally', { value: function (fn) {
        var P = this.constructor || g.Promise;
        return this.then(function (v) { return P.resolve(fn()).then(function () { return v }) },
          function (e) { return P.resolve(fn()).then(function () { throw e }) });
      }, writable: true, configurable: true });
    }
  } catch (e) { }
  if (typeof g.globalThis === 'undefined') { try { Object.defineProperty(g, 'globalThis', { value: g, writable: true, configurable: true }) } catch (e) { } }

  /* AbortController（Chrome 66 才有）：自己实现一个事件源；没有原生支持时 fetch 会忽略 signal 参数，
     请求本身靠 C.fetch 的竞速来"结束"。 */
  function Emitter() { this._l = {} }
  Emitter.prototype.addEventListener = function (t, fn) { (this._l[t] = this._l[t] || []).push(fn) };
  Emitter.prototype.removeEventListener = function (t, fn) { var a = this._l[t]; if (a) { var i = a.indexOf(fn); if (i >= 0) a.splice(i, 1) } };
  Emitter.prototype.dispatchEvent = function (ev) { var a = (this._l[ev && ev.type] || []).slice(); for (var i = 0; i < a.length; i++) { try { a[i](ev) } catch (e) { } } return true };
  function FakeSignal() { Emitter.call(this); this.aborted = false; this.reason = undefined; this.onabort = null }
  FakeSignal.prototype = new Emitter();
  function FakeAC() { this.signal = new FakeSignal() }
  FakeAC.prototype.abort = function (reason) {
    var s = this.signal; if (s.aborted) return;
    s.aborted = true; s.reason = reason;
    var ev; try { ev = new Event('abort') } catch (e) { ev = { type: 'abort' } }
    if (typeof s.onabort === 'function') { try { s.onabort(ev) } catch (e) { } }
    s.dispatchEvent(ev);
  };
  /* 原生的 AbortController：abort() 在 AbortController.prototype 上，aborted 在 AbortSignal.prototype 上（Firefox 也是这样） */
  function nativeAbort() {
    try {
      return typeof g.AbortController === 'function' && typeof g.AbortController.prototype.abort === 'function'
        && typeof g.AbortSignal === 'function' && ('aborted' in g.AbortSignal.prototype);
    } catch (e) { return false }
  }
  C.hasAbort = nativeAbort();
  if (!C.hasAbort) { g.AbortController = FakeAC; if (typeof g.AbortSignal === 'undefined') g.AbortSignal = FakeSignal; }
  C.ac = function () { return new g.AbortController() };
  C.aborted = function (signal) { return !!(signal && signal.aborted) };
  /* 给 fetch 的参数带上中止信号。内核支持原生 AbortController 时才带：不支持的内核会忽略它，但"原生 fetch + 假信号"会直接报类型错误 */
  C.withSignal = function (opts, ctl) { return (C.hasAbort && ctl) ? C.mixin({}, opts, { signal: ctl.signal }) : opts };

  /* ── 2. 带超时 / 可中止的 fetch ──
     启动时先记下原生的 fetch：之后页面里的代码即使替换了 window.fetch，也截不到这里发出的请求（密钥在请求头里）。
     url, opts 同 fetch；ms = 从发起到拿到响应头的最长时间（0 = 不限）；outer = 外层的 AbortSignal（用户点停止）。
     超时 → reject 一个 name='TimeoutError' 的错误；被 outer 中止 → name='AbortError'。 */
  C.rawFetch = typeof g.fetch === 'function' ? function (u, o) { return g.fetch(u, o) } : null;
  C.mixin = typeof Object.assign === 'function' ? Object.assign : function (t) { for (var i = 1; i < arguments.length; i++) { var s = arguments[i]; if (s) for (var k in s) if (hop.call(s, k)) t[k] = s[k] } return t };
  function named(name, msg) { var e = new Error(msg || name); e.name = name; return e }
  C.err = named;
  /* url, opts 同 fetch；ms = 从发起到拿到响应头的最长时间（0 = 不限）；outer = 外层的 AbortSignal（用户点停止）；
     onAC = 回传内部的中止器（拿到响应头之后还想中止"读正文"时用）。
     超时 → reject 一个 name='TimeoutError' 的错误；被 outer 中止 → name='AbortError'。 */
  C.fetch = function (url, opts, ms, outer, onAC) {
    opts = opts || {};
    return new Promise(function (resolve, reject) {
      var ac = C.hasAbort ? C.ac() : null, settled = false, timer = null;
      var onOuter = function () { if (ac) ac.abort(); finish(reject, named('AbortError', '已停止')) };
      function finish(fn, v) {
        if (settled) return;
        settled = true;
        if (timer) { clearTimeout(timer); timer = null }
        if (outer && typeof outer.removeEventListener === 'function') outer.removeEventListener('abort', onOuter);
        fn(v);
      }
      if (!C.rawFetch) { finish(reject, new Error('当前内核不支持 fetch，请升级系统 WebView')); return }
      if (onAC) { try { onAC(ac) } catch (e) { } }
      if (outer) {
        if (C.aborted(outer)) { finish(reject, named('AbortError', '已停止')); return }
        if (typeof outer.addEventListener === 'function') outer.addEventListener('abort', onOuter);
      }
      if (ms > 0) timer = setTimeout(function () { if (ac) ac.abort(); finish(reject, named('TimeoutError', 'request timeout')) }, ms);
      var o = ac ? C.mixin({}, opts, { signal: ac.signal }) : opts;
      try {
        C.rawFetch(url, o).then(function (r) { finish(resolve, r) }, function (e) {
          finish(reject, (e && e.name === 'AbortError') ? named('AbortError', '已停止') : e);
        });
      } catch (e) { finish(reject, e) }
    });
  };
  /* 给一个已有的 Promise 加时限：到点还没结果就 reject（TimeoutError），并调用 onTimeout（比如中止底层的请求） */
  C.race = function (p, ms, onTimeout) {
    if (!(ms > 0)) return Promise.resolve(p);
    return new Promise(function (resolve, reject) {
      var done = false, t = setTimeout(function () {
        if (done) return;
        done = true;
        if (typeof onTimeout === 'function') { try { onTimeout() } catch (e) { } }
        reject(named('TimeoutError', 'request timeout'));
      }, ms);
      Promise.resolve(p).then(function (v) { if (done) return; done = true; clearTimeout(t); resolve(v) }, function (e) { if (done) return; done = true; clearTimeout(t); reject(e) });
    });
  };
  /* 取回完整正文：{status, ok, text}。读正文的时间也算在 ms 里，到点中止整个请求 */
  C.readText = function (url, opts, ms, outer) {
    var t0 = Date.now(), ac = null;
    return C.fetch(url, opts, ms, outer, function (a) { ac = a }).then(function (r) {
      return C.race(r.text(), ms - (Date.now() - t0), function () { if (ac) ac.abort() })
        .then(function (text) { return { status: r.status, ok: r.ok, text: text } });
    });
  };

  /* ── 3. 引擎门槛 ──
     只看 UA 里的 Chrome 大版本（安卓上的 WebView 及各厂商的内核都带 Chrome/大版本号；认不出来就不拦，交给加载失败时的提示）。
     各引擎随包的第三方文件里出现过的最新语法（用 acorn 逐个核对过）→ 需要的最低 Chrome 大版本：
       TypeScript 6.0 的 typescript.js：?. 和 ??（Chrome 80）
       sql.js 1.17、tinyc-web 0.5.6、Pyodide 314（Python 还要模块 Worker）：??=（Chrome 85） */
  var chromeM = 0, ua = typeof navigator !== 'undefined' ? String(navigator.userAgent || '') : '', um = ua.match(/(Chrome|Chromium|CriOS)\/(\d+)/);
  if (um) chromeM = parseInt(um[2], 10) || 0;
  C.chrome = function () { return chromeM };
  C.ua = function () { return ua };
  var NEED = {
    ts: { min: 80, what: 'TypeScript 转译' },
    tsmulti: { min: 80, what: 'TypeScript 转译' },
    python: { min: 85, what: 'Python（Pyodide）' },
    c: { min: 85, what: 'C 编译器（TinyCC）' },
    sql: { min: 85, what: 'SQLite' }
  };
  var HOWTO = '请升级系统 WebView 后再试（应用商店里搜「Android System WebView」，或做一次系统更新；华为 / 荣耀叫「Huawei WebView」，vivo 叫「vivo WebView」），其它功能不受影响。';
  C.NEED = NEED;
  /* 返回 '' = 可以跑；否则是一句给用户看的说明 */
  C.check = function (engine) {
    var n = NEED[engine];
    if (!n || !chromeM || chromeM >= n.min) return '';
    return '当前系统 WebView 内核太旧（Chrome ' + chromeM + '），「' + n.what + '」需要 Chrome ' + n.min + ' 以上。' + HOWTO;
  };
  /* 引擎文件加载失败时，把原因说清楚：是内核太旧，而不是"文件缺失" */
  C.why = function (engine, err) {
    var c = C.check(engine);
    if (c) return c;
    var m = String(err && err.message || err || '');
    if (/SyntaxError|Unexpected token|Unexpected identifier|import meta|not supported|unsupported/i.test(m))
      return '引擎文件没能加载（' + m.slice(0, 160) + '）。多半是系统 WebView 内核太旧：' + HOWTO;
    return '';
  };

  /* ── 4. flex 的 gap ── */
  C.flexGap = function () {
    try {
      if (typeof document === 'undefined' || !document.documentElement || !g.getComputedStyle) return true;
      var d = document.createElement('div');
      d.style.cssText = 'position:absolute;left:-99px;top:-99px;visibility:hidden;width:20px;height:20px;display:flex;gap:1px';
      var a = document.createElement('span'), b = document.createElement('span');
      a.style.cssText = b.style.cssText = 'display:block;width:5px;height:5px';
      d.appendChild(a); d.appendChild(b); document.documentElement.appendChild(d);
      var ok = b.getBoundingClientRect().left - a.getBoundingClientRect().right >= 0.5;
      document.documentElement.removeChild(d);
      return ok;
    } catch (e) { return true }
  };
  try { if (typeof document !== 'undefined' && !C.flexGap()) document.documentElement.className += ' nogap'; } catch (e) { }
})(typeof window !== 'undefined' ? window : self);
