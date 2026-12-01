'use strict';
/* HTML速跑 · VB 解释器 ④ 标准库（二）：Console、字符串/数组/日期成员、集合类（List/Dictionary/…）、
   Math/Convert 等类型对象、命名空间（System.*、Microsoft.VisualBasic.*）、各类型的构造函数 */
window.VB = window.VB || {};
(function () {
  const X = VB.X, rt = VB.rt, up = function (s) { return String(s).toUpperCase(); };
  const lib = VB.lib, un = VB.un;
  const I = VB.Interp.prototype;
  const arrOf = VB.toArrayObj;
  const pad2 = function (n) { return (n < 10 ? '0' : '') + n; };

  /* ── 显示一个值（Console.WriteLine / Print）：对象会调用它自己的 ToString ── */
  I.toDisplay = function (v) {
    if (v && v.__enumv) return v.name;
    v = un(v);
    if (v && v.__kvp) return '[' + this.toDisplay(v.key) + ', ' + this.toDisplay(v.value) + ']';
    if (v && v.__obj) {
      if (v.exc) return (v.exc.vbType || X.Exception) + ': ' + v.exc.message;
      if (v.cls && v.cls.anon) { const self = this; return '{ ' + Object.keys(v.f).map(function (k) { return k + ' = ' + self.toDisplay(v.f[k]); }).join(', ') + ' }'; }
      const tos = this.findMethod(v.cls, 'ToString');
      if (tos) return VB.toStr(this.callProc(tos, [], v, 0, v));
      return v.cls ? v.cls.name : 'System.Object';
    }
    if (v && v.__timespan) return lib.timespanStr(v);
    return VB.toStr(v);
  };
  /* 逐字符读 stdin：Console.Read / ReadKey */
  I.readChar = function () {
    if (!this._inBuf) this._inBuf = '';
    if (this._inBuf === '') { const l = this.io.stdinReadLine ? this.io.stdinReadLine() : null; if (l === null || l === undefined) return null; this._inBuf = l; }
    const c = this._inBuf.charAt(0); this._inBuf = this._inBuf.slice(1); return c;
  };
  I.readCharCode = function () { const c = this.readChar(); return c === null ? -1 : c.charCodeAt(0); };

  /* ══════════ Console ══════════ */
  const consoleOut = function (interp, args, nl, line) {
    let s;
    if (args.length > 1 && typeof args[0] === 'string' && /\{\d/.test(args[0])) s = VB.formatString(args[0], args.slice(1), line);
    else s = args.map(function (a) { return interp.toDisplay(a); }).join(' ');
    interp.out(nl ? s + '\n' : s);
    return null;
  };
  const noop = function () { return null; };

  /* ══════════ 字符串成员 ══════════ */
  const N = function (a, i, d, line) { return i < a.length && a[i] !== undefined && a[i] !== null ? Math.trunc(VB.toNum(a[i], line)) : d; };
  const badRange = function (line) { throw rt(X.ArgRange, '索引和长度必须引用该字符串内的位置。', line); };
  const STR = {
    SUBSTRING: function (a, line) { const s = this.s, st = N(a, 0, 0, line); if (st < 0 || st > s.length) throw rt(X.ArgRange, 'startIndex 不能大于字符串长度。', line); if (a.length > 1 && a[1] !== undefined && a[1] !== null) { const n = N(a, 1, 0, line); if (n < 0 || st + n > s.length) badRange(line); return s.substr(st, n); } return s.slice(st); },
    INDEXOF: function (a, line) { if (a[0] === null || a[0] === undefined) throw rt(X.ArgumentNull, '值不能为 null。', line); return this.s.indexOf(VB.toStr(a[0]), a.length > 1 ? N(a, 1, 0, line) : 0); },
    LASTINDEXOF: function (a, line) { const s = this.s; return s.lastIndexOf(VB.toStr(a[0]), a.length > 1 ? N(a, 1, s.length - 1, line) : s.length - 1); },
    CONTAINS: function (a) { return this.s.indexOf(VB.toStr(a[0])) >= 0; },
    STARTSWITH: function (a) { return this.s.startsWith(VB.toStr(a[0])); },
    ENDSWITH: function (a) { return this.s.endsWith(VB.toStr(a[0])); },
    TOUPPER: function () { return this.s.toUpperCase(); },
    TOLOWER: function () { return this.s.toLowerCase(); },
    TOUPPERINVARIANT: function () { return this.s.toUpperCase(); },
    TOLOWERINVARIANT: function () { return this.s.toLowerCase(); },
    TRIM: function (a) { const c = trimChars(a[0]); return c ? trim(this.s, c, 3) : this.s.trim(); },
    TRIMSTART: function (a) { const c = trimChars(a[0]); return c ? trim(this.s, c, 1) : this.s.replace(/^\s+/, ''); },
    TRIMEND: function (a) { const c = trimChars(a[0]); return c ? trim(this.s, c, 2) : this.s.replace(/\s+$/, ''); },
    REPLACE: function (a) { const f = VB.toStr(a[0]); if (f === '') return this.s; return this.s.split(f).join(a[1] === null || a[1] === undefined ? '' : VB.toStr(a[1])); },
    INSERT: function (a, line) { const s = this.s, i = N(a, 0, 0, line); if (i < 0 || i > s.length) badRange(line); return s.slice(0, i) + VB.toStr(a[1]) + s.slice(i); },
    REMOVE: function (a, line) { const s = this.s, st = N(a, 0, 0, line); if (st < 0 || st > s.length) badRange(line); if (a.length > 1 && a[1] !== undefined && a[1] !== null) { const n = N(a, 1, 0, line); if (n < 0 || st + n > s.length) badRange(line); return s.slice(0, st) + s.slice(st + n); } return s.slice(0, st); },
    PADLEFT: function (a, line) { const n = N(a, 0, 0, line), c = a[1] === undefined || a[1] === null ? ' ' : VB.toStr(a[1]).charAt(0); return n <= this.s.length ? this.s : c.repeat(n - this.s.length) + this.s; },
    PADRIGHT: function (a, line) { const n = N(a, 0, 0, line), c = a[1] === undefined || a[1] === null ? ' ' : VB.toStr(a[1]).charAt(0); return n <= this.s.length ? this.s : this.s + c.repeat(n - this.s.length); },
    SPLIT: function (a) {
      const s = this.s;
      if (a[0] === undefined || a[0] === null) return arrOf(s === '' ? [] : s.split(' '));
      const parts = a[0].__arr ? a[0].data.map(VB.toStr) : a[0].__list ? a[0].items.map(VB.toStr) : [VB.toStr(a[0])];
      if (parts.length === 1 && parts[0] === '') return arrOf(s.split(''));
      let r = [s];
      parts.forEach(function (p) { if (p === '') return; const nx = []; r.forEach(function (x) { nx.push.apply(nx, x.split(p)); }); r = nx; });
      return arrOf(r);
    },
    TOCHARARRAY: function () { return arrOf(this.s.split('')); },
    COMPARETO: function (a, line) { return VB.cmp(this.s, a[0], line); },
    EQUALS: function (a, line) { return VB.eq(this.s, a[0], line); },
    TOSTRING: function () { return this.s; },
    CHARS: function (a, line) { const i = N(a, 0, 0, line); if (i < 0 || i >= this.s.length) throw rt(X.Index, '索引超出了字符串的边界。', line); return this.s.charAt(i); }
  };
  function trimChars(v) { if (v === undefined || v === null) return ''; if (v.__arr) return v.data.map(VB.toStr).join(''); return VB.toStr(v); }
  function trim(s, chars, mode) { let a = 0, b = s.length; if (mode & 1) while (a < b && chars.indexOf(s.charAt(a)) >= 0) a++; if (mode & 2) while (b > a && chars.indexOf(s.charAt(b - 1)) >= 0) b--; return s.slice(a, b); }
  lib.stringMember = function (s, n, line) {
    if (n === 'LENGTH') return s.length;
    if (STR[n]) return function (a, ln) { return STR[n].call({ s: s }, a, ln || line); };
    if (n === 'GETTYPE') return { __typeName: 'String' };
    throw rt(X.MissingMember, '“String”没有成员“' + n + '”。', line);
  };
  const PRIM = {
    TOSTRING: function (a, line) { return a.length && a[0] !== undefined && a[0] !== null ? VB.formatValue(this.v, VB.toStr(a[0]), 0, line) : VB.toStr(this.v); },
    COMPARETO: function (a, line) { return VB.cmp(this.v, a[0], line); },
    EQUALS: function (a, line) { return VB.eq(this.v, a[0], line); },
    GETTYPE: function () { return { __typeName: typeof this.v === 'number' ? (Number.isInteger(this.v) ? (this.v >= VB.INT_MIN && this.v <= VB.INT_MAX ? 'Int32' : 'Int64') : 'Double') : 'Boolean' }; }
  };
  lib.primMember = function (v, n, line) {
    if (PRIM[n]) return function (a, ln) { return PRIM[n].call({ v: v }, a, ln || line); };
    throw rt(X.MissingMember, '“' + VB.typeName(v) + '”没有成员“' + n + '”。', line);
  };

  /* ══════════ 序列（数组 / List / Queue / Dictionary 的值…）上的 LINQ 风格方法 ══════════ */
  const seqOf = function (o, line) {
    if (o.__arr) return o.data; if (o.__list || o.__queue || o.__stack) return o.items; if (o.__dict) return Array.from(o.map.values()); if (o.__set) return o.raw ? Array.from(o.raw.values()) : Array.from(o.map.keys());
    throw rt(X.InvalidOp, '“' + VB.typeName(o) + '”不是序列。', line);
  };
  const mkArr = function (items) { return arrOf(items.slice()); };
  const noElem = function (line) { throw rt(X.InvalidOp, '序列不包含任何元素。', line); };
  function seqMethod(it, o, n, line) {                 /* it = 解释器 */
    const items = function () { return seqOf(o, line); };
    const match = function (p, x) { return p ? VB.toBool(it.invokeCallable(p, [x]), line) : true; };
    const sorted = function (a, desc) { const r = items().slice(); r.sort(function (x, y) { const c = VB.cmp(it.invokeCallable(a[0], [x]), it.invokeCallable(a[0], [y]), line); return desc ? -c : c; }); return mkArr(r); };
    const nums = function () { return items().map(function (x) { return VB.toNum(x, line); }); };
    switch (n) {
      case 'SUM': return function () { return nums().reduce(function (a, b) { return a + b; }, 0); };
      case 'AVERAGE': return function () { const a = nums(); if (!a.length) noElem(line); return a.reduce(function (x, y) { return x + y; }, 0) / a.length; };
      case 'MIN': return function () { const a = nums(); if (!a.length) noElem(line); return Math.min.apply(null, a); };
      case 'MAX': return function () { const a = nums(); if (!a.length) noElem(line); return Math.max.apply(null, a); };
      case 'FIRST': return function (a) { const r = items().filter(function (x) { return match(a[0], x); }); if (!r.length) noElem(line); return r[0]; };
      case 'LAST': return function (a) { const r = items().filter(function (x) { return match(a[0], x); }); if (!r.length) noElem(line); return r[r.length - 1]; };
      case 'FIRSTORDEFAULT': return function (a) { const r = items().filter(function (x) { return match(a[0], x); }); return r.length ? r[0] : null; };
      case 'LASTORDEFAULT': return function (a) { const r = items().filter(function (x) { return match(a[0], x); }); return r.length ? r[r.length - 1] : null; };
      case 'ELEMENTAT': return function (a) { const r = items(), i = N(a, 0, -1, line); if (i < 0 || i >= r.length) throw rt(X.ArgRange, '索引超出范围。', line); return r[i]; };
      case 'ELEMENTATORDEFAULT': return function (a) { const r = items(), i = N(a, 0, -1, line); return i < 0 || i >= r.length ? null : r[i]; };
      case 'CONTAINS': return function (a) { return items().some(function (x) { return VB.eq(x, a[0], line); }); };
      case 'DISTINCT': return function () { const r = []; items().forEach(function (x) { if (!r.some(function (y) { return VB.eq(y, x, line); })) r.push(x); }); return mkArr(r); };
      case 'SKIP': return function (a) { return mkArr(items().slice(Math.max(0, N(a, 0, 0, line)))); };
      case 'TAKE': return function (a) { return mkArr(items().slice(0, Math.max(0, N(a, 0, 0, line)))); };
      case 'SKIPWHILE': return function (a) { const r = items(); let i = 0; while (i < r.length && match(a[0], r[i])) i++; return mkArr(r.slice(i)); };
      case 'TAKEWHILE': return function (a) { const r = items(); let i = 0; while (i < r.length && match(a[0], r[i])) i++; return mkArr(r.slice(0, i)); };
      case 'WHERE': return function (a) { return mkArr(items().filter(function (x) { return match(a[0], x); })); };
      case 'SELECT': return function (a) { return mkArr(items().map(function (x, i) { return it.invokeCallable(a[0], [x, i]); })); };
      case 'ORDERBY': return function (a) { return sorted(a, false); };
      case 'ORDERBYDESCENDING': return function (a) { return sorted(a, true); };
      case 'REVERSE': return function () { return mkArr(items().slice().reverse()); };
      case 'TOLIST': return function () { return { __list: true, items: items().slice(), et: null }; };
      case 'TOARRAY': return function () { return mkArr(items()); };
      case 'ANY': return function (a) { return items().some(function (x) { return match(a[0], x); }); };
      case 'ALL': return function (a) { return items().every(function (x) { return match(a[0], x); }); };
      case 'TRUEFORALL': return function (a) { return items().every(function (x) { return match(a[0], x); }); };
      case 'COUNT': return function (a) { return a && a.length && a[0] ? items().filter(function (x) { return match(a[0], x); }).length : items().length; };   /* 带括号时可以有谓词 */
      case 'AGGREGATE': return function (a) { const r = items(); if (a.length >= 2) { let acc = a[0]; r.forEach(function (x) { acc = it.invokeCallable(a[1], [acc, x]); }); return acc; } if (!r.length) noElem(line); let acc = r[0]; r.slice(1).forEach(function (x) { acc = it.invokeCallable(a[0], [acc, x]); }); return acc; };
      case 'CONCAT': return function (a) { return mkArr(items().concat(seqOf(a[0], line))); };
      case 'SEQUENCEEQUAL': return function (a) { const x = items(), y = seqOf(a[0], line); return x.length === y.length && x.every(function (v, i) { return VB.eq(v, y[i], line); }); };
      default: return undefined;
    }
  }
  lib.seqMethod = seqMethod;
  const ARR = {
    GETLENGTH: function (a, line) { return this.o.dims[N(a, 0, 0, line)]; },
    GETUPPERBOUND: function (a, line) { const d = N(a, 0, 0, line), s = this.o; return s.lb[d] + s.dims[d] - 1; },
    GETLOWERBOUND: function (a, line) { return this.o.lb[N(a, 0, 0, line)]; },
    GETVALUE: function (a, line) { const s = this.o; let off = 0; a.forEach(function (x, d) { off = off * s.dims[d] + (VB.toNum(x, line) - s.lb[d]); }); return s.data[off]; },
    SETVALUE: function (a, line) { const s = this.o; let off = 0; for (let d = 1; d < a.length; d++) off = off * s.dims[d - 1] + (VB.toNum(a[d], line) - s.lb[d - 1]); s.data[off] = a[0]; },
    CLONE: function () { const s = this.o, c = lib.makeArray(s.dims.slice(), 0); c.data = s.data.slice(); c.lb = s.lb.slice(); c.et = s.et; return c; },
    COPYTO: function (a, line) { const dst = a[0], st = N(a, 1, 0, line); this.o.data.forEach(function (x, i) { dst.data[st + i] = x; }); },
    TOSTRING: function () { return 'System.' + ((this.o.et && this.o.et.name) || 'Object') + '[]'; }
  };
  lib.arrayMember = function (arr, n, line) {
    if (n === 'LENGTH' || n === 'COUNT') return arr.data.length;
    if (n === 'RANK') return arr.dims.length;
    if (ARR[n]) return function (a, ln) { return ARR[n].call({ o: arr }, a, ln || line); };
    const f = seqMethod(this, arr, n, line);
    if (f !== undefined) return f;
    throw rt(X.MissingMember, '“Array”没有成员“' + n + '”。', line);
  };

  /* ══════════ 集合对象：方法里的 this = { o: 对象, it: 解释器 } ══════════ */
  const rangeErr = function (line) { throw rt(X.ArgRange, '索引超出范围。必须为非负值并且小于集合的大小。', line); };
  const OBJ = {
    /* List / ArrayList */
    ADD: function (a) { const o = this.o; if (o.__list) { o.items.push(a[0]); return null; } if (o.__sb) { o.s += VB.toStr(a[0]); return o; } if (o.__set) { const k = VB.mapKey(a[0]), had = o.map.has(k); lib.dictSet(o, a[0], a[0]); return !had; } if (o.__dict) { const k = VB.mapKey(a[0]); if (o.map.has(k)) throw rt(X.Argument, '该项已被添加。', this.line); lib.dictSet(o, a[0], a[1]); return null; } },
    ADDRANGE: function (a, line) { this.o.items.push.apply(this.o.items, seqOf(a[0], line)); return null; },
    INSERT: function (a, line) { const o = this.o; if (o.__sb) { const i = N(a, 0, 0, line); o.s = o.s.slice(0, i) + VB.toStr(a[1]) + o.s.slice(i); return o; } o.items.splice(N(a, 0, 0, line), 0, a[1]); return null; },
    REMOVE: function (a, line) { const o = this.o; if (o.__dict || o.__set) return o.__dict ? lib.dictDel(o, a[0]) : lib.dictDel(o, a[0]); if (o.__sb) { const i = N(a, 0, 0, line); o.s = o.s.slice(0, i) + o.s.slice(i + (a.length > 1 ? N(a, 1, o.s.length - i, line) : o.s.length - i)); return o; } const i = o.items.findIndex(function (x) { return VB.eq(x, a[0], line); }); if (i < 0) return false; o.items.splice(i, 1); return true; },
    REMOVEAT: function (a, line) { const i = N(a, 0, -1, line); if (i < 0 || i >= this.o.items.length) rangeErr(line); this.o.items.splice(i, 1); return null; },
    REMOVEALL: function (a, line) { const o = this.o, p = a[0]; const keep = o.items.filter(function (x) { return !VB.toBool(this.it.invokeCallable(p, [x]), line); }, this); const n = o.items.length - keep.length; o.items = keep; return n; },
    CLEAR: function () { const o = this.o; if (o.__list || o.__queue || o.__stack) o.items = []; else if (o.__dict || o.__set) { o.map.clear(); if (o.raw) o.raw.clear(); } else if (o.__sb) o.s = ''; return null; },
    CONTAINS: function (a, line) { const o = this.o; if (o.__dict || o.__set) return o.map.has(VB.mapKey(a[0])); if (o.__sb) return o.s.indexOf(VB.toStr(a[0])) >= 0; return o.items.some(function (x) { return VB.eq(x, a[0], line); }); },
    CONTAINSKEY: function (a) { return this.o.map.has(VB.mapKey(a[0])); },
    CONTAINSVALUE: function (a, line) { const v = a[0]; return Array.from(this.o.map.values()).some(function (x) { return VB.eq(x, v, line); }); },
    INDEXOF: function (a, line) { const o = this.o, st = a.length > 1 ? N(a, 1, 0, line) : 0; return o.items.findIndex(function (x, i) { return i >= st && VB.eq(x, a[0], line); }); },
    LASTINDEXOF: function (a, line) { const r = this.o.items; for (let i = r.length - 1; i >= 0; i--) if (VB.eq(r[i], a[0], line)) return i; return -1; },
    SORT: function (a, line) { const o = this.o, p = a[0]; if (p && (p.__lambda || p.__proc || typeof p === 'function')) o.items.sort(function (x, y) { return VB.toNum(this.it.invokeCallable(p, [x, y]), line); }, this); else o.items.sort(function (x, y) { return VB.cmp(x, y, line); }); return null; },
    TOARRAY: function () { return arrOf(this.o.items.slice()); },
    FOREACH: function (a, line) { const p = a[0]; this.o.items.slice().forEach(function (x) { this.it.invokeCallable(p, [x]); }, this); return null; },
    EXISTS: function (a, line) { const p = a[0]; return this.o.items.some(function (x) { return VB.toBool(this.it.invokeCallable(p, [x]), line); }, this); },
    FIND: function (a, line) { const p = a[0], r = this.o.items.find(function (x) { return VB.toBool(this.it.invokeCallable(p, [x]), line); }, this); return r === undefined ? null : r; },
    FINDALL: function (a, line) { const p = a[0]; return { __list: true, items: this.o.items.filter(function (x) { return VB.toBool(this.it.invokeCallable(p, [x]), line); }, this), et: null }; },
    FINDINDEX: function (a, line) { const p = a[0]; return this.o.items.findIndex(function (x) { return VB.toBool(this.it.invokeCallable(p, [x]), line); }, this); },
    ITEM: function (a, line) { const o = this.o, i = N(a, 0, -1, line); if (i < 0 || i >= o.items.length) rangeErr(line); return o.items[i]; },
    /* Dictionary */
    TRYGETVALUE: function (a, line, nodes) { const o = this.o, k = VB.mapKey(a[0]); if (o.map.has(k)) { if (nodes && nodes[1]) this.it.assign(nodes[1].value, o.map.get(k), line); return true; } if (nodes && nodes[1]) this.it.assign(nodes[1].value, VB.defaultOf(o.et && o.et.args[1] ? { name: o.et.args[1].name } : null), line); return false; },
    KEYS: function () { return arrOf(lib.dictKeys(this.o)); },
    VALUES: function () { return arrOf(Array.from(this.o.map.values())); },
    /* StringBuilder */
    APPEND: function (a) { this.o.s += VB.toStr(a[0]); return this.o; },
    APPENDLINE: function (a) { this.o.s += (a.length && a[0] !== undefined && a[0] !== null ? VB.toStr(a[0]) : '') + '\r\n'; return this.o; },
    APPENDFORMAT: function (a, line) { this.o.s += VB.formatString(VB.toStr(a[0]), a.slice(1), line); return this.o; },
    REPLACE: function (a) { this.o.s = this.o.s.split(VB.toStr(a[0])).join(VB.toStr(a[1])); return this.o; },
    TOSTRING: function () { const o = this.o; return o.__sb ? o.s : o.__timespan ? lib.timespanStr(o) : VB.toStr(o); },
    CHARS: function (a, line) { const i = N(a, 0, 0, line); if (i < 0 || i >= this.o.s.length) throw rt(X.Index, '索引超出了字符串的边界。', line); return this.o.s.charAt(i); },
    /* Random */
    NEXT: function (a, line) { const o = this.o; if (!a.length) return Math.floor(o.rnd() * 2147483647); if (a.length === 1) { const m = N(a, 0, 0, line); if (m < 0) throw rt(X.ArgRange, 'minValue 不能大于 maxValue。', line); return Math.floor(o.rnd() * m); } const lo = N(a, 0, 0, line), hi = N(a, 1, 0, line); if (lo > hi) throw rt(X.ArgRange, 'minValue 不能大于 maxValue。', line); return lo + Math.floor(o.rnd() * (hi - lo)); },
    NEXTDOUBLE: function () { return this.o.rnd(); },
    /* Queue / Stack */
    ENQUEUE: function (a) { this.o.items.push(a[0]); return null; },
    DEQUEUE: function (a, line) { const o = this.o; if (!o.items.length) throw rt(X.InvalidOp, '队列为空。', line); return o.items.shift(); },
    PEEK: function (a, line) { const o = this.o; if (!o.items.length) throw rt(X.InvalidOp, o.__stack ? '堆栈为空。' : '队列为空。', line); return o.__stack ? o.items[o.items.length - 1] : o.items[0]; },
    PUSH: function (a) { this.o.items.push(a[0]); return null; },
    POP: function (a, line) { const o = this.o; if (!o.items.length) throw rt(X.InvalidOp, '堆栈为空。', line); return o.items.pop(); },
    /* TimeSpan */
    ADDTS: function (a) { return { __timespan: true, ms: this.o.ms + a[0].ms }; },
    SUBTRACTTS: function (a) { return { __timespan: true, ms: this.o.ms - a[0].ms }; },
    DURATION: function () { return { __timespan: true, ms: Math.abs(this.o.ms) }; },
    NEGATE: function () { return { __timespan: true, ms: -this.o.ms }; }
  };
  lib.timespanStr = function (t) {
    const ms = Math.round(t.ms), sign = ms < 0 ? '-' : '', a = Math.abs(ms);
    const d = Math.floor(a / 86400000), h = Math.floor(a / 3600000) % 24, m = Math.floor(a / 60000) % 60, s = Math.floor(a / 1000) % 60, f = a % 1000;
    return sign + (d ? d + '.' : '') + pad2(h) + ':' + pad2(m) + ':' + pad2(s) + (f ? '.' + String(f).padStart(3, '0') : '');
  };
  lib.objMember = function (o, n, line) {
    const self = this;                                   /* 解释器 */
    if (o.__list || o.__queue || o.__stack) {
      if (n === 'COUNT') return o.items.length;
      if (n === 'REVERSE') return o.__list ? function (a, ln) { if (a && a.length >= 2) { const st = Math.max(0, N(a, 0, 0, ln || line)), cnt = Math.max(0, N(a, 1, 0, ln || line)); o.items = o.items.slice(0, st).concat(o.items.slice(st, st + cnt).reverse(), o.items.slice(st + cnt)); } else o.items.reverse(); return null; } : function () { return arrOf(o.items.slice().reverse()); };
      if (n === 'TRIMEXCESS') return noop;
    }
    if (o.__dict) {
      if (n === 'COUNT') return o.map.size;
      if (n === 'KEYS' || n === 'VALUES') {                 /* Keys / Values 是属性，不加括号；SortedList 的键按大小排好序 */
        let entries = Array.from(o.map.entries());
        if (o.sorted) entries.sort(function (a, b) { return VB.cmp(o.raw && o.raw.has(a[0]) ? o.raw.get(a[0]) : a[0], o.raw && o.raw.has(b[0]) ? o.raw.get(b[0]) : b[0], line); });
        return n === 'KEYS' ? arrOf(entries.map(function (e) { return o.raw && o.raw.has(e[0]) ? o.raw.get(e[0]) : e[0]; })) : arrOf(entries.map(function (e) { return e[1]; }));
      }
      if (n === 'ITEM') return function (a, ln) { const k = VB.mapKey(a[0]); if (!o.map.has(k)) throw rt(X.KeyNotFound, '给定的键不在字典中。', ln || line); return o.map.get(k); };
    }
    if (o.__set && n === 'COUNT') return o.map.size;
    if (o.__sb && n === 'LENGTH') return o.s.length;
    if (o.__sb && n === 'CAPACITY') return Math.max(16, o.s.length);
    if (o.__list && n === 'CAPACITY') return Math.max(16, o.items.length);   /* List(Of T).Capacity：实现细节，给个不小于元素数的数即可 */
    if (o.__timespan) {
      const a = Math.abs(o.ms), sign = o.ms < 0 ? -1 : 1;
      const P = { TOTALDAYS: o.ms / 86400000, TOTALHOURS: o.ms / 3600000, TOTALMINUTES: o.ms / 60000, TOTALSECONDS: o.ms / 1000, TOTALMILLISECONDS: o.ms,
        DAYS: sign * Math.floor(a / 86400000), HOURS: Math.floor(a / 3600000) % 24, MINUTES: Math.floor(a / 60000) % 60, SECONDS: Math.floor(a / 1000) % 60, MILLISECONDS: Math.floor(a) % 1000 };
      if (P[n] !== undefined) return P[n];
    }
    if (n === 'GETTYPE') return { __typeName: o.__list ? 'List' : o.__dict ? 'Dictionary' : o.__sb ? 'StringBuilder' : o.__timespan ? 'TimeSpan' : o.__random ? 'Random' : 'Object' };
    if (n === 'EQUALS') return function (a) { return o === a[0]; };
    if (n === 'GETHASHCODE') return function () { return 0; };
    if (o.__timespan && (n === 'ADD' || n === 'SUBTRACT')) return function (a, ln) { return OBJ[n === 'ADD' ? 'ADDTS' : 'SUBTRACTTS'].call({ o: o }, a, ln || line); };
    if ((o.__list || o.__queue || o.__stack || o.__dict || o.__set) && n !== 'COUNT') { const sm = seqMethod(self, o, n, line); if (sm !== undefined) return sm; }
    if (OBJ[n]) return function (a, ln, nodes) { return OBJ[n].call({ o: o, it: self, line: ln || line }, a, ln || line, nodes); };
    throw rt(X.MissingMember, '“' + VB.typeName(o) + '”没有成员“' + n + '”。', line);
  };
  lib.objSet = function (o, n, v, line) {
    if (o.__sb && n === 'LENGTH') { const len = Math.max(0, Math.trunc(VB.toNum(v, line))); o.s = len <= o.s.length ? o.s.slice(0, len) : o.s + '\0'.repeat(len - o.s.length); return; }
    throw rt(X.MissingMember, '“' + VB.typeName(o) + '”没有可写的成员“' + n + '”。', line);
  };

  /* ══════════ 日期成员 ══════════ */
  const WEEK_ENUM = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const DT = {
    ADDDAYS: function (a, line) { return new Date(this.d.getTime() + VB.toNum(a[0], line) * 86400000); },
    ADDHOURS: function (a, line) { return new Date(this.d.getTime() + VB.toNum(a[0], line) * 3600000); },
    ADDMINUTES: function (a, line) { return new Date(this.d.getTime() + VB.toNum(a[0], line) * 60000); },
    ADDSECONDS: function (a, line) { return new Date(this.d.getTime() + VB.toNum(a[0], line) * 1000); },
    ADDMILLISECONDS: function (a, line) { return new Date(this.d.getTime() + VB.toNum(a[0], line)); },
    ADDMONTHS: function (a, line) { const r = new Date(this.d.getTime()); r.setMonth(r.getMonth() + Math.trunc(VB.toNum(a[0], line))); return r; },
    ADDYEARS: function (a, line) { const r = new Date(this.d.getTime()); r.setFullYear(r.getFullYear() + Math.trunc(VB.toNum(a[0], line))); return r; },
    ADD: function (a) { return new Date(this.d.getTime() + (a[0] && a[0].__timespan ? a[0].ms : 0)); },
    SUBTRACT: function (a, line) { if (a[0] instanceof Date) return VB.timeSpan((this.d.getTime() - a[0].getTime()) / 1000); if (a[0] && a[0].__timespan) return new Date(this.d.getTime() - a[0].ms); throw rt(X.Argument, '参数类型不正确。', line); },
    TOSTRING: function (a, line) { return a.length && a[0] !== undefined && a[0] !== null ? VB.formatValue(this.d, VB.toStr(a[0]), 0, line) : VB.fmtDateTime(this.d); },
    TOSHORTDATESTRING: function () { return this.d.getFullYear() + '/' + (this.d.getMonth() + 1) + '/' + this.d.getDate(); },
    TOLONGDATESTRING: function () { return this.d.getFullYear() + '年' + (this.d.getMonth() + 1) + '月' + this.d.getDate() + '日'; },
    TOSHORTTIMESTRING: function () { return this.d.getHours() + ':' + pad2(this.d.getMinutes()); },
    TOLONGTIMESTRING: function () { return this.d.getHours() + ':' + pad2(this.d.getMinutes()) + ':' + pad2(this.d.getSeconds()); },
    COMPARETO: function (a, line) { return this.d.getTime() - VB.toDate(a[0], line).getTime(); },
    EQUALS: function (a) { return a[0] instanceof Date && a[0].getTime() === this.d.getTime(); },
    TOOADATE: function () { return VB.toOADate(this.d); },
    TOLOCALTIME: function () { return this.d; },
    TOUNIVERSALTIME: function () { return new Date(this.d.getTime() + this.d.getTimezoneOffset() * 60000); },
    ISDAYLIGHTSAVINGTIME: function () { return false; }
  };
  lib.dateMember = function (d, n, line) {
    const P = { YEAR: d.getFullYear(), MONTH: d.getMonth() + 1, DAY: d.getDate(), HOUR: d.getHours(), MINUTE: d.getMinutes(), SECOND: d.getSeconds(), MILLISECOND: d.getMilliseconds(),
      DAYOFWEEK: { __enumv: true, name: WEEK_ENUM[d.getDay()], v: d.getDay(), enumName: 'DayOfWeek' },
      DAYOFYEAR: Math.floor((d.getTime() - new Date(d.getFullYear(), 0, 1).getTime()) / 86400000) + 1, TICKS: (d.getTime() + 62135596800000) * 10000 };
    if (P[n] !== undefined) return P[n];
    if (n === 'DATE') return new Date(d.getFullYear(), d.getMonth(), d.getDate());
    if (n === 'TIMEOFDAY') return VB.timeSpan(d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() + d.getMilliseconds() / 1000);
    if (DT[n]) return function (a, ln) { return DT[n].call({ d: d }, a, ln || line); };
    if (n === 'GETTYPE') return { __typeName: 'DateTime' };
    throw rt(X.MissingMember, '“Date”没有成员“' + n + '”。', line);
  };

  /* ══════════ 类型对象（Math、String、Integer、Convert、DateTime…）与命名空间 ══════════ */
  const G = lib.globalFuncs;
  const g = function (name) { return function (a, line, nodes) { return G[up(name)].call(this, a, line, nodes); }; };
  const S = function (a, i, d) { return i < a.length && a[i] !== undefined && a[i] !== null ? VB.toStr(a[i]) : d; };
  const num = function (a, i, line) { return VB.toNum(a[i], line); };
  const tryParse = function (kind) { return function (a, line, nodes) { let ok = true, v = 0; try { v = VB.parseNum(a[0], kind, line); } catch (e) { ok = false; v = 0; } if (nodes && nodes[1]) this.assign(nodes[1].value, v, line); return ok; }; };
  const TM = lib.typeMembers = {
    CONSOLE: {
      WRITELINE: function (a, line) { return consoleOut(this, a, true, line); }, WRITE: function (a, line) { return consoleOut(this, a, false, line); },
      READLINE: function () { const l = this.io.stdinReadLine ? this.io.stdinReadLine() : null; return l === null || l === undefined ? null : l.replace(/\r?\n$/, ''); },
      READ: function () { return this.readCharCode(); },
      READKEY: function () { const c = this.readChar(); return c === null ? null : { __obj: true, cls: null, f: { KEYCHAR: c, KEY: 0 } }; },
      CLEAR: noop, KEYAVAILABLE: false
    },
    DEBUG: {
      PRINT: function (a, line) { return consoleOut(this, a, true, line); }, WRITE: function (a, line) { return consoleOut(this, a, false, line); },   /* Print/WriteLine 末尾带换行，Write 不带 */
      WRITELINE: function (a, line) { return consoleOut(this, a, true, line); }, ASSERT: noop, WRITEIF: noop
    },
    MATH: {
      PI: Math.PI, E: Math.E, TAU: Math.PI * 2, NEGATIVEINFINITY: -Infinity, POSITIVEINFINITY: Infinity, NAN: NaN,
      ABS: function (a, line) { return Math.abs(num(a, 0, line)); }, SQRT: function (a, line) { return Math.sqrt(num(a, 0, line)); },
      POW: function (a, line) { return Math.pow(num(a, 0, line), num(a, 1, line)); }, EXP: function (a, line) { return Math.exp(num(a, 0, line)); },
      LOG: function (a, line) { return a.length > 1 ? Math.log(num(a, 0, line)) / Math.log(num(a, 1, line)) : Math.log(num(a, 0, line)); }, LOG10: function (a, line) { return Math.log10(num(a, 0, line)); },
      CEILING: function (a, line) { return Math.ceil(num(a, 0, line)); }, FLOOR: function (a, line) { return Math.floor(num(a, 0, line)); }, TRUNCATE: function (a, line) { return Math.trunc(num(a, 0, line)); },
      ROUND: function (a, line) { return G.ROUND.call(this, a, line); },
      MAX: function (a, line) { return Math.max(num(a, 0, line), num(a, 1, line)); }, MIN: function (a, line) { return Math.min(num(a, 0, line), num(a, 1, line)); }, SIGN: function (a, line) { return Math.sign(num(a, 0, line)); },
      SIN: function (a, line) { return Math.sin(num(a, 0, line)); }, COS: function (a, line) { return Math.cos(num(a, 0, line)); }, TAN: function (a, line) { return Math.tan(num(a, 0, line)); },
      ASIN: function (a, line) { return Math.asin(num(a, 0, line)); }, ACOS: function (a, line) { return Math.acos(num(a, 0, line)); }, ATAN: function (a, line) { return Math.atan(num(a, 0, line)); },
      ATAN2: function (a, line) { return Math.atan2(num(a, 0, line), num(a, 1, line)); },
      SINH: function (a, line) { return Math.sinh(num(a, 0, line)); }, COSH: function (a, line) { return Math.cosh(num(a, 0, line)); }, TANH: function (a, line) { return Math.tanh(num(a, 0, line)); }
    },
    STRING: {
      EMPTY: '',
      JOIN: function (a, line) { const sep = a.length > 1 ? S(a, 0, ' ') : ' ', arr = a.length > 1 ? a[1] : a[0]; return VB.seqItems(arr, line).map(VB.toStr).join(sep); },
      FORMAT: function (a, line) { return VB.formatString(S(a, 0, ''), a.slice(1), line); },
      ISNULLOREMPTY: function (a) { return a[0] === null || a[0] === undefined || a[0] === ''; },
      ISNULLORWHITESPACE: function (a) { return a[0] === null || a[0] === undefined || /^\s*$/.test(String(a[0])); },
      COMPARE: function (a, line) { return VB.cmp(S(a, 0, ''), S(a, 1, ''), line); },
      COMPAREORDINAL: function (a, line) { return VB.cmp(String(a[0]), String(a[1]), line); },
      CONCAT: function (a, line) { return a.map(function (x) { return x && (x.__arr || x.__list) ? VB.seqItems(x, line).map(VB.toStr).join('') : VB.toStr(x); }).join(''); }, COPY: function (a) { return String(a[0]); },   /* String.Concat(数组) */
      EQUALS: function (a, line) { return VB.eq(a[0], a[1], line); }
    },
    CHAR: {
      MAXVALUE: '\uffff', MINVALUE: '\0',
      ISDIGIT: function (a) { return /^\d$/.test(String(a[0] == null ? '' : a[0])); }, ISLETTER: function (a) { return /^[A-Za-z]$/.test(String(a[0] == null ? '' : a[0])); },
      ISLETTERORDIGIT: function (a) { return /^[A-Za-z0-9]$/.test(String(a[0] == null ? '' : a[0])); }, ISNUMBER: function (a) { return /^[\dA-Za-z]$/.test(String(a[0] == null ? '' : a[0])); },
      ISWHITESPACE: function (a) { return /^\s$/.test(String(a[0] == null ? '' : a[0])); }, ISUPPER: function (a) { return /^[A-Z]$/.test(String(a[0] == null ? '' : a[0])); }, ISLOWER: function (a) { return /^[a-z]$/.test(String(a[0] == null ? '' : a[0])); },
      ISPUNCTUATION: function (a) { return /^[!-/:-@\[-`{-~]$/.test(String(a[0] == null ? '' : a[0])); },
      TOUPPER: function (a) { return String(a[0]).toUpperCase(); }, TOLOWER: function (a) { return String(a[0]).toLowerCase(); },
      CONVERTFROMUTF32: function (a) { return String.fromCharCode(a[0]); }, CONVERTTOUTF32: function (a) { return String(a[0]).charCodeAt(0); },
      PARSE: function (a) { return String(a[0]).charAt(0); }, GETNUMERICVALUE: function (a) { return parseFloat(a[0]); }
    },
    BOOLEAN: {
      TRUESTRING: 'True', FALSESTRING: 'False', PARSE: function (a, line) { return VB.toBool(S(a, 0, ''), line); },
      TRYPARSE: function (a, line, nodes) { const s = S(a, 0, '').trim(), ok = /^(true|false)$/i.test(s); if (nodes && nodes[1]) this.assign(nodes[1].value, /^true$/i.test(s), line); return ok; }
    },
    DATETIME: {
      NOW: function () { return new Date(); }, TODAY: function () { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }, UTCNOW: function () { return new Date(); },
      MINVALUE: new Date(1, 0, 1), MAXVALUE: new Date(9999, 11, 31),
      DAYSINMONTH: function (a, line) { return new Date(num(a, 0, line), num(a, 1, line), 0).getDate(); },
      ISLEAPYEAR: function (a, line) { const y = num(a, 0, line); return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0; },
      PARSE: function (a, line) { return VB.toDate(a[0], line); },
      TRYPARSE: function (a, line, nodes) { let ok = true, d = null; try { d = VB.toDate(a[0], line); } catch (e) { ok = false; } if (nodes && nodes[1]) this.assign(nodes[1].value, ok ? d : new Date(1, 0, 1), line); return ok; },
      FROMOADATE: function (a, line) { return VB.fromOADate(num(a, 0, line)); }, TOOADATE: function (a, line) { return VB.toOADate(VB.toDate(a[0], line)); }
    },
    TIMESPAN: {
      ZERO: { __timespan: true, ms: 0 }, MAXVALUE: { __timespan: true, ms: 922337203685477 }, MINVALUE: { __timespan: true, ms: -922337203685477 },
      FROMSECONDS: function (a, line) { return { __timespan: true, ms: num(a, 0, line) * 1000 }; }, FROMMINUTES: function (a, line) { return { __timespan: true, ms: num(a, 0, line) * 60000 }; },
      FROMHOURS: function (a, line) { return { __timespan: true, ms: num(a, 0, line) * 3600000 }; }, FROMDAYS: function (a, line) { return { __timespan: true, ms: num(a, 0, line) * 86400000 }; },
      FROMMILLISECONDS: function (a, line) { return { __timespan: true, ms: num(a, 0, line) }; },
      PARSE: function (a) { const p = String(a[0]).split(':'); return { __timespan: true, ms: (parseFloat(p[0]) * 3600 + parseFloat(p[1]) * 60 + parseFloat(p[2])) * 1000 }; }
    },
    CONVERT: {
      TOINT32: function (a, line) { return typeof a[0] === 'string' ? VB.parseNum(a[0], 'INTEGER', line) : VB.toInt(a[0], 'INTEGER', line); },
      TOINT64: function (a, line) { return typeof a[0] === 'string' ? VB.parseNum(a[0], 'LONG', line) : VB.toInt(a[0], 'LONG', line); },
      TODOUBLE: function (a, line) { return typeof a[0] === 'string' ? VB.parseNum(a[0], 'DOUBLE', line) : num(a, 0, line); },
      TOSINGLE: function (a, line) { return typeof a[0] === 'string' ? VB.parseNum(a[0], 'SINGLE', line) : num(a, 0, line); },
      TODECIMAL: function (a, line) { return typeof a[0] === 'string' ? VB.parseNum(a[0], 'DECIMAL', line) : num(a, 0, line); },
      TOBYTE: function (a, line) { return typeof a[0] === 'string' ? VB.parseNum(a[0], 'BYTE', line) : VB.toInt(a[0], 'BYTE', line); },
      TOSBYTE: function (a, line) { return VB.toInt(a[0], 'SBYTE', line); }, TOINT16: function (a, line) { return VB.toInt(a[0], 'SHORT', line); }, TOUINT32: function (a, line) { return VB.toInt(a[0], 'UINTEGER', line); },
      TOBOOLEAN: function (a, line) { return VB.toBool(a[0], line); }, TOCHAR: function (a, line) { return VB.cast(a[0], { name: 'Char', args: [], arr: 0 }, this, false, line); },
      TODATETIME: function (a, line) { return VB.toDate(a[0], line); },
      TOSTRING: function (a, line) { return a.length > 1 ? Math.trunc(num(a, 0, line)).toString(Math.trunc(num(a, 1, line))) : VB.toStr(a[0]); },
      CHARTOINT32: function (a) { return String(a[0]).charCodeAt(0); }
    },
    ARRAY: {
      INDEXOF: function (a, line) { const arr = a[0], items = arr.__arr ? arr.data : arr.items, st = a.length > 2 ? Math.trunc(num(a, 2, line)) : 0; for (let i = st; i < items.length; i++) if (VB.eq(items[i], a[1], line)) return i; return -1; },
      LASTINDEXOF: function (a, line) { const arr = a[0], items = arr.__arr ? arr.data : arr.items; for (let i = items.length - 1; i >= 0; i--) if (VB.eq(items[i], a[1], line)) return i; return -1; },
      REVERSE: function (a) { (a[0].__arr ? a[0].data : a[0].items).reverse(); return null; },
      SORT: function (a, line) { (a[0].__arr ? a[0].data : a[0].items).sort(function (x, y) { return VB.cmp(x, y, line); }); return null; },
      CLEAR: function (a, line) { const arr = a[0], items = arr.__arr ? arr.data : arr.items, st = Math.trunc(num(a, 1, line)), n = Math.trunc(num(a, 2, line)); for (let i = st; i < st + n && i < items.length; i++) items[i] = VB.defaultOf(arr.et); return null; },
      COPY: function (a, line) { const s = a[0], d = a[1], n = Math.trunc(num(a, 2, line)), si = s.__arr ? s.data : s.items, di = d.__arr ? d.data : d.items; for (let i = 0; i < n && i < si.length && i < di.length; i++) di[i] = si[i]; return null; },
      EXISTS: function (a, line) { const p = a[1]; return (a[0].__arr ? a[0].data : a[0].items).some(function (x) { return VB.toBool(this.invokeCallable(p, [x]), line); }, this); },
      FINDALL: function (a, line) { const p = a[1], src = a[0].__arr ? a[0].data : a[0].items; return arrOf(src.filter(function (x) { return VB.toBool(this.invokeCallable(p, [x]), line); }, this)); },
      FIND: function (a, line) { const p = a[1], src = a[0].__arr ? a[0].data : a[0].items; const r = src.find(function (x) { return VB.toBool(this.invokeCallable(p, [x]), line); }, this); return r === undefined ? null : r; },
      FINDINDEX: function (a, line) { const p = a[1], src = a[0].__arr ? a[0].data : a[0].items; return src.findIndex(function (x) { return VB.toBool(this.invokeCallable(p, [x]), line); }, this); },
      TRUEFORALL: function (a, line) { const p = a[1], src = a[0].__arr ? a[0].data : a[0].items; return src.every(function (x) { return VB.toBool(this.invokeCallable(p, [x]), line); }, this); },
      FOREACH: function (a, line) { const p = a[1], o = a[0], src = (o.__arr ? o.data : o.items).slice(); src.forEach(function (x) { this.invokeCallable(p, [x]); }, this); return null; },
      CONVERTALL: function (a, line) { const p = a[1], src = a[0].__arr ? a[0].data : a[0].items; return arrOf(src.map(function (x) { return this.invokeCallable(p, [x]); }, this)); },
    },
    ENUM: {
      PARSE: function (a, line) { const t = a[0], m = t && t.__enum && t.members[up(String(a[1]))]; if (!m) throw rt(X.Argument, '未找到请求的值。', line); return m; },
      GETNAMES: function (a) { return a[0] && a[0].__enum ? arrOf(a[0].list.slice()) : arrOf([]); },
      GETVALUES: function (a) { const t = a[0]; return t && t.__enum ? arrOf(t.list.map(function (k) { return t.members[up(k)]; })) : arrOf([]); },
      ISDEFINED: function (a, line) { const t = a[0]; if (!t || !t.__enum) return false; return t.list.some(function (k) { return up(k) === up(String(a[1])) || t.members[up(k)].v === num(a, 1, line); }); }
    },
    OBJECT: { EQUALS: function (a, line) { return VB.eq(a[0], a[1], line); }, REFERENCEEQUALS: function (a) { return a[0] === a[1]; } }
  };
  const RANGES = { BYTE: [0, 255], SBYTE: [-128, 127], SHORT: [-32768, 32767], USHORT: [0, 65535], INTEGER: [VB.INT_MIN, VB.INT_MAX], UINTEGER: [0, 4294967295], LONG: [-VB.LONG_MAX, VB.LONG_MAX], ULONG: [0, VB.LONG_MAX * 2] };
  [['INTEGER', 'INTEGER'], ['INT32', 'INTEGER'], ['LONG', 'LONG'], ['INT64', 'LONG'], ['SHORT', 'SHORT'], ['INT16', 'SHORT'], ['BYTE', 'BYTE'], ['SBYTE', 'SBYTE'], ['USHORT', 'USHORT'], ['UINT16', 'USHORT'], ['UINTEGER', 'UINTEGER'], ['UINT32', 'UINTEGER'], ['ULONG', 'ULONG'], ['UINT64', 'ULONG']].forEach(function (p) {
    TM[p[0]] = { MAXVALUE: RANGES[p[1]][1], MINVALUE: RANGES[p[1]][0], PARSE: function (a, line) { return VB.parseNum(a[0], p[1], line); }, TRYPARSE: tryParse(p[1]) };
  });
  ['DOUBLE', 'SINGLE', 'DECIMAL'].forEach(function (n) {
    TM[n] = { MAXVALUE: 1.7976931348623157e308, MINVALUE: -1.7976931348623157e308, EPSILON: 5e-324, NAN: NaN, POSITIVEINFINITY: Infinity, NEGATIVEINFINITY: -Infinity, NEGATIVEZERO: 0,
      PARSE: function (a, line) { return VB.parseNum(a[0], n, line); }, TRYPARSE: tryParse(n) };
  });
  /* Microsoft.VisualBasic 命名空间里的函数都指向同一批实现 */
  const alias = function (pairs) { const o = {}; Object.keys(pairs).forEach(function (k) { o[k] = g(pairs[k]); }); return o; };
  TM.VBSTRINGS = alias({ LEFT: 'Left', RIGHT: 'Right', MID: 'Mid', LEN: 'Len', LCASE: 'LCase', UCASE: 'UCase', TRIM: 'Trim', LTRIM: 'LTrim', RTRIM: 'RTrim', INSTR: 'InStr', INSTRREV: 'InStrRev', REPLACE: 'Replace', SPLIT: 'Split', JOIN: 'Join', STRREVERSE: 'StrReverse', SPACE: 'Space', STRDUP: 'StrDup', ASC: 'Asc', CHR: 'Chr', CHRW: 'ChrW', FORMAT: 'Format', STR: 'Str', VAL: 'Val', HEX: 'Hex', OCT: 'Oct', STRCOMP: 'StrComp' });
  TM.VBDATEANDTIME = alias({ NOW: 'Now', TODAY: 'Today', TIMER: 'Timer', DATEADD: 'DateAdd', DATEDIFF: 'DateDiff', DATEPART: 'DatePart', YEAR: 'Year', MONTH: 'Month', DAY: 'Day', HOUR: 'Hour', MINUTE: 'Minute', SECOND: 'Second', WEEKDAY: 'Weekday', DATESERIAL: 'DateSerial', TIMESERIAL: 'TimeSerial', DATEVALUE: 'DateValue', TIMEVALUE: 'TimeValue' });
  TM.VBDATEANDTIME.TIMEOFDAY = function () { const d = new Date(); return VB.timeSpan(d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()); };
  TM.VBINTERACTION = alias({ MSGBOX: 'MsgBox', INPUTBOX: 'InputBox', IIF: 'IIf', CHOOSE: 'Choose', SWITCH: 'Switch', ARRAY: 'Array', APPACTIVATE: 'AppActivate', SHELL: 'Shell', ENVIRON: 'Environ', COMMAND: 'Command', BEEP: 'Beep', CREATEOBJECT: 'CreateObject' });
  TM.VBCONVERSION = alias({ CBOOL: 'CBool', CBYTE: 'CByte', CINT: 'CInt', CLNG: 'CLng', CDBL: 'CDbl', CSNG: 'CSng', CDEC: 'CDec', CSTR: 'CStr', CDATE: 'CDate', COBJ: 'CObj', CCHAR: 'CChar', VAL: 'Val', STR: 'Str', HEX: 'Hex', OCT: 'Oct', FIX: 'Fix', INT: 'Int' });
  TM.VBINFORMATION = alias({ ISARRAY: 'IsArray', ISDATE: 'IsDate', ISNOTHING: 'IsNothing', ISNUMERIC: 'IsNumeric', TYPENAME: 'TypeName', VARTYPE: 'VarType', LBOUND: 'LBound', UBOUND: 'UBound', ISERROR: 'IsError', ISEMPTY: 'IsEmpty', ISDBNULL: 'IsDBNull', ISREFERENCE: 'IsReference', QBCOLOR: 'QBColor', RGB: 'RGB' });
  lib.typeMember = function (typeName, n, line) {
    const t = TM[up(typeName)];
    if (t && t[n] !== undefined) return t[n];
    if (n === 'NAME') return typeName;                /* (5).GetType().Name → “Int32” */
    throw rt(X.MissingMember, '“' + typeName + '”没有成员“' + n + '”。', line);
  };
  const names = lib.names = Object.create(null);
  const T = function (typeName) { return { __typeName: typeName }; };
  ['Math', 'Console', 'Debug', 'String', 'Integer', 'Int32', 'Long', 'Int64', 'Short', 'Int16', 'Byte', 'SByte', 'UShort', 'UInt16', 'UInteger', 'UInt32', 'ULong', 'UInt64', 'Char', 'Boolean', 'Double', 'Single', 'Decimal', 'Convert', 'Array', 'Enum', 'Object'].forEach(function (n) { names[up(n)] = T(n); });
  names.DATE = T('DateTime'); names.DATETIME = T('DateTime'); names.TIMESPAN = T('TimeSpan');
  names.MIDPOINTROUNDING = T('MidpointRounding'); TM.MIDPOINTROUNDING = { TOEVEN: 0, AWAYFROMZERO: 1 };
  names.SYSTEM = { __ns: 'System' }; names.MICROSOFT = { __ns: 'Microsoft' }; names['MICROSOFT.VISUALBASIC'] = { __ns: 'Microsoft.VisualBasic' };
  names['SYSTEM.MATH'] = T('Math'); names['SYSTEM.CONSOLE'] = T('Console'); names['SYSTEM.STRING'] = T('String'); names['SYSTEM.CONVERT'] = T('Convert'); names['SYSTEM.DATETIME'] = T('DateTime'); names['SYSTEM.ARRAY'] = T('Array'); names['SYSTEM.OBJECT'] = T('Object');
  names['MICROSOFT.VISUALBASIC.STRINGS'] = T('VBStrings'); names['MICROSOFT.VISUALBASIC.DATEANDTIME'] = T('VBDateAndTime'); names['MICROSOFT.VISUALBASIC.INTERACTION'] = T('VBInteraction'); names['MICROSOFT.VISUALBASIC.CONVERSION'] = T('VBConversion'); names['MICROSOFT.VISUALBASIC.INFORMATION'] = T('VBInformation');
  names.CONSTANTS = names['MICROSOFT.VISUALBASIC.CONSTANTS'] = names['MICROSOFT.VISUALBASIC.CONSTANTS'] || T('VBConstants');
  /* Microsoft.VisualBasic.DateInterval 枚举（DateDiff(DateInterval.Day, …)） */
  (function () {
    const e = { __enum: true, name: 'DateInterval', members: Object.create(null), list: [] };
    [['Sunday', 1], ['Monday', 2], ['Tuesday', 3], ['Wednesday', 4], ['Thursday', 5], ['Friday', 6], ['Saturday', 7], ['Day', 8], ['WeekOfYear', 16], ['Weekday', 17], ['Hour', 32], ['Minute', 64], ['Second', 128], ['Quarter', 256], ['Month', 2], ['Year', 4]].forEach(function (p) { e.members[p[0].toUpperCase()] = { __enumv: true, name: p[0], v: p[1], enumName: 'DateInterval' }; e.list.push(p[0]); });
    names.DATEINTERVAL = e; names['MICROSOFT.VISUALBASIC.DATEINTERVAL'] = e;
  })();
  lib.nsMember = function (ns, n, line) {
    const full = ns.__ns + '.' + n;
    if (names[up(full)]) return names[up(full)];
    throw VB.notSupported('命名空间「' + full + '」', line);
  };

  /* ══════════ 构造函数 ══════════ */
  const ctors = lib.ctors = Object.create(null);
  const ctor = function (list, f) { list.forEach(function (n) { ctors[up(n)] = f; }); };
  ctor(['List', 'System.Collections.Generic.List'], function (args, line, type) { const o = { __list: true, items: [], et: type && type.args[0] ? { name: type.args[0].name } : null }; if (args.length && args[0] && (args[0].__arr || args[0].__list)) o.items = seqOf(args[0], line); return o; });
  ctor(['ArrayList', 'System.Collections.ArrayList'], function (args, line) { return { __list: true, items: args.length && args[0] && (args[0].__arr || args[0].__list) ? seqOf(args[0], line) : [], et: null }; });
  ctor(['Queue', 'System.Collections.Generic.Queue'], function (args, line) { return { __queue: true, items: args.length && args[0] && (args[0].__arr || args[0].__list || args[0].__queue) ? seqOf(args[0], line) : [] }; });
  ctor(['Stack', 'System.Collections.Generic.Stack'], function (args, line) { return { __stack: true, items: args.length && args[0] && (args[0].__arr || args[0].__list) ? seqOf(args[0], line) : [] }; });
  ctor(['Dictionary', 'System.Collections.Generic.Dictionary', 'Hashtable', 'System.Collections.Hashtable'], function (args, line, type) { return { __dict: true, map: new Map(), et: type || null }; });
  ctor(['SortedList', 'System.Collections.Generic.SortedList'], function (args, line, type) { return { __dict: true, map: new Map(), et: type || null, sorted: true }; });
  ctor(['HashSet', 'System.Collections.Generic.HashSet'], function () { return { __set: true, map: new Map() }; });
  ctor(['StringBuilder', 'System.Text.StringBuilder'], function (args) { return { __sb: true, s: args.length && typeof args[0] === 'string' ? args[0] : '' }; });
  ctor(['Random', 'System.Random'], function (args, line) {
    let seed = args.length && args[0] !== undefined && args[0] !== null ? (VB.toNum(args[0], line) >>> 0) : ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0);
    const o = { __random: true };                                   /* mulberry32：种子确定时结果可复现，和 Random(seed) 的用途一致 */
    o.rnd = function () { seed = (seed + 0x6D2B79F5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    return o;
  });
  ctor(['String'], function (args, line) { return args.length === 2 ? VB.toStr(args[0]).charAt(0).repeat(Math.max(0, Math.trunc(num(args, 1, line)))) : ''; });
  ctor(['TimeSpan', 'System.TimeSpan'], function (args, line) {
    if (args.length === 1) return { __timespan: true, ms: num(args, 0, line) / 10000 };
    if (args.length >= 3) return { __timespan: true, ms: (num(args, 0, line) * 3600 + num(args, 1, line) * 60 + num(args, 2, line)) * 1000 + (args.length > 3 ? num(args, 3, line) : 0) };
    return { __timespan: true, ms: 0 };
  });
  ctor(['DateTime', 'Date', 'System.DateTime'], function (args, line) {
    if (!args.length) return new Date(1, 0, 1);
    if (args.length === 1) { return typeof args[0] === 'string' ? VB.toDate(args[0], line) : VB.fromOADate(num(args, 0, line)); }
    return new Date(num(args, 0, line), num(args, 1, line) - 1, num(args, 2, line), args[3] != null ? num(args, 3, line) : 0, args[4] != null ? num(args, 4, line) : 0, args[5] != null ? num(args, 5, line) : 0);
  });
  const EXCS = ['Exception', 'ApplicationException', 'ArgumentException', 'ArgumentNullException', 'ArgumentOutOfRangeException', 'InvalidOperationException', 'NotImplementedException', 'FormatException', 'TimeoutException', 'NotSupportedException', 'OverflowException', 'ArithmeticException', 'IndexOutOfRangeException', 'InvalidCastException', 'NullReferenceException', 'DivideByZeroException', 'StackOverflowException', 'OutOfMemoryException', 'SystemException', 'KeyNotFoundException', 'RankException', 'MissingMemberException', 'IOException', 'FileNotFoundException', 'UnauthorizedAccessException'];
  ctor(EXCS.concat(EXCS.map(function (n) { return 'System.' + n; })), function (args, line, type) {
    const shortName = type.name.split('.').pop(), full = 'System.' + shortName;
    /* .NET 的约定：ArgumentOutOfRangeException(参数名, 消息) / ArgumentNullException(参数名) / ArgumentException(消息, 参数名) */
    let msg = args.length && args[0] !== undefined && args[0] !== null ? VB.toStr(args[0]) : '引发类型“' + full + '”的异常。', param = null, inner = args[1] || null;
    if (shortName === 'ArgumentOutOfRangeException' && args.length >= 2) { msg = VB.toStr(args[1]); param = VB.toStr(args[0]); }
    else if (shortName === 'ArgumentNullException' && args.length >= 1) { msg = '值不能为 null。' + (args.length >= 2 ? '\n' + VB.toStr(args[1]) : '') + (args[0] ? '\n参数名: ' + VB.toStr(args[0]) : ''); param = args[0] == null ? null : VB.toStr(args[0]); }
    else if (shortName === 'ArgumentException' && args.length >= 2) { param = VB.toStr(args[1]); }
    const e = rt(full, msg, line);
    return { __obj: true, cls: null, exc: e, typeName: full, f: { MESSAGE: e.message, INNEREXCEPTION: inner, PARAMNAME: param } };
  });
})();
