'use strict';
/* HTML速跑 · VB 解释器 ④ 标准库（一）：类型转换、运算符语义、格式化、VB 内置函数
   （对象/集合/字符串方法/命名空间在 vb-4b-objects.js） */
window.VB = window.VB || {};
(function () {
  const X = VB.X, rt = VB.rt, up = function (s) { return String(s).toUpperCase(); };
  const lib = VB.lib = VB.lib || {};
  VB.lib.makeArray = function (sizes, line) {
    let total = 1; for (let i = 0; i < sizes.length; i++) { if (!(sizes[i] >= 0)) sizes[i] = 0; total *= sizes[i]; }
    if (total > 5e7) throw rt(X.Overflow, '数组太大。', line);
    return { __arr: true, dims: sizes.slice(), lb: sizes.map(function () { return 0; }), data: new Array(total).fill(null), et: null };
  };
  const un = function (v) { return v && v.__enumv ? v.v : v; };                 /* 枚举成员当数字用 */

  /* ── 数值/字符串转换 ── */
  const roundEven = function (x) { const r = Math.round(x); return (Math.abs(x - Math.trunc(x)) === 0.5 && r % 2 !== 0) ? r - 1 : r; };
  VB.roundEven = roundEven;
  VB.numStr = function (n) {
    if (n === Infinity) return '∞'; if (n === -Infinity) return '-∞'; if (isNaN(n)) return 'NaN';
    if (Object.is(n, -0)) return '0';
    if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
    return String(n).replace(/e([+-])(\d)$/, 'E$10$2').replace(/e/, 'E');
  };
  VB.toNum = function (v, line) {
    if (typeof v === 'number') return v;
    if (typeof v === 'boolean') return v ? -1 : 0;
    if (v === null || v === undefined) return 0;
    if (typeof v === 'string') {
      const s = v.trim();
      if (s === '') throw rt(X.Cast, '从字符串“”到类型“Double”的强制转换无效。', line);
      if (/^&H[0-9A-F]+$/i.test(s)) return parseInt(s.slice(2), 16);
      if (/^&O[0-7]+$/i.test(s)) return parseInt(s.slice(2), 8);
      if (/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(s)) return parseFloat(s);
      if (/^[-+]?(Infinity|∞)$/i.test(s)) return /^-/.test(s) ? -Infinity : Infinity;
      if (/^[-+]?(\d{4}[-\/.]\d{1,2}[-\/.]\d{1,2}|\d{1,2}[-\/.]\d{1,2}[-\/.]\d{2,4})([ T]\d{1,2}:\d{1,2}(:\d{1,2})?)?/.test(s)) { const d = new Date(s.replace(/\./g, '/')); if (!isNaN(d)) return VB.toOADate(d); }
      throw rt(X.Cast, '从字符串“' + trunc(v, 40) + '”到类型“Double”的强制转换无效。', line);
    }
    if (v instanceof Date) return VB.toOADate(v);
    if (v.__enumv) return v.v;
    if (v.__char) return v.v.charCodeAt(0);
    throw rt(X.InvalidOp, '无法把“' + VB.typeName(v) + '”转换成数字。', line);
  };
  VB.toStr = function (v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'boolean') return v ? 'True' : 'False';
    if (typeof v === 'number') return VB.numStr(v);
    if (typeof v === 'string') return v;
    if (v instanceof Date) return VB.fmtDateTime(v);
    if (v.__enumv) return v.name;
    if (v.__sb) return v.s;
    if (v.__exc) return (v.__exc.vbType || X.Exception) + ': ' + v.__exc.message;
    if (v.__obj) return v.cls ? v.cls.name : 'System.Object';
    if (v.__arr) return 'System.' + ((v.et && v.et.name) || 'Object') + '[]';
    if (v.__list) return 'System.Collections.Generic.List`1[' + ((v.et && v.et.name) || 'T') + ']';
    if (v.__dict) return 'System.Collections.Generic.Dictionary`2[' + ((v.et && v.et.args[0]) || 'K') + ',' + ((v.et && v.et.args[1]) || 'V') + ']';
    if (v.__char) return v.v;
    if (v.__timespan && lib.timespanStr) return lib.timespanStr(v);
    return VB.typeName(v);
  };
  VB.toBool = function (v, line) {
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number') return v !== 0;
    if (v === null || v === undefined) return false;
    if (typeof v === 'string') { const s = v.trim(); if (/^true$/i.test(s)) return true; if (/^false$/i.test(s)) return false; if (s === '') return false; return VB.toNum(v, line) !== 0; }
    if (v.__enumv) return v.v !== 0;
    throw rt(X.Cast, '无法把“' + VB.typeName(v) + '”转换成 Boolean。', line);
  };
  const OA0 = new Date(1899, 11, 30).getTime();
  VB.toOADate = function (d) { return (d.getTime() - OA0) / 86400000; };
  VB.fromOADate = function (n) { return new Date(OA0 + n * 86400000); };
  VB.toDate = function (v, line) {
    if (v === null || v === undefined) return null;
    if (v instanceof Date) return v;
    if (typeof v === 'number') return VB.fromOADate(v);
    if (typeof v === 'string') {
      if (v.trim() === '') throw rt(X.Cast, '从字符串“”到类型“Date”的强制转换无效。', line);
      const d = new Date(v.trim().replace(/\./g, '/'));
      if (isNaN(d)) throw rt(X.Cast, '从字符串“' + trunc(v, 40) + '”到类型“Date”的强制转换无效。', line);
      return d;
    }
    throw rt(X.Cast, '无法把“' + VB.typeName(v) + '”转换成 Date。', line);
  };
  VB.typeName = function (v) {
    if (v === null || v === undefined) return 'Nothing';
    if (typeof v === 'number') return Number.isInteger(v) ? (v >= VB.INT_MIN && v <= VB.INT_MAX ? 'Integer' : 'Long') : 'Double';
    if (typeof v === 'string') return 'String';
    if (typeof v === 'boolean') return 'Boolean';
    if (v instanceof Date) return 'Date';
    if (v.__arr) return (v.et ? v.et.name : 'Object') + '()';
    if (v.__obj) return v.cls ? v.cls.name : v.exc ? 'Exception' : 'Object';
    if (v.__enumv) return v.enumName;
    if (v.__list) return 'List';
    if (v.__dict) return 'Dictionary';
    if (v.__sb) return 'StringBuilder';
    if (v.__lambda || v.__proc) return 'Delegate';
    return 'Object';
  };
  VB.mapKey = function (k) { if (k !== null && typeof k === 'object') return k; return (typeof k).charAt(0) + ':' + String(k); };
  /* Dictionary：map 用规范化键存值，raw 另存原始键（Keys / For Each 要把原键还给程序） */
  lib.dictSet = function (o, k, v) { const kk = VB.mapKey(k); if (!o.raw) o.raw = new Map(); if (!o.map.has(kk)) o.raw.set(kk, k); o.map.set(kk, v); };
  lib.dictDel = function (o, k) { const kk = VB.mapKey(k); const had = o.map.delete(kk); if (o.raw) o.raw.delete(kk); return had; };
  lib.dictKeys = function (o) { return o.raw ? Array.from(o.raw.values()) : []; };
  /* Dictionary 的 For Each：每一项是 KeyValuePair（.Key / .Value） */
  lib.dictEntries = function (o) {
    const out = [];
    o.map.forEach(function (v, k) { out.push({ __kvp: true, key: o.raw ? o.raw.get(k) : k, value: v }); });
    return out;
  };
  VB.seqItems = lib.seqItems = function (v, line) {   /* For Each 用：把数组/列表/字典/字符串…变成 JS 数组 */
    if (v === null || v === undefined) throw rt(X.NullRef, '未将对象引用设置到对象的实例。', line);
    if (v.__arr) return v.data.slice();
    if (v.__list) return v.items.slice();
    if (v.__dict) return lib.dictKeys(v);
    if (v.__queue || v.__stack) return v.items.slice();
    if (v.__set) return v.raw ? Array.from(v.raw.values()) : Array.from(v.map.keys());   /* HashSet：raw 里存的是原始值 */
    if (typeof v === 'string') return v.split('');
    return null;
  };
  VB.seqAdd = lib.seqAdd = function (obj, item, line) {
    if (obj && obj.__list) { obj.items.push(item); return; }
    if (obj && obj.__arr) { obj.data.push(item); obj.dims[0] = obj.data.length; return; }
    if (obj && obj.__sb) { obj.s += VB.toStr(item); return; }
    throw rt(X.InvalidOp, '不能向“' + VB.typeName(obj) + '”添加元素。', line);
  };
  VB.toArrayObj = function (items) { const a = lib.makeArray([items.length], 0); a.data = items; return a; };
  function trunc(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '…' : s; }

  /* 整数转换：四舍六入五成双（VB 的 CInt(2.5) = 2、CInt(3.5) = 4），越界抛 Overflow */
  const INT_RANGES = { BYTE: [0, 255], SBYTE: [-128, 127], SHORT: [-32768, 32767], USHORT: [0, 65535], INTEGER: [VB.INT_MIN, VB.INT_MAX], UINTEGER: [0, 4294967295], LONG: [-VB.LONG_MAX, VB.LONG_MAX], ULONG: [0, VB.LONG_MAX * 2] };
  VB.toInt = function (v, kind, line) {
    const x = roundEven(VB.toNum(v, line)), r = INT_RANGES[kind] || INT_RANGES.INTEGER;
    if (x < r[0] || x > r[1]) throw rt(X.Overflow, '算术运算导致溢出。', line);
    return x;
  };
  /* Integer.Parse / Double.Parse：字符串必须整个是数字，否则 FormatException */
  VB.parseNum = function (v, kind, line) {
    if (v === null || v === undefined) throw rt(X.ArgumentNull, '值不能为 null。', line);
    const s = VB.toStr(v).trim();
    if (INT_RANGES[kind]) {                             /* Integer.Parse("12.5") 是格式错误：整数类型的字符串必须整个是整数（和 .NET 一样不接受小数/指数） */
      if (!/^[-+]?\d+$/.test(s)) throw rt(X.Format, '输入字符串的格式不正确。', line);
      const x = parseFloat(s);
      if (x < INT_RANGES[kind][0] || x > INT_RANGES[kind][1]) throw rt(X.Overflow, '值对于 Integer 太大或太小。', line);
      return x;
    }
    if (s === '' || !/^[-+]?(Infinity|∞|\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(s)) throw rt(X.Format, '输入字符串的格式不正确。', line);
    return parseFloat(s);
  };
  VB.cast = function (x, type, interp, tryCast, line) {
    const n = up(type.name);
    const user = interp.types[n];
    if (user && user.__cls) {
      if (x === null || x === undefined) return null;
      if (x.__obj && (function () { for (let c = x.cls; c; c = interp.clsOf(c.baseName)) if (up(c.name) === n) return true; return false; })()) return x;
      if (tryCast) return null;
      throw rt(X.Cast, '无法将类型“' + VB.typeName(x) + '”的对象强制转换为类型“' + type.name + '”。', line);
    }
    const K = {
      INTEGER: 'INTEGER', INT32: 'INTEGER', SHORT: 'SHORT', INT16: 'SHORT', BYTE: 'BYTE', SBYTE: 'SBYTE', LONG: 'LONG', INT64: 'LONG',
      UINTEGER: 'UINTEGER', UINT32: 'UINTEGER', USHORT: 'USHORT', ULONG: 'ULONG'
    };
    if (type.arr) {                                    /* CType(x, Integer())：数组/列表之间的转换是引用转换，不动元素 */
      if (x === null || x === undefined) return null;
      if (x.__list) return VB.toArrayObj(x.items.slice());
      if (x.__arr) return x;
      throw rt(X.InvalidCast, '无法将类型“' + VB.typeName(x) + '”转换为数组类型“' + type.name + '()”。', line);
    }
    if (K[n]) return VB.toInt(x, K[n], line);
    if (n === 'DOUBLE' || n === 'SINGLE' || n === 'DECIMAL') return VB.toNum(x, line);
    if (n === 'BOOLEAN') return VB.toBool(x, line);
    if (n === 'STRING') return VB.toStr(x);
    if (n === 'CHAR') { if (x === null) return '\0'; if (typeof x === 'number') return String.fromCharCode(x); const s = VB.toStr(x); return s ? s.charAt(0) : '\0'; }
    if (n === 'DATE' || n === 'DATETIME') return VB.toDate(x, line);
    if (n === 'OBJECT') return x === undefined ? null : x;
    if (tryCast) return null;
    throw rt(X.Cast, '无法转换到类型“' + type.name + '”。', line);
  };

  /* ── 比较 / 运算 ── */
  VB.cmp = function (a, b, line) {
    a = un(a); b = un(b);
    if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0;
    if (typeof a === 'boolean' || typeof b === 'boolean') { if (typeof a !== 'boolean' || typeof b !== 'boolean') throw rt(X.InvalidOp, '运算符没有为类型“' + VB.typeName(a) + '”和“' + VB.typeName(b) + '”定义。', line); return (a ? 1 : 0) - (b ? 1 : 0); }
    if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
    a = VB.toNum(a, line); b = VB.toNum(b, line);
    return a < b ? -1 : a > b ? 1 : 0;
  };
  VB.eq = function (a, b, line) {
    if ((a === null || a === undefined) && (b === null || b === undefined)) return true;
    if (a === null || a === undefined || b === null || b === undefined) return false;
    a = un(a); b = un(b);
    if (typeof a === 'object' || typeof b === 'object') {
      if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
      if (a && b && a.__obj && b.__obj && a.cls && b.cls && up(a.cls.kind) === 'STRUCTURE' && up(b.cls.kind) === 'STRUCTURE') {   /* 结构体按字段逐个比较（值语义） */
        const keys = Object.keys(a.f); if (keys.length !== Object.keys(b.f).length) return false;
        return keys.every(function (k) { return b.f[k] !== undefined && VB.eq(a.f[k], b.f[k], line); });
      }
      return a === b;                                   /* 引用类型（List/对象/数组…）按引用比较，和 .NET 的默认相等一致 */
    }
    return VB.cmp(a, b, line) === 0;
  };
  VB.binop = function (op, a, b, line) {
    if (op === '&') return VB.toStr(a) + VB.toStr(b);   /* 字符串连接：枚举值要打印名字，所以先把 & 处理掉 */
    a = un(a); b = un(b);
    const isArr = function (x) { return !!(x && x.__arr); };
    if (op === '+') {
      if (typeof a === 'string' || typeof b === 'string') {
        if (a === null || a === undefined) return VB.toStr(b);
        if (b === null || b === undefined) return VB.toStr(a);
        if (typeof a === 'string' && typeof b === 'string') return a + b;
        const s = typeof a === 'string' ? a : b, o = typeof a === 'string' ? b : a;
        if (typeof o === 'number' || typeof o === 'boolean') { if (s.trim() === '') return s + VB.numStr(VB.toNum(o)); return VB.toNum(s, line) + VB.toNum(o, line); }
        throw rt(X.InvalidOp, '运算符“+”没有为类型“String”和“' + VB.typeName(o) + '”定义。', line);
      }
      if (isArr(a) && isArr(b)) { const r = lib.makeArray([a.data.length + b.data.length], line); r.data = a.data.concat(b.data); r.et = a.et; return r; }
      if (a instanceof Date && typeof b === 'number') return new Date(a.getTime() + b * 86400000);
      if (b instanceof Date && typeof a === 'number') return new Date(b.getTime() + a * 86400000);
      if (a instanceof Date && b && b.__timespan) return new Date(a.getTime() + b.ms);
      if (b instanceof Date && a && a.__timespan) return new Date(b.getTime() + a.ms);
      const x = VB.toNum(a, line), y = VB.toNum(b, line), r = x + y;
      if (Number.isInteger(x) && Number.isInteger(y) && Number.isInteger(r) && !Number.isSafeInteger(r)) throw rt(X.Overflow, '算术运算导致溢出。', line);
      return r;
    }
    if (op === '-' || op === '*' || op === '/') {
      if (op === '-' && a instanceof Date && b instanceof Date) return VB.timeSpan((a.getTime() - b.getTime()) / 1000);
      if (op === '-' && a instanceof Date) return new Date(a.getTime() - VB.toNum(b) * 86400000);
      const x = VB.toNum(a, line), y = VB.toNum(b, line);
      if (op === '/') return x / y;
      const r = op === '-' ? x - y : x * y;
      if (Number.isInteger(x) && Number.isInteger(y) && Number.isInteger(r) && !Number.isSafeInteger(r)) throw rt(X.Overflow, '算术运算导致溢出。', line);   /* Long 范围溢出 */
      return r;
    }
    if (op === '\\') { const x = roundEven(VB.toNum(a, line)), y = roundEven(VB.toNum(b, line)); if (y === 0) throw rt(X.Overflow, '算术运算导致溢出。', line); return Math.trunc(x / y); }
    if (op === 'Mod') { const x = VB.toNum(a, line), y = VB.toNum(b, line); if (y === 0) { if (Number.isInteger(x) && Number.isInteger(y)) throw rt(X.Overflow, '算术运算导致溢出。', line); return NaN; } return x % y; }   /* 结果的符号跟被除数（VB 的规则） */
    if (op === '^') { return Math.pow(VB.toNum(a, line), VB.toNum(b, line)); }
    if (op === 'And' || op === 'Or' || op === 'Xor') {
      if (typeof a === 'boolean' && typeof b === 'boolean') return op === 'And' ? a && b : op === 'Or' ? a || b : a !== b;
      const x = VB.toNum(a, line) | 0, y = VB.toNum(b, line) | 0;
      return op === 'And' ? x & y : op === 'Or' ? x | y : x ^ y;
    }
    if (op === '<<' || op === '>>') return op === '<<' ? (VB.toNum(a, line) | 0) << (VB.toNum(b, line) & 31) : (VB.toNum(a, line) | 0) >> (VB.toNum(b, line) & 31);
    const c = VB.cmp(a, b, line);
    return op === '=' ? c === 0 : op === '<>' ? c !== 0 : op === '<' ? c < 0 : op === '>' ? c > 0 : op === '<=' ? c <= 0 : c >= 0;
  };
  VB.timeSpan = function (seconds) { return { __timespan: true, ms: seconds * 1000 }; };
  /* Like 运算符：* 任意多字符，? 单个字符，# 单个数字，[a-z] 字符集合，[!a-z] 取反 */
  VB.likeMatch = function (s, pat) {
    let re = '', i = 0;
    while (i < pat.length) {
      const c = pat.charAt(i);
      if (c === '*') re += '.*';
      else if (c === '?') re += '[\\s\\S]';
      else if (c === '#') re += '\\d';
      else if (c === '[') { const j = pat.indexOf(']', i + 1); if (j > i) { let cls = pat.slice(i + 1, j); if (cls.charAt(0) === '!') cls = '^' + cls.slice(1); re += '[' + cls.replace(/\\/g, '\\\\') + ']'; i = j; } else re += '\\['; }
      else re += c.replace(/[.+^${}()|\\]/g, '\\$&');
      i++;
    }
    return new RegExp('^(?:' + re + ')$').test(s);
  };

  /* ── .NET 风格格式化：{索引[,宽度][:格式]} 里的格式串 ── */
  const pad2 = function (n) { return (n < 10 ? '0' : '') + n; };
  VB.fmtDateTime = function (d) { return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate() + ' ' + d.getHours() + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()); };
  const WEEK = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
  function datePattern(d, pat, line) {
    let out = '', i = 0;
    while (i < pat.length) {
      const rest = pat.slice(i);
      const m = rest.match(/^(yyyy|yy|MMMM|MMM|MM|M|dddd|ddd|dd|d|fff|ff|f|tt|HH|H|hh|h|mm|m|ss|s)/);
      if (m && m[1]) {
        const t = m[1];
        out += t === 'yyyy' ? String(d.getFullYear()) : t === 'yy' ? pad2(d.getFullYear() % 100) : t === 'MMMM' ? (d.getMonth() + 1) + '月' : t === 'MMM' ? (d.getMonth() + 1) + '月'
          : t === 'MM' ? pad2(d.getMonth() + 1) : t === 'M' ? String(d.getMonth() + 1) : t === 'dddd' ? WEEK[d.getDay()] : t === 'ddd' ? WEEK[d.getDay()]
          : t === 'dd' ? pad2(d.getDate()) : t === 'd' ? String(d.getDate())
          : t === 'fff' ? String(d.getMilliseconds()).padStart(3, '0') : t === 'ff' ? pad2(Math.floor(d.getMilliseconds() / 10)) : t === 'f' ? String(Math.floor(d.getMilliseconds() / 100))
          : t === 'tt' ? (d.getHours() < 12 ? '上午' : '下午') : t === 'HH' ? pad2(d.getHours()) : t === 'H' ? String(d.getHours()) : t === 'hh' ? pad2((d.getHours() + 11) % 12 + 1) : t === 'h' ? String((d.getHours() + 11) % 12 + 1)
          : t === 'mm' ? pad2(d.getMinutes()) : t === 'm' ? String(d.getMinutes()) : t === 'ss' ? pad2(d.getSeconds()) : String(d.getSeconds());
        i += t.length;
      } else if (rest.charAt(0) === '"' || rest.charAt(0) === "'") { const q = rest.charAt(0), j = rest.indexOf(q, 1); out += rest.slice(1, j < 0 ? rest.length : j); i += j < 0 ? rest.length : j + 1; }
      else if (rest.charAt(0) === '\\' && rest.length > 1) { out += rest.charAt(1); i += 2; }
      else { out += rest.charAt(0); i++; }
    }
    return out;
  }
  function numPattern(x, pat, line) {
    const sections = pat.split(';');
    let p = sections[0];
    if (x < 0 && sections.length > 1) p = sections[1];
    if (x === 0 && sections.length > 2) p = sections[2];
    if (p === '' || p === '"..."') return '';
    const sci = p.match(/^(.*?)[eE]([+-])0+((?:".*?")*)$/);
    if (sci) { const mant = sci[1], digs = (mant.split('.')[1] || '').length; return VB.numStr(x).length && x.toExponential(digs).replace(/e([+-])(\d)$/, 'e$1' + '0$2'); }
    let body = p.replace(/"[^"]*"/g, '\u0001');       /* 引号里的字面量先摘出来占位 */
    const lits = p.match(/"[^"]*"/g) || [];
    const pct = /%/.test(body);
    if (pct) x = x * 100;
    const groups = /,/.test(body.split('.')[0]);
    body = body.replace(/,/g, '');
    const parts = body.split('.');
    const dec = parts[1] ? parts[1].replace(/[^0#]/g, '').length : 0;
    const minInt = (parts[0].match(/0/g) || []).length;
    const neg = x < 0; x = Math.abs(x);
    const s = x.toFixed(dec);
    let ip = s.split('.')[0]; const fp = s.split('.')[1] || '';
    if (ip.length < minInt) ip = ip.padStart(minInt, '0');
    if (groups) ip = ip.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    let r = ip + (fp ? '.' + fp : '') + (pct ? '%' : '');
    lits.forEach(function (t) { r = r.replace('\u0001', t.slice(1, -1)); });
    return neg ? (sections.length > 1 ? r : '-' + r) : r;
  }
  /* 单个值的格式化 */
  VB.formatValue = function (v, fmt, align, line) {
    let s;
    if (v && v.__enumv && !fmt) s = v.name;            /* 枚举值直接打印名字 */
    else if (!fmt) s = VB.toStr(un(v));
    else {
      v = un(v);
      const m = fmt.trim().match(/^([a-zA-Z])(\d*)$/);
      const std = !(v instanceof Date) && m && 'fncpeegdgrx'.indexOf(m[1].toLowerCase()) >= 0 && m[2] !== undefined;   /* 日期的 d/D/t/T… 是日期格式，不是数字的十进制/十六进制 */
      if (std) {
        const kind = m[1].toLowerCase(), lower = m[1] === kind, d = m[2] === '' ? -1 : +m[2];
        const x = VB.toNum(v, line);
        if (kind === 'f') s = x.toFixed(d < 0 ? 2 : d);
        else if (kind === 'n') s = (d < 0 ? 2 : d) === 0 ? Math.round(x).toLocaleString('en-US') : x.toLocaleString('en-US', { minimumFractionDigits: d < 0 ? 2 : d, maximumFractionDigits: d < 0 ? 2 : d });
        else if (kind === 'c') s = '¥' + (d < 0 ? x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : d === 0 ? Math.round(x).toLocaleString('en-US') : x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
        else if (kind === 'p') s = (x * 100).toFixed(d < 0 ? 2 : d) + ' %';
        else if (kind === 'e') s = x.toExponential(d < 0 ? 6 : d).replace(/e([+-])(\d)$/, 'E$10$2').replace(/e([+-])/, 'E$1');
        else if (kind === 'g' || kind === 'r') s = VB.numStr(x);
        else if (kind === 'd') s = String(Math.trunc(x)).padStart(d < 0 ? 1 : d, '0');
        else { s = Math.trunc(x).toString(16).padStart(d < 0 ? 1 : d, '0'); s = lower ? s.toLowerCase() : s.toUpperCase(); }
      } else if (v instanceof Date) {
        const one = fmt.trim();
        s = one === 'd' ? v.getFullYear() + '/' + (v.getMonth() + 1) + '/' + v.getDate() : one === 'D' ? v.getFullYear() + '年' + (v.getMonth() + 1) + '月' + v.getDate() + '日 ' + WEEK[v.getDay()]
          : one === 't' ? v.getHours() + ':' + pad2(v.getMinutes()) : one === 'T' ? v.getHours() + ':' + pad2(v.getMinutes()) + ':' + pad2(v.getSeconds())
          : one === 'f' ? v.getFullYear() + '年' + (v.getMonth() + 1) + '月' + v.getDate() + '日 ' + v.getHours() + ':' + pad2(v.getMinutes())
          : one === 'F' ? v.getFullYear() + '年' + (v.getMonth() + 1) + '月' + v.getDate() + '日 ' + v.getHours() + ':' + pad2(v.getMinutes()) + ':' + pad2(v.getSeconds())
          : one === 'g' ? VB.fmtDateTime(v) : one === 'G' ? VB.fmtDateTime(v) : one === 's' || one === 'o' ? v.getFullYear() + '-' + pad2(v.getMonth() + 1) + '-' + pad2(v.getDate()) + 'T' + pad2(v.getHours()) + ':' + pad2(v.getMinutes()) + ':' + pad2(v.getSeconds())
          : one === 'M' || one === 'm' ? (v.getMonth() + 1) + '月' + v.getDate() + '日' : one === 'y' || one === 'yy' ? v.getFullYear() + '年' + (v.getMonth() + 1) + '月' : datePattern(v, fmt, line);
      } else if (typeof v === 'number') s = numPattern(v, fmt.trim(), line);
      else s = VB.toStr(v);
    }
    if (align > 0) s = s.padStart(align);
    else if (align < 0) s = s.padEnd(-align);
    return s;
  };
  /* 复合格式串："x = {0}, y = {1:F2}" */
  VB.formatString = function (fmt, args, line) {
    return String(fmt).replace(/\{\{|\}\}|\{(\d+)(?:,(-?\d+))?(?::([^{}]*))?\}/g, function (whole, idx, align, f) {
      if (whole === '{{') return '{';
      if (whole === '}}') return '}';
      const v = args[+idx];
      if (v === undefined) throw rt(X.Format, '索引（从零开始）必须大于或等于零，且小于参数列表的大小。', line);
      return VB.formatValue(v, f || '', align ? +align : 0, line);
    });
  };

  /* ══════════ VB 内置函数 ══════════ */
  const F = lib.globalFuncs = Object.create(null);
  lib.fn = function (name, f, noArgs) { F[up(name)] = f; if (noArgs) f.noArgs = true; };
  lib.const = function (name, v) { F[up(name)] = v; };
  const S = function (args, i, d) { const v = i < args.length && args[i] !== undefined && args[i] !== null ? args[i] : d; return VB.toStr(v); };
  const NUM = function (args, i, d, line) { const v = i < args.length && args[i] !== undefined ? args[i] : d; return VB.toNum(v, line); };
  const strNeed = function (v, line, what) { if (v === null || v === undefined) throw rt(X.NullRef, '未将对象引用设置到对象的实例。', line); return VB.toStr(v); };
  const eachFn = {
    Abs: function (a, line) { return Math.abs(NUM(a, 0, 0, line)); },
    Int: function (a, line) { return Math.floor(NUM(a, 0, 0, line)); },
    Fix: function (a, line) { return Math.trunc(NUM(a, 0, 0, line)); },
    Sgn: function (a, line) { const x = NUM(a, 0, 0, line); return x > 0 ? 1 : x < 0 ? -1 : 0; },
    Sqr: function (a, line) { return Math.sqrt(NUM(a, 0, 0, line)); },
    Exp: function (a, line) { return Math.exp(NUM(a, 0, 0, line)); },
    Log: function (a, line) { return Math.log(NUM(a, 0, 0, line)); },
    Log10: function (a, line) { return Math.log10(NUM(a, 0, 0, line)); },
    Sin: function (a, line) { return Math.sin(NUM(a, 0, 0, line)); },
    Cos: function (a, line) { return Math.cos(NUM(a, 0, 0, line)); },
    Tan: function (a, line) { return Math.tan(NUM(a, 0, 0, line)); },
    Atn: function (a, line) { return Math.atan(NUM(a, 0, 0, line)); },
    Asin: function (a, line) { return Math.asin(NUM(a, 0, 0, line)); },
    Acos: function (a, line) { return Math.acos(NUM(a, 0, 0, line)); },
    Atan2: function (a, line) { return Math.atan2(NUM(a, 0, 0, line), NUM(a, 1, 0, line)); },
    Rnd: function () { return Math.random(); },
    Randomize: function (a) { return null; },
    Asc: function (a, line) { const s = strNeed(a[0], line); if (s === '') throw rt(X.Argument, 'Length 不能小于零。', line); return s.charCodeAt(0); },
    AscW: function (a, line) { return eachFn.Asc(a, line); },
    Chr: function (a, line) { return String.fromCharCode(NUM(a, 0, 0, line) & 0xffff); },
    ChrW: function (a, line) { return eachFn.Chr(a, line); },
    GetChar: function (a, line) { const s = strNeed(a[0], line), i = NUM(a, 1, 1, line); if (i < 1 || i > s.length) throw rt(X.ArgRange, '索引和长度必须引用该字符串内的位置。', line); return s.charAt(i - 1); },
    Len: function (a) { const v = a[0]; if (v === null || v === undefined) return 0; if (typeof v === 'string') return v.length; if (v.__arr) return v.data.length; if (v.__list) return v.items.length; if (v.__sb) return v.s.length; if (v.__dict) return v.map.size; if (v.__timespan) return 8; if (typeof v === 'boolean') return 2; return VB.toStr(v).length; },
    Left: function (a, line) { const s = strNeed(a[0], line), n = Math.trunc(NUM(a, 1, 0, line)); if (n < 0) throw rt(X.ArgRange, '“Length”参数不能小于零。', line); return s.slice(0, n); },
    Right: function (a, line) { const s = strNeed(a[0], line), n = Math.trunc(NUM(a, 1, 0, line)); if (n < 0) throw rt(X.ArgRange, '“Length”参数不能小于零。', line); return n === 0 ? '' : s.slice(-n); },
    Mid: function (a, line) { const s = strNeed(a[0], line), st = Math.trunc(NUM(a, 1, 1, line)); if (st < 1) throw rt(X.Argument, '“Start”参数不能小于零。', line); if (st > s.length) return ''; const n = a.length > 2 && a[2] !== undefined && a[2] !== null ? Math.trunc(VB.toNum(a[2], line)) : -1; return n < 0 ? s.slice(st - 1) : s.substr(st - 1, n); },
    LTrim: function (a, line) { return strNeed(a[0], line).replace(/^\s+/, ''); },
    RTrim: function (a, line) { return strNeed(a[0], line).replace(/\s+$/, ''); },
    Trim: function (a, line) { return strNeed(a[0], line).trim(); },
    LCase: function (a, line) { return strNeed(a[0], line).toLowerCase(); },
    UCase: function (a, line) { return strNeed(a[0], line).toUpperCase(); },
    StrReverse: function (a, line) { return strNeed(a[0], line).split('').reverse().join(''); },
    InStr: function (a, line) {
      /* InStr([start,] s1, s2[, compare])：3 个参数时，首参是数字且末参不是 0/1 → (start, s1, s2)，否则 (s1, s2, compare) */
      let st = 1, s1, s2;
      if (a.length >= 4) { st = Math.trunc(NUM(a, 0, 1, line)); s1 = VB.toStr(a[1]); s2 = VB.toStr(a[2]); }
      else if (a.length === 3 && typeof un(a[0]) === 'number' && !(typeof un(a[2]) === 'number' && (a[2] === 0 || a[2] === 1))) { st = Math.trunc(VB.toNum(a[0], line)); s1 = VB.toStr(a[1]); s2 = VB.toStr(a[2]); }
      else { s1 = VB.toStr(a[0]); s2 = VB.toStr(a[1]); }
      if (st < 1) throw rt(X.Argument, '“Start”参数必须大于零。', line);
      if (st > s1.length) return s2 === '' ? st : 0;
      return s1.indexOf(s2, st - 1) + 1;
    },
    InStrRev: function (a, line) { const s1 = VB.toStr(a[0]), s2 = VB.toStr(a[1]); const st = a[2] != null ? Math.trunc(VB.toNum(a[2], line)) : -1; if (st < 0) return s1.lastIndexOf(s2) + 1; return s1.lastIndexOf(s2, st - 1) + 1; },
    Replace: function (a, line) {
      const s = strNeed(a[0], line), f = VB.toStr(a[1]), r = a[2] == null ? '' : VB.toStr(a[2]);
      if (f === '') return s;
      const st = a[3] != null ? Math.trunc(VB.toNum(a[3], line)) : 1, cnt = a[4] != null ? Math.trunc(VB.toNum(a[4], line)) : -1;
      if (st < 1) throw rt(X.Argument, '“Start”参数必须大于零。', line);
      let src = s.slice(st - 1), out = '';
      for (let i = 0; cnt < 0 || i < cnt; i++) { const p = src.indexOf(f); if (p < 0) break; out += src.slice(0, p) + r; src = src.slice(p + f.length); }
      return s.slice(0, st - 1) + out + src;
    },
    Split: function (a, line) { const s = VB.toStr(a[0]); if (s === '') return VB.toArrayObj([]); const d = a[1] === undefined ? ' ' : VB.toStr(a[1]); const lim = a[2] != null ? Math.trunc(VB.toNum(a[2], line)) : -1; if (d === '') return VB.toArrayObj(s.split('')); const parts = lim < 0 ? s.split(d) : s.split(d, lim); return VB.toArrayObj(parts); },
    Join: function (a, line) { const arr = VB.seqItems(a[0], line) || [], d = a[1] === undefined || a[1] === null ? ' ' : VB.toStr(a[1]); return arr.map(VB.toStr).join(d); },
    Space: function (a, line) { return ' '.repeat(Math.max(0, Math.trunc(NUM(a, 0, 0, line)))); },
    StrDup: function (a, line) { const n = Math.max(0, Math.trunc(NUM(a, 0, 0, line))), c = VB.toStr(a[1]); return (c === '' ? ' ' : c.charAt(0)).repeat(n); },
    Str: function (a, line) { const x = NUM(a, 0, 0, line); return (x >= 0 ? ' ' : '') + VB.numStr(x); },
    Val: function (a, line) { if (typeof a[0] === 'number') return a[0]; const s = VB.toStr(a[0]).trim(); const m = s.match(/^(&H[0-9A-F]+|&O[0-7]+|[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?)/i); if (!m) return 0; const t = m[1]; if (/^&H/i.test(t)) return parseInt(t.slice(2), 16); if (/^&O/i.test(t)) return parseInt(t.slice(2), 8); return parseFloat(t); },
    Hex: function (a, line) { return (VB.toNum(a[0], line) | 0).toString(16).toUpperCase(); },
    Oct: function (a, line) { return (VB.toNum(a[0], line) | 0).toString(8); },
    StrComp: function (a, line) { const x = VB.toStr(a[0]), y = VB.toStr(a[1]); const ci = a[2] === 1; const u1 = ci ? x.toLowerCase() : x, u2 = ci ? y.toLowerCase() : y; if (x === '' && y === '') return 0; if (x === '') return -1; if (y === '') return 1; return u1 < u2 ? -1 : u1 > u2 ? 1 : 0; },
    Format: function (a, line) {
      /* VB6 的命名格式：General Number / Currency / Fixed / Standard / Percent / Scientific / Yes|No / True|False / On|Off / General Date / Long Date / Short Date / Long Time / Short Time */
      const f = a[1] == null ? '' : VB.toStr(a[1]), v = a[0], named = { 'general number': 1, 'currency': 1, 'fixed': 1, 'standard': 1, 'percent': 1, 'scientific': 1, 'yes/no': 1, 'true/false': 1, 'on/off': 1, 'general date': 1, 'long date': 1, 'short date': 1, 'long time': 1, 'short time': 1 };
      if (named[f.toLowerCase()]) {
        const k = f.toLowerCase(), x = VB.toNum(v, line), bool = function (yes, no) { return VB.toBool(v, line) ? yes : no; };
        if (k === 'general number') return VB.numStr(x);
        if (k === 'currency') return '¥' + x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        if (k === 'fixed') return x.toFixed(2);
        if (k === 'standard') return x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        if (k === 'percent') return (x * 100).toFixed(2) + '%';
        if (k === 'scientific') return x.toExponential(2).replace(/e([+-])(\d)$/, 'E$10$2').replace(/e/, 'E');
        if (k === 'yes/no') return bool('Yes', 'No');
        if (k === 'true/false') return bool('True', 'False');
        if (k === 'on/off') return bool('On', 'Off');
        if (!(v instanceof Date)) return VB.numStr(x);
        return k === 'short date' ? VB.formatValue(v, 'd', 0, line) : k === 'long date' ? VB.formatValue(v, 'D', 0, line) : k === 'long time' ? VB.formatValue(v, 'T', 0, line) : k === 'short time' ? VB.formatValue(v, 't', 0, line) : VB.fmtDateTime(v);
      }
      return VB.formatValue(v, f, 0, line);
    },
    FormatDateTime: function (a, line) { const d = VB.toDate(a[0], line), k = a[1] == null ? 0 : VB.toNum(a[1], line); return k === 1 ? d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + WEEK[d.getDay()] : k === 2 ? d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate() : k === 3 ? d.getHours() + ':' + pad2(d.getMinutes()) : VB.fmtDateTime(d); },
    FormatNumber: function (a, line) { const x = VB.toNum(a[0], line), n = a[1] == null ? -1 : Math.trunc(VB.toNum(a[1], line)); return (n < 0 ? x.toLocaleString('en-US') : x.toLocaleString('en-US', { minimumFractionDigits: n, maximumFractionDigits: n })); },
    FormatPercent: function (a, line) { const x = VB.toNum(a[0], line), n = a[1] == null ? 2 : Math.trunc(VB.toNum(a[1], line)); return (x * 100).toFixed(n) + ' %'; },
    FormatCurrency: function (a, line) { const x = VB.toNum(a[0], line), n = a[1] == null ? 2 : Math.trunc(VB.toNum(a[1], line)); return '¥' + x.toLocaleString('en-US', { minimumFractionDigits: n, maximumFractionDigits: n }); },
    Round: function (a, line) { const x = NUM(a, 0, 0, line), n = a[1] == null ? 0 : Math.trunc(VB.toNum(a[1], line)); if (a[2] != null && (a[2] === 1 || String(a[2]).indexOf('AwayFromZero') >= 0)) return Number((Math.sign(x) * Math.pow(10, n) * Math.round(Math.abs(x) * Math.pow(10, n)) / Math.pow(10, n)).toFixed(11)); const p = Math.pow(10, n); return roundEven(x * p) / p; },
    /* VB6/VBA 的 String(n, c)：重复 n 次的字符串 */
    String: function (a, line) { return eachFn.StrDup(a, line); },
    IIf: function (a, line) { return VB.toBool(a[0], line) ? a[1] : a[2]; },
    Switch: function (a, line) { for (let i = 0; i + 1 < a.length; i += 2) if (VB.toBool(a[i], line)) return a[i + 1]; return null; },
    Choose: function (a, line) { const i = Math.trunc(NUM(a, 0, 0, line)); return i >= 1 && i < a.length ? a[i] : null; },
    Array: function (a) { return VB.toArrayObj(a.slice()); },
    LBound: function (a, line) { const v = a[0]; if (!v || !v.__arr) throw rt(X.Argument, 'LBound 需要一个数组。', line); const d = a[1] == null ? 1 : Math.trunc(VB.toNum(a[1], line)); return v.lb[d - 1]; },
    UBound: function (a, line) { const v = a[0]; if (!v || !v.__arr) throw rt(X.Argument, 'UBound 需要一个数组。', line); const d = a[1] == null ? 1 : Math.trunc(VB.toNum(a[1], line)); if (d < 1 || d > v.dims.length) throw rt(X.Rank, '数组的维数不正确。', line); return v.lb[d - 1] + v.dims[d - 1] - 1; },
    IsArray: function (a) { return !!(a[0] && a[0].__arr); },
    IsNothing: function (a) { return a[0] === null || a[0] === undefined; },
    IsDBNull: function (a) { return a[0] === null && false; },
    IsEmpty: function (a) { return a[0] === null || a[0] === undefined; },
    IsError: function (a) { return !!(a[0] && a[0].__obj && a[0].exc); },
    IsNumeric: function (a) { const v = a[0]; if (typeof v === 'number' || typeof v === 'boolean') return true; if (typeof v === 'string') return /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(v.trim()) || v.trim() === ''; if (v && v.__enumv) return true; return false; },
    IsDate: function (a) { const v = a[0]; if (v instanceof Date) return true; if (typeof v !== 'string') return false; return !isNaN(new Date(v.trim().replace(/\./g, '/')).getTime()); },
    IsReference: function (a) { const v = a[0]; return !!v && typeof v === 'object'; },
    TypeName: function (a) { return VB.typeName(a[0]); },
    VarType: function (a) { const v = a[0]; if (v === null || v === undefined) return 0; if (typeof v === 'number') return Number.isInteger(v) ? 2 : 5; if (typeof v === 'string') return 8; if (typeof v === 'boolean') return 11; if (v instanceof Date) return 7; if (v.__arr) return 8192 + 12; return 9; },
    CBool: function (a, line) { return VB.toBool(a[0], line); },
    CByte: function (a, line) { return VB.toInt(a[0], 'BYTE', line); },
    CShort: function (a, line) { return VB.toInt(a[0], 'SHORT', line); },
    CInt: function (a, line) { return VB.toInt(a[0], 'INTEGER', line); },
    CLng: function (a, line) { return VB.toInt(a[0], 'LONG', line); },
    CSng: function (a, line) { return VB.toNum(a[0], line); },
    CDbl: function (a, line) { return VB.toNum(a[0], line); },
    CDec: function (a, line) { return VB.toNum(a[0], line); },
    CStr: function (a) { return VB.toStr(a[0]); },
    CChar: function (a, line) { return VB.cast(a[0], { name: 'Char', args: [], arr: 0 }, { types: {} }, false, line); },
    CDate: function (a, line) { return VB.toDate(a[0], line); },
    CObj: function (a) { return a[0]; },
    MsgBox: function (a, line) { const p = VB.toStr(a[0]); this.out(p + '\n'); return 1; },
    InputBox: function (a, line) { const p = VB.toStr(a[0]); this.out(p); const l = this.io.stdinReadLine ? this.io.stdinReadLine() : null; return l === null || l === undefined ? (a[2] == null ? '' : VB.toStr(a[2])) : l.replace(/\r?\n$/, ''); },
    Beep: function () { return null; },
    Environ: function () { return ''; },
    Command: function () { return ''; },
    RGB: function (a, line) { return (Math.trunc(NUM(a, 0, 0, line)) & 255) | ((Math.trunc(NUM(a, 1, 0, line)) & 255) << 8) | ((Math.trunc(NUM(a, 2, 0, line)) & 255) << 16); },
    QBColor: function (a, line) { return Math.trunc(NUM(a, 0, 0, line)); },
    Partition: function (a, line) { return ''; },
    /* 日期时间 */
    Now: function () { return new Date(); },
    Today: function () { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); },
    TimeOfDay: function () { const d = new Date(); return VB.timeSpan(d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() + d.getMilliseconds() / 1000); },
    Timer: function () { const d = new Date(); return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() + d.getMilliseconds() / 1000; },
    Year: function (a, line) { return VB.toDate(a[0], line).getFullYear(); },
    Month: function (a, line) { return VB.toDate(a[0], line).getMonth() + 1; },
    Day: function (a, line) { return VB.toDate(a[0], line).getDate(); },
    Hour: function (a, line) { return VB.toDate(a[0], line).getHours(); },
    Minute: function (a, line) { return VB.toDate(a[0], line).getMinutes(); },
    Second: function (a, line) { return VB.toDate(a[0], line).getSeconds(); },
    Weekday: function (a, line) { const d = VB.toDate(a[0], line), f = a[1] == null ? 1 : Math.trunc(VB.toNum(a[1], line)); return ((d.getDay() - (f - 1)) % 7 + 7) % 7 + 1; },
    WeekdayName: function (a, line) { const n = Math.trunc(NUM(a, 0, 1, line)), f = a[2] == null ? 1 : Math.trunc(VB.toNum(a[2], line)); return WEEK[((n - 1 + (f - 1)) % 7 + 7) % 7]; },
    MonthName: function (a, line) { const n = Math.trunc(NUM(a, 0, 1, line)); return (n < 1 || n > 12) ? '' : n + '月'; },
    DateSerial: function (a, line) { return new Date(Math.trunc(NUM(a, 0, 1, line)), Math.trunc(NUM(a, 1, 1, line)) - 1, Math.trunc(NUM(a, 2, 1, line))); },
    TimeSerial: function (a, line) { const d = new Date(); d.setHours(Math.trunc(NUM(a, 0, 0, line)), Math.trunc(NUM(a, 1, 0, line)), Math.trunc(NUM(a, 2, 0, line)), 0); return d; },
    DateValue: function (a, line) { const d = VB.toDate(a[0], line); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); },
    TimeValue: function (a, line) { const d = VB.toDate(a[0], line); return VB.timeSpan(d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()); },
    DateAdd: function (a, line) { return dateAdd(a[0], NUM(a, 1, 0, line), VB.toDate(a[2], line), line); },
    DateDiff: function (a, line) { return dateDiff(a[0], VB.toDate(a[1], line), VB.toDate(a[2], line), line); },
    DatePart: function (a, line) { return datePart(a[0], VB.toDate(a[1], line), line); },
    /* 明确不支持 */
    FileOpen: function (a, line) { throw VB.notSupported('文件操作（FileOpen/Input/LineInput/Print # 等）', line); }
  };
  VB.un = un;
  ['CreateObject', 'GetObject', 'Shell', 'AppActivate', 'SendKeys', 'Dir', 'Kill', 'MkDir', 'ChDir', 'RmDir', 'FileCopy', 'LineInput', 'EOF', 'LOF', 'FreeFile', 'Input', 'Write', 'Loc', 'Seek', 'Open', 'Close', 'Get', 'Put', 'SaveSetting', 'GetSetting', 'LoadPicture', 'DoEvents', 'AppActivate'].forEach(function (n) {
    eachFn[n] = function (a, line) { throw VB.notSupported(n + '（文件/系统/界面操作）', line); };
  });
  Object.keys(eachFn).forEach(function (k) { lib.fn(k, eachFn[k]); });
  ['Now', 'Today', 'TimeOfDay', 'Timer', 'Rnd'].forEach(function (k) { F[up(k)].noArgs = true; });
  /* 常量 */
  const C = { vbCrLf: '\r\n', vbCr: '\r', vbLf: '\n', vbNewLine: '\r\n', vbTab: '\t', vbBack: '\b', vbFormFeed: '\f', vbNullChar: '\0', vbNullString: '', vbBinaryCompare: 0, vbTextCompare: 1, vbSunday: 1, vbMonday: 2, vbTuesday: 3, vbWednesday: 4, vbThursday: 5, vbFriday: 6, vbSaturday: 7, vbFirstJan1: 1, vbFirstFourDays: 2, vbFirstFullWeek: 3, vbOKOnly: 0, vbOKCancel: 1, vbAbortRetryIgnore: 2, vbYesNoCancel: 3, vbYesNo: 4, vbRetryCancel: 5, vbCritical: 16, vbQuestion: 32, vbExclamation: 48, vbInformation: 64, vbOK: 1, vbCancel: 2, vbAbort: 3, vbRetry: 4, vbIgnore: 5, vbYes: 6, vbNo: 7, vbBlack: 0, vbRed: 255, vbGreen: 65280, vbYellow: 65535, vbBlue: 16711680, vbMagenta: 16711935, vbCyan: 16776960, vbWhite: 16777215, vbTrue: -1, vbFalse: 0, vbUseDefault: -2, vbObjectError: -2147221504, vbEmpty: 0, vbNull: 1, vbInteger: 2, vbLong: 3, vbSingle: 4, vbDouble: 5, vbCurrency: 6, vbDate: 7, vbString: 8, vbObject: 9, vbError: 10, vbBoolean: 11, vbVariant: 12, vbDecimal: 14, vbByte: 17, vbArray: 8192 };
  Object.keys(C).forEach(function (k) { lib.const(k, C[k]); });
  /* 时间间隔参数：既接受 DateInterval.Day 这种枚举，也接受 "d"/"yyyy" 这种字符串 */
  const IV = { year: 'yyyy', quarter: 'q', month: 'm', day: 'd', weekday: 'w', weekofyear: 'ww', hour: 'h', minute: 'n', second: 's' };
  const ivCode = function (interval) { const i = String(interval && interval.__enumv ? interval.name : interval).toLowerCase(); return IV[i] || i; };
  function dateAdd(interval, n, d, line) {
    const i = ivCode(interval), r = new Date(d.getTime());
    if (i === 'yyyy') r.setFullYear(r.getFullYear() + n); else if (i === 'q') r.setMonth(r.getMonth() + n * 3); else if (i === 'm') r.setMonth(r.getMonth() + n);
    else if (i === 'y' || i === 'd' || i === 'w') r.setDate(r.getDate() + n); else if (i === 'ww') r.setDate(r.getDate() + n * 7);
    else if (i === 'h') r.setHours(r.getHours() + n); else if (i === 'n') r.setMinutes(r.getMinutes() + n); else if (i === 's') r.setSeconds(r.getSeconds() + n);
    else throw rt(X.Argument, '“Interval”参数无效。', line);
    return r;
  }
  function dateDiff(interval, d1, d2, line) {
    const i = ivCode(interval), ms = d2.getTime() - d1.getTime();
    const day1 = new Date(d1.getFullYear(), d1.getMonth(), d1.getDate()), day2 = new Date(d2.getFullYear(), d2.getMonth(), d2.getDate());
    const days = Math.round((day2.getTime() - day1.getTime()) / 86400000);        /* "d"/"w"/"y" 按跨过的日界算（VB 的规则），不满一天的零头不算 */
    const y1 = d1.getFullYear(), y2 = d2.getFullYear(), m1 = d1.getMonth(), m2 = d2.getMonth();
    const tod = function (d, day) { return d.getTime() - day.getTime(); };
    const notWhole = d2.getDate() < d1.getDate() || (d2.getDate() === d1.getDate() && tod(d2, day2) < tod(d1, day1));   /* 月/年/季度数的是"满几个"：日（或时刻）没到上一个月的同一时刻就不算 */
    const wholeMonths = (y2 - y1) * 12 + (m2 - m1) - (notWhole ? 1 : 0);
    if (i === 'yyyy') return m2 < m1 || (m2 === m1 && notWhole) ? y2 - y1 - 1 : y2 - y1;
    if (i === 'q') return Math.trunc(wholeMonths / 3);
    if (i === 'm') return wholeMonths;
    if (i === 'y' || i === 'd') return days; if (i === 'w') return Math.trunc(days / 7); if (i === 'ww') return Math.trunc((days + ((day1.getDay() + 6) % 7)) / 7);
    if (i === 'h') return Math.trunc(ms / 3600000); if (i === 'n') return Math.trunc(ms / 60000); if (i === 's') return Math.trunc(ms / 1000);
    throw rt(X.Argument, '“Interval”参数无效。', line);
  }
  function datePart(interval, d, line) {
    const i = ivCode(interval);
    if (i === 'yyyy') return d.getFullYear(); if (i === 'q') return Math.floor(d.getMonth() / 3) + 1; if (i === 'm') return d.getMonth() + 1; if (i === 'y') return dayOfYear(d); if (i === 'd') return d.getDate();
    if (i === 'w') return d.getDay() + 1; if (i === 'ww') return Math.floor((dayOfYear(d) - 1 + (7 - ((d.getDay() + 6) % 7 + 1) % 7)) / 7) + 1; if (i === 'h') return d.getHours(); if (i === 'n') return d.getMinutes(); if (i === 's') return d.getSeconds();
    throw rt(X.Argument, '“Interval”参数无效。', line);
  }
  function dayOfYear(d) { return Math.floor((d - new Date(d.getFullYear(), 0, 1)) / 86400000) + 1; }
})();
