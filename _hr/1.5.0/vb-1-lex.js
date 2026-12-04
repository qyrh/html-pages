'use strict';
/* HTML速跑 · VB 解释器 ① 词法分析（② 语法 vb-2-parse.js  ③ 求值 vb-3-interp.js  ④ 标准库 vb-4-stdlib.js）
   目标是 VB6 / VBA / VB.NET 的"控制台程序"写法。四个文件共用全局对象 VB。 */
window.VB = window.VB || {};
(function () {
  const KW = {};
  ('AddHandler AddressOf Alias And AndAlso As Boolean ByRef Byte ByVal Call Case Catch CBool CByte CChar CDate CDec CDbl Char Class CLng CObj Const Continue CSByte CShort CSng CStr CType CUInt CULng CUShort Date Decimal Declare Default Delegate Dim DirectCast Do Double Each Else ElseIf End Enum Erase Error Event Exit False Finally For From Friend Function Get Global GoSub GoTo Handles If Implements Imports In Inherits Integer Interface Is IsNot Let Lib Like Long Loop Me Mod Module MustInherit MustOverride MyBase MyClass Namespace Narrowing New Next Not Nothing NotInheritable NotOverridable Object Of On Operator Option Optional Or OrElse Overloads Overridable Overrides ParamArray Partial Preserve Private Property Protected Public RaiseEvent ReadOnly ReDim RemoveHandler Resume Return SByte Select Set Shadows Shared Short Single Static Step Stop String Structure Sub SyncLock Then Throw To True Try TryCast TypeOf UInt32 UInt64 ULong Until UShort Using Wend When While Widening With WriteOnly Xor').split(' ').forEach(function (k) { KW[k.toUpperCase()] = true; });
  VB.KW = KW;
  /* VB 的编译期/运行期错误：带行号，方便对回编辑器 */
  VB.err = function (msg, line) { const e = new Error(msg); e.vbLine = line || 0; e.vb = true; return e; };

  const isD = function (c) { return c >= '0' && c <= '9'; };
  const isW = function (c) { return /[A-Za-z0-9_]/.test(c); };
  const OPS2 = /^(<>|<=|>=|\+=|-=|\*=|\/=|\\=|\^=|&=|<<|>>|\?\?|::|:=)$/;
  const OPS1 = /^[<>+\-*\/\\^&=.,:!?\[\]{}();]$/;
  /* 隐式续行：这些记号之后出现的换行会被忽略（VB 2010 起的规则） */
  const AFTER = { ',': 1, '(': 1, '{': 1, '[': 1, '.': 1, '+': 1, '-': 1, '*': 1, '/': 1, '\\': 1, '^': 1, '&': 1, '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1, 'And': 1, 'Or': 1, 'Xor': 1, 'AndAlso': 1, 'OrElse': 1, 'Like': 1, 'Mod': 1, 'Is': 1, 'IsNot': 1, 'To': 1, 'In': 1, '?.': 1, '??': 1, '&=': 1, '+=': 1, '-=': 1, '*=': 1, '/=': 1, '\\=': 1, '^=': 1 };
  /* 换行出现在这些记号"之前"时也算续行（右括号、逗号、运算符）。注意：不能包含「.」——
     With 块里每行开头的 .X = 1 是独立语句，把行首的点当续行会把 .X = 1 和下一行的 .Y 拼成 1.Y */
  const BEFORE = { ')': 1, ']': 1, '}': 1, ',': 1, '+': 1, '-': 1, '*': 1, '/': 1, '\\': 1, '^': 1, '&': 1, '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1, 'And': 1, 'Or': 1, 'Xor': 1, 'AndAlso': 1, 'OrElse': 1, 'Mod': 1 };

  /* 源码 → 记号数组，每项 {t, v, s, line}
     t: id / kw / num / str / char / date / istr（$"" 插值串）/ op / nl / eof */
  VB.lex = function (src) {
    const s = String(src).replace(/\r\n?/g, '\n') + '\n';
    const out = []; let i = 0, line = 1, bol = true;
    const n = s.length;
    const push = function (t, v, txt) { out.push({ t: t, v: v, s: txt == null ? String(v) : txt, line: line }); };
    while (i < n) {
      const c = s.charAt(i);
      if (c === '\n') { push('nl', '\n'); i++; line++; bol = true; continue; }
      if (c === ' ' || c === '\t' || c === '\f') { i++; continue; }
      if (bol && isD(c)) {                               /* 行首行号（10 PRINT "x"）：跳掉 */
        let j = i; while (j < n && isD(s.charAt(j))) j++;
        if (s.charAt(j) === ' ' && /[A-Za-z_\[]/.test(s.charAt(j + 1))) { i = j + 1; continue; }
      }
      bol = false;
      if (c === "'") { const j = s.indexOf('\n', i); i = j < 0 ? n : j; continue; }              /* 注释 */
      if (c === '_' && s.charAt(i + 1) === '\n') { i += 2; line++; continue; }                   /* 显式续行符 _ */
      /* 数字：整数、小数、指数、类型后缀（L/U/S/I/D/F/R）、&H 十六进制、&O 八进制 */
      if (isD(c) || (c === '.' && isD(s.charAt(i + 1))) || (c === '&' && /[HOho]/.test(s.charAt(i + 1)))) {
        let j = i;
        if (c === '&') {
          const hex = /[Hh]/.test(s.charAt(i + 1)); j = i + 2;
          while (j < n && (hex ? /[0-9A-Fa-f]/ : /[0-7]/).test(s.charAt(j))) j++;
          push('num', parseInt(s.slice(i + 2, j), hex ? 16 : 8), s.slice(i, j)); i = j; continue;
        }
        const digits = function (j) { while (j < n && (isD(s.charAt(j)) || (s.charAt(j) === '_' && isD(s.charAt(j + 1))))) j++; return j; };   /* 数字里可以有下划线分隔符：1_000_000 */
        j = digits(j);
        /* 小数点：后面是字母时不算（5.ToString() 里的点是成员访问） */
        if (s.charAt(j) === '.' && !/[A-Za-z_\[]/.test(s.charAt(j + 1))) { j = digits(j + 1); }
        if (/[eE]/.test(s.charAt(j)) && /[+\-0-9]/.test(s.charAt(j + 1))) { j += 2; j = digits(j); }
        let txt = s.slice(i, j).replace(/_/g, ''); i = j;
        if (/[USLIRDGFuslirdgf]/.test(s.charAt(i)) && !isW(s.charAt(i + 1))) { txt += s.charAt(i); i++; }
        push('num', parseFloat(txt), txt); continue;
      }
      if (c === '"') {                                    /* 字符串 / 字符字面量（"a"c） */
        let j = i + 1, str = '';
        while (j < n) {
          if (s.charAt(j) === '"') { if (s.charAt(j + 1) === '"') { str += '"'; j += 2; continue; } break; }
          str += s.charAt(j); j++;
        }
        if (j >= n) throw VB.err('BC30648: 字符串常量必须以双引号结束。', line);
        i = j + 1;
        if (s.charAt(i) === 'c' && !isW(s.charAt(i + 1))) { i++; push('char', str, '"' + str + '"c'); } else push('str', str);
        continue;
      }
      if (c === '$' && s.charAt(i + 1) === '"') {         /* 插值字符串 $"…" */
        let j = i + 2, str = '';
        while (j < n) { if (s.charAt(j) === '"') { if (s.charAt(j + 1) === '"') { str += '"'; j += 2; continue; } break; } if (s.charAt(j) === '\n') break; str += s.charAt(j); j++; }
        if (s.charAt(j) !== '"') throw VB.err('BC30648: 插值字符串必须以双引号结束。', line);
        i = j + 1; push('istr', str); continue;
      }
      if (c === '#') {                                    /* 日期常量 #12/31/2020 3:04:05 PM# */
        const j = s.indexOf('#', i + 1);
        if (j > i && j - i < 60) {
          const d = new Date(s.slice(i + 1, j).replace(/\bAM\b|\bPM\b/i, function (m) { return m.toUpperCase(); }).trim());
          if (!isNaN(d.getTime())) { push('date', d, s.slice(i, j + 1)); i = j + 1; continue; }
        }
      }
      if (/[A-Za-z_]/.test(c) || c === '[') {
        let j = i, txt;
        if (c === '[') { j = s.indexOf(']', i + 1); if (j < 0) throw VB.err('BC30049: 缺少右方括号。', line); txt = s.slice(i + 1, j); j++; }
        else { while (j < n && isW(s.charAt(j))) j++; txt = s.slice(i, j); }
        i = j;
        if (s.charAt(i) === '$' && !isW(s.charAt(i + 1))) { i++; txt += '$'; }        /* 老式字符串变量后缀 name$ */
        const up = txt.toUpperCase(), prev = out[out.length - 1];
        if (up === 'REM' && (!prev || prev.t === 'nl' || (prev.t === 'op' && prev.v === ':'))) { const k = s.indexOf('\n', i); i = k < 0 ? n : k; continue; }
        if (up === 'ENDIF') { push('kw', 'End', 'End'); push('kw', 'If', 'If'); continue; }       /* VB6 写法 EndIf */
        push(KW[up] ? 'kw' : 'id', txt, txt);
        continue;
      }
      if (c === '?' && s.charAt(i + 1) === '.') { push('op', '?.'); i += 2; continue; }
      const three = s.substr(i, 3);
      if (three === '<<=' || three === '>>=') { push('op', three); i += 3; continue; }
      const two = s.substr(i, 2);
      if (OPS2.test(two)) { push('op', two); i += 2; continue; }
      if (OPS1.test(c)) { push('op', c); i++; continue; }
      throw VB.err('BC30037: 无法识别的字符「' + c + '」。', line);
    }
    push('eof', '', '');
    /* 应用隐式续行规则，并把连续空行合并成一个换行 */
    const res = [];
    for (let k = 0; k < out.length; k++) {
      const tk = out[k];
      if (tk.t === 'nl') {
        const prev = res[res.length - 1], next = out[k + 1];
        if (prev && prev.t === 'nl') continue;
        const pk = prev ? prev.v : '', nk = next ? (next.t === 'op' || next.t === 'kw' ? next.v : '') : '';
        if (prev && (AFTER[pk] || BEFORE[nk])) continue;
      }
      res.push(tk);
    }
    return res;
  };
})();
