'use strict';
/* HTML速跑 · VB 解释器 ③ 求值核心：运行入口、作用域、声明、语句执行、过程调用、类
   （表达式求值在 vb-3b-expr.js，内置函数/类型在 vb-4-stdlib.js） */
window.VB = window.VB || {};
(function () {
  const up = function (s) { return String(s).toUpperCase(); };
  /* .NET 风格的异常类型名（报错时展示） */
  const X = {
    Overflow: 'System.OverflowException', DivideByZero: 'System.DivideByZeroException', Index: 'System.IndexOutOfRangeException',
    NullRef: 'System.NullReferenceException', Cast: 'System.InvalidCastException', Argument: 'System.ArgumentException',
    ArgRange: 'System.ArgumentOutOfRangeException', NotSupported: 'System.NotSupportedException', Format: 'System.FormatException',
    InvalidOp: 'System.InvalidOperationException', Exception: 'System.Exception', MissingMember: 'System.MissingMemberException', Rank: 'System.RankException', KeyNotFound: 'System.Collections.Generic.KeyNotFoundException'
  };
  VB.X = X;
  VB.rt = function (type, msg, line) {
    const e = new Error(msg); e.__vb = true; e.vbType = type; e.vbLine = line || 0;
    e.vbNumber = ERR_NO[type] || 5;                   /* Err.Number（沿用 VB6 的经典错误号） */
    return e;
  };
  const ERR_NO = {};[X.Overflow, X.DivideByZero, X.Index, X.ArgRange, X.Cast, X.Format, X.NullRef, X.Argument].forEach(function (t, i) { ERR_NO[t] = [6, 11, 9, 9, 13, 13, 91, 5][i]; });
  VB.notSupported = function (what, line) { return VB.rt(X.NotSupported, '这个解释器不支持「' + what + '」。', line); };
  /* 控制流信号：Exit/Continue/Return/End/超时/递归过深 */
  VB.sig = function (kind, value) { return { __sig: kind, value: value }; };

  VB.INT_MIN = -2147483648; VB.INT_MAX = 2147483647; VB.LONG_MAX = 9223372036854775807;
  const INT_TYPES = { BYTE: [0, 255], SBYTE: [-128, 127], SHORT: [-32768, 32767], USHORT: [0, 65535], INTEGER: [VB.INT_MIN, VB.INT_MAX], UINTEGER: [0, 4294967295], LONG: [-VB.LONG_MAX, VB.LONG_MAX], ULONG: [0, VB.LONG_MAX * 2] };
  const FLOAT_TYPES = { SINGLE: 1, DOUBLE: 1, DECIMAL: 1 };
  VB.isIntType = function (t) { return !!(t && !t.arr && INT_TYPES[up(t.name)]); };
  VB.isNumType = function (t) { return !!(t && !t.arr && (INT_TYPES[up(t.name)] || FLOAT_TYPES[up(t.name)])); };
  const T = function (name, arr) { return { name: name, args: [], arr: arr || 0 }; };
  VB.T = T;
  const roundHalf = function (x) { const r = Math.round(x); return (Math.abs(x - Math.trunc(x)) === 0.5 && r % 2 !== 0) ? r - 1 : r; };   /* 四舍六入五成双（vb-4 里的 roundEven 加载前的兜底） */
  VB.typeOfDecl = function (type, arr) { return type ? { name: type.name, args: type.args || [], arr: arr || type.arr || 0 } : null; };
  /* 各类型的默认值 */
  VB.defaultOf = function (t) {
    if (!t || t.arr) return null;
    const n = up(t.name);
    if (INT_TYPES[n] || FLOAT_TYPES[n]) return 0;
    if (n === 'BOOLEAN') return false;
    if (n === 'STRING' || n === 'CHAR') return '';
    const H = VB.userTypeHooks;                      /* 用户定义的 Structure：默认值是一个全零的实例 */
    if (H && H.isStruct(t)) return H.newStruct(t, 0);
    return null;                                    /* 类、数组、日期、List… 的默认值都是 Nothing */
  };
  /* 赋给"带类型的变量"时按类型转换（整数做范围检查 → 溢出异常） */
  VB.coerce = function (v, t, line) {
    if (!t || t.arr) return v;
    const n = up(t.name);
    if (n === 'OBJECT' || n === 'VARIANT' || n === 'SYSTEM.OBJECT') return v;
    if (v === null || v === undefined) {
      if (INT_TYPES[n] || FLOAT_TYPES[n]) return 0;
      if (n === 'BOOLEAN') return false;
      return v;                                       /* String/类/对象 赋 Nothing 就是 Nothing（不是空串） */
    }
    if (INT_TYPES[n]) { const x = (VB.roundEven || roundHalf)(VB.toNum(v, line)); if (x < INT_TYPES[n][0] || x > INT_TYPES[n][1]) throw VB.rt(X.Overflow, '算术运算导致溢出。', line); return x; }   /* 赋给整数变量时四舍六入五成双：Dim i As Integer = 2.5 → 2 */
    if (FLOAT_TYPES[n]) return VB.toNum(v, line);
    if (n === 'BOOLEAN') return VB.toBool(v, line);
    if (n === 'STRING') return VB.toStr(v);
    if (n === 'CHAR') { const s = VB.toStr(v); return s ? s.charAt(0) : '\0'; }
    if (n === 'DATE' || n === 'DATETIME') return VB.toDate(v, line);
    const H = VB.userTypeHooks;                      /* Structure 赋值 = 复制一份（值语义） */
    if (H && v && v.__obj && H.isStruct(t)) return H.clone(v);
    return v;                                       /* 类/枚举/List…：原样 */
  };
  function Scope(parent) { this.vars = Object.create(null); this.parent = parent; }
  Scope.prototype.find = function (name) { let s = this; while (s) { const r = s.vars[name]; if (r) return r; s = s.parent; } return null; };
  VB.Scope = Scope;

  /* ══════════ 入口 ══════════ */
  VB.run = function (code, io) {
    io = io || {};
    const errors = []; let exit = 0, it = null;
    try {
      const ast = VB.parse(code);
      it = new Interp(io); VB.curInterp = it;
      try { exit = it.runProgram(ast); }
      catch (e) {
        if (e && e.__sig === 'end') exit = e.value || 0;
        else if (e && e.__sig === 'timeout') { it.err('⏱ 运行超时（多半是死循环），已强制停止。\n'); errors.push({ msg: '运行超时（可能有死循环）', line: it.curLine || 0 }); exit = 124; }
        else if (e && e.__sig === 'recursion') { it.err('未处理的异常：System.StackOverflowException: 递归太深，栈溢出。\n'); errors.push({ msg: '递归太深（栈溢出）', line: it.curLine || 0 }); exit = 1; }
        else if (e && e.__sig) throw VB.rt(X.InvalidOp, 'Exit/Continue/Return 只能用在循环或过程内部。', it.curLine);
        else if (e && e.__vb) { it.reportException(e, errors); exit = 1; }
        else throw e;
      }
    } catch (e) {
      if (e && e.vb) { (io.stderr || function () { })('编译错误：' + e.message + '\n'); errors.push({ msg: e.message, line: e.vbLine || 0 }); exit = 1; }
      else throw e;
    }
    return { exit: exit, errors: errors };
  };

  /* ══════════ 解释器 ══════════ */
  function Interp(io) {
    this.io = io || {};
    this.outFn = this.io.stdout || function () { }; this.errFn = this.io.stderr || function () { };
    this.deadline = Date.now() + (this.io.timeLimitMs || 8000);
    this.ops = 0; this.depth = 0; this.curLine = 0;
    this.global = new Scope(null);
    this.scope = this.global;
    this.procs = Object.create(null);              /* 过程：名字大写 */
    this.types = Object.create(null);              /* 用户类/结构/枚举 */
    this.self = null; this.withStack = [];
    this.modeStack = [];                           /* 每层过程的 On Error 模式 */
    this.errObj = { Number: 0, Description: '', Source: '' };
    this.curProcDef = null; this.curProcName = '';
  }
  const I = Interp.prototype;
  I.out = function (s) { this.outFn(s); };
  I.err = function (s) { this.errFn(s); };
  I.tick = function (s) {
    if (s && s.line) this.curLine = s.line;
    if ((++this.ops & 1023) === 0 && Date.now() > this.deadline) throw VB.sig('timeout');
  };
  I.reportException = function (e, errors) {
    const type = e.vbType || X.Exception, msg = e.message || '';
    this.err('未处理的异常：' + type + ': ' + msg + '\n');
    if (e.vbLine) this.err('   在 ' + (this.curProcName || '<主程序>') + '() 的第 ' + e.vbLine + ' 行\n');
    errors.push({ msg: type + ': ' + msg, line: e.vbLine || 0, detail: '' });
  };

  /* ── 程序结构：登记全局声明、类、过程；执行全局初值；找 Main ── */
  I.runProgram = function (ast) {
    const inits = [], main = [], self = this;
    ast.body.forEach(function (st) { self.collect(st, inits, main, null); });
    inits.forEach(function (st) { self.execDim(st, self.global, null); });
    const m = this.procs.MAIN;
    if (m) { this.callProc(m, [], null, 0, null); return 0; }
    main.forEach(function (st) { self.execTop(st); });
    return 0;
  };
  I.collect = function (st, inits, main, owner) {
    const k = st.k, name = up(st.name || '');
    if (k === 'proc') {                                 /* 同名过程（Overloads）存成数组，调用时按实参类型挑 */
      const prev = this.procs[name];
      if (!prev) this.procs[name] = st; else if (Array.isArray(prev)) prev.push(st); else this.procs[name] = [prev, st];
      if (owner && owner.__cls) st.owner = owner; return;
    }
    if (k === 'propfull') return;                       /* 带 Get/Set 的完整属性：makeClass 已登记 */
    if (k === 'class') {
      const cls = this.makeClass(st); this.types[name] = cls;
      if (up(st.kind) === 'MODULE') st.body.forEach(function (m) { this.collect(m, inits, main, cls); }, this);   /* Module 的成员是全局可见的 */
      return;
    }
    if (k === 'enum') { this.types[name] = this.makeEnum(st); return; }
    if (k === 'namespace') { st.body.forEach(function (m) { this.collect(m, inits, main, owner); }, this); return; }
    if (k === 'prop') { inits.push({ k: 'dim', decls: [{ name: st.name, type: st.type, init: st.init, dims: null, isNew: false, arrInit: null, fromInit: null, withInit: null }], mods: st.mods || [], line: st.line }); return; }
    if (k === 'dim' || k === 'const') { inits.push(st); return; }
    main.push(st);
  };
  I.makeEnum = function (st) {
    const e = { __enum: true, name: st.name, members: Object.create(null), list: [] }; let next = 0;
    st.members.forEach(function (m) { const v = m.value ? Math.trunc(this.evalConst(m.value)) : next; e.members[up(m.name)] = { __enumv: true, name: m.name, v: v, enumName: st.name }; e.list.push(m.name); next = v + 1; }, this);
    return e;
  };
  I.evalConst = function (n) {
    if (n.k === 'num') return n.v;
    if (n.k === 'un') return -this.evalConst(n.a);
    if (n.k === 'bin') { const a = this.evalConst(n.a), b = this.evalConst(n.b); return n.op === '+' ? a + b : n.op === '-' ? a - b : n.op === '*' ? a * b : n.op === '\\' ? Math.trunc(a / b) : n.op === '/' ? a / b : NaN; }
    throw VB.rt(X.InvalidOp, '枚举成员的值必须是常量。', n.line);
  };
  I.makeClass = function (st) {
    const cls = { __cls: true, kind: st.kind, name: st.name, baseName: st.base, fields: Object.create(null), procs: Object.create(null), props: Object.create(null), shared: Object.create(null), sharedInit: false, fieldList: [], line: st.line };
    const self = this, isMod = up(st.kind) === 'MODULE';
    st.body.forEach(function (m) {
      const n = up(m.name || ''), mods = (m.mods || []).map(up);
      if (m.k === 'proc') { m.owner = cls; const prev = cls.procs[n]; if (!prev) cls.procs[n] = m; else if (Array.isArray(prev)) prev.push(m); else cls.procs[n] = [prev, m]; }   /* owner：共享方法里不带类名也能引用本类的共享成员 */
      else if (m.k === 'dim' || m.k === 'const') m.decls.forEach(function (d) {
        cls.fields[up(d.name)] = { decl: d, isConst: m.k === 'const', isShared: mods.indexOf('SHARED') >= 0 || isMod, readOnly: mods.indexOf('READONLY') >= 0 };
        cls.fieldList.push(up(d.name));
      });
      else if (m.k === 'prop') { cls.fields[n] = { decl: { name: m.name, type: m.type, init: m.init, dims: null, isNew: false, arrInit: null, fromInit: null, withInit: null }, isConst: false, isShared: mods.indexOf('SHARED') >= 0 || isMod, readOnly: mods.indexOf('READONLY') >= 0 }; cls.fieldList.push(n); }
      else if (m.k === 'propfull') {                    /* 完整属性：Get 块 = 无参函数，Set 块 = 带一个 value 参数的 Sub */
        const shared = mods.indexOf('SHARED') >= 0 || isMod;
        cls.props[n] = { name: m.name, type: m.type, shared: shared,
          getter: m.getter ? { k: 'proc', kind: 'function', name: m.name, params: [], ret: m.type, body: m.getter, owner: cls, shared: shared, mods: m.mods, line: m.line } : null,
          setter: m.setter ? { k: 'proc', kind: 'sub', name: 'set_' + m.name, params: [{ name: m.setter.param, byRef: false, optional: false, type: m.type, arr: 0, def: null }], ret: null, body: m.setter.body, owner: cls, shared: shared, mods: m.mods, line: m.line } : null };
        cls.fieldList.push(n);
      }
      else if (m.k === 'enum') self.types[up(m.name)] = self.makeEnum(m);
    });
    return cls;
  };
  I.clsOf = function (name) { return name ? this.types[up(name)] : null; };
  /* 在类（含基类链）里找方法 */
  I.findMethod = function (cls, name) {
    const n = up(name);
    for (let c = cls; c; c = this.clsOf(c.baseName)) { const p = c.procs[n]; if (p) return p; }
    return null;
  };

  /* ── 声明 ── */
  /* 变量记录：{v, t, const}。再次执行同一条 Dim：不带初值的不动（VB 局部变量生命周期是整个过程）；带初值的按 VB 语义重新求值并写回同一条记录（保留 ByRef 别名）；Static 只初始化一次 */
  I.execDim = function (s, scope, owner) {
    const isStatic = (s.mods || []).indexOf('STATIC') >= 0 && scope !== this.global;
    const bag = isStatic ? this.staticBag(owner) : scope.vars;
    for (let i = 0; i < s.decls.length; i++) {
      const d = s.decls[i], n = up(d.name);
      const old = bag[n];
      if (old) {
        const hasInit = d.isNew || d.arrInit != null || d.init || d.dims || d.fromInit || d.withInit;
        if (isStatic || s.k === 'const' || !hasInit) continue;
        old.v = this.dimValue(d, scope, d.line);
        continue;
      }
      const isArray = !!d.dims || d.arrInit != null;
      const t = VB.typeOfDecl(d.type, isArray ? 1 : 0);
      const v = this.dimValue(d, scope, d.line);
      const rec = { v: v, t: t, const: s.k === 'const' };
      bag[n] = rec;
      if (bag !== scope.vars) scope.vars[n] = rec;    /* Static 局部变量：既挂在过程上（跨调用保留），也放进本次调用的作用域 */
    }
  };
  /* 一条声明符的初值 */
  I.dimValue = function (d, scope, line) {
    const isArray = !!d.dims || d.arrInit != null;
    const t = VB.typeOfDecl(d.type, isArray ? 1 : 0);
    let v;
    if (d.isNew) v = this.construct(d.type, this.evalArgs(d.ctorArgs), d.line);
    else if (d.arrInit != null) v = this.makeArrayFromInit(d.arrInit, d.type, d.line);
    else if (d.init && d.init.k === 'array' && d.init.items.length && d.init.items[0].k === 'array') v = this.makeArrayFromInit(d.init.items, d.type, d.line);   /* {{1,2},{3,4}}：二维 */
    else if (d.init) v = VB.coerce(this.ev(d.init), t, d.line);                 /* Dim a() As Integer = {1,2,3}：大小由初始值决定 */
    else if (d.dims) {
      const ups = d.dims.map(function (x) { return x.k === 'range' ? this.ev(x.b) : this.ev(x); }, this);
      const lbs = d.dims.map(function (x) { return x.k === 'range' ? this.ev(x.a) : 0; }, this);
      v = this.makeArray(ups, lbs, d.type, d.line);
    }
    else v = VB.defaultOf(t);
    if (d.fromInit) d.fromInit.map(function (x) { VB.lib.seqAdd(v, this.ev(x), d.line); }, this);
    if (d.withInit) d.withInit.forEach(function (w) { this.setMember(v, w.name, this.ev(w.value), d.line); }, this);
    return v;
  };
  I.evalArgs = function (nodes) { return (nodes || []).map(function (a) { return this.ev(a.value); }, this); };
  I.staticBag = function (owner) { if (!owner) return this.global.vars; if (!owner.__statics) owner.__statics = Object.create(null); return owner.__statics; };
  /* Dim a(10)、Dim m(2,3)、Dim a(1 To 5)：括号里写的是上界，元素个数 = 上界 − 下界 + 1 */
  I.makeArray = function (ups, lbs, type, line) {
    const self = this;
    const sizes = ups.map(function (u, i) { return Math.max(0, Math.trunc(u) - Math.trunc(lbs[i] || 0) + 1); });
    const arr = VB.lib.makeArray(sizes, line);
    arr.lb = lbs.map(function (x) { return Math.trunc(x); });
    arr.et = type ? { name: type.name, args: type.args || [], arr: 0 } : null;
    const def = VB.defaultOf(arr.et);
    if (def !== null) {
      if (def && typeof def === 'object') { for (let i = 0; i < arr.data.length; i++) arr.data[i] = VB.defaultOf(arr.et); }   /* 结构体数组的每个元素各是独立实例，不能共用一个默认对象 */
      else arr.data.fill(def);
    }
    return arr;
  };
  I.makeArrayFromInit = function (items, type, line) {
    const self = this;
    let sizes = [items.length], flat = items;
    if (items.length && items[0].k === 'array') {
      flat = [];
      items.forEach(function (row) { if (row.k !== 'array') throw VB.rt(X.InvalidOp, '二维数组的初始值必须都写成 {}。', line); flat.push.apply(flat, row.items); });
      sizes = [items.length, items[0].items.length];
    }
    const arr = VB.lib.makeArray(sizes, line);
    arr.et = type ? { name: type.name, args: type.args || [], arr: 0 } : null;
    arr.data = flat.map(function (x) { return VB.coerce(self.ev(x), arr.et, line); });
    return arr;
  };

  /* ── 语句 ── */
  I.execTop = function (s) { try { this.runStmt(s); } catch (e) { if (e && e.__sig && e.__sig !== 'end' && e.__sig !== 'timeout') throw VB.rt(X.InvalidOp, 'Exit/Continue/Return 只能用在循环或过程内部。', s.line); throw e; } };
  I.runStmt = function (s) {                         /* 执行一条语句 */
    this.tick(s);
    switch (s.k) {
      case 'dim': case 'const': return this.execDim(s, this.scope, this.curProcDef);
      case 'assign': return this.execAssign(s);
      case 'call': return this.evalCall(s, true);
      case 'print': {                                   /* VB6 Print：分号紧挨着、逗号跳到下一个 14 列制表位；正数前面带一个符号位空格；以 ; 或 , 结尾不换行 */
        let txt = '';
        for (let i = 0; i < s.parts.length; i++) {
          const p = s.parts[i], v = this.ev(p.e), u = VB.un ? VB.un(v) : v;
          txt += typeof u === 'number' ? (u >= 0 && !(Object.is(u, -0)) ? ' ' : '') + VB.numStr(u) : this.toDisplay(v);
          if (p.sep === ',') { const stop = Math.floor(txt.length / 14) * 14 + 14; txt += ' '.repeat(Math.max(0, stop - txt.length)); }
        }
        return this.out(txt + (s.noNl ? '' : '\n'));
      }
      case 'if': {
        if (VB.toBool(this.ev(s.cond), s.line)) return this.execBlock(s.then);
        for (let i = 0; i < s.elifs.length; i++) if (VB.toBool(this.ev(s.elifs[i].cond), s.line)) return this.execBlock(s.elifs[i].body);
        if (s.els) return this.execBlock(s.els);
        return;
      }
      case 'select': {
        const x = this.ev(s.expr);
        for (let i = 0; i < s.cases.length; i++) {
          const c = s.cases[i];
          for (let j = 0; j < c.tests.length; j++) {
            const t = c.tests[j], hit = t.kind === 'eq' ? VB.eq(x, this.ev(t.a), s.line)
              : t.kind === 'range' ? (VB.cmp(x, this.ev(t.a), s.line) >= 0 && VB.cmp(x, this.ev(t.b), s.line) <= 0)
              : this.compare(t.op, x, this.ev(t.b), s.line);
            if (hit) return this.execBlock(c.body);
          }
        }
        if (s.els) return this.execBlock(s.els);
        return;
      }
      case 'for': return this.execFor(s);
      case 'foreach': return this.execForEach(s);
      case 'do': {
        for (;;) {
          if (s.pre && !this.condOK(s.pre)) break;
          try { this.execBlock(s.body); } catch (e) { if (e && e.__sig === 'do') break; if (!(e && e.__sig === 'contDo')) throw e; }
          if (s.post && !this.condOK(s.post)) break;
        }
        return;
      }
      case 'while': {
        while (VB.toBool(this.ev(s.cond), s.line)) {
          try { this.execBlock(s.body); } catch (e) { if (e && e.__sig === 'do') break; if (!(e && e.__sig === 'contDo')) throw e; }
        }
        return;
      }
      case 'try': {
        try {
          try { this.execBlock(s.body); }
          catch (e) {
            if (e && e.__sig === 'try') { /* Exit Try：跳出 Try 块 */ }
            else {
              if (!(e && e.__vb)) throw e;
              let handled = false;
              for (let i = 0; i < s.catches.length && !handled; i++) {
                const c = s.catches[i];
                if (this.catchMatches(c, e)) {
                  handled = true;
                  if (c.var) this.scope.vars[up(c.var)] = { v: this.exceptionObject(e), t: null };
                  this.execBlock(c.body);
                }
              }
              if (!handled) throw e;
            }
          }
        } finally { if (s.fin) this.execBlock(s.fin); }
        return;
      }
      case 'throw': throw this.throwValue(this.ev(s.value), s.line);
      case 'exit': throw VB.sig(s.what === 'FOR' ? 'for' : (s.what === 'DO' || s.what === 'WHILE') ? 'do' : (s.what === 'TRY' ? 'try' : 'exitProc'));
      case 'continue': throw VB.sig(s.what === 'FOR' ? 'contFor' : 'contDo');
      case 'return': throw VB.sig('proc', s.value ? this.ev(s.value) : null);
      case 'proc': this.scope.vars[up(s.name)] = { v: { __proc: s, scope: this.scope }, t: null }; return;
      case 'class': this.types[up(s.name)] = this.makeClass(s); return;
      case 'enum': this.types[up(s.name)] = this.makeEnum(s); return;
      case 'namespace': s.body.forEach(function (m) { this.runStmt(m); }, this); return;
      case 'redim': return this.execReDim(s);
      case 'erase': s.names.forEach(function (n) { const r = this.scope.find(up(n)); if (r) r.v = null; }, this); return;
      case 'onerror': { const st = this.modeStack[this.modeStack.length - 1]; if (st) st.mode = s.mode; return; }
      case 'with': {
        this.withStack.push(this.ev(s.obj));
        try { this.execBlock(s.body); } finally { this.withStack.pop(); }
        return;
      }
      case 'using': { this.execDim({ decls: [s.decl], mods: [], k: 'dim', line: s.line }, this.scope, this.curProcDef); return this.execBlock(s.body); }
      case 'block': return this.execBlock(s.body);
      case 'end': throw VB.sig('end', 0);
      case 'label': case 'noop': return;
      default: throw VB.notSupported('语句 ' + s.k, s.line);
    }
  };
  I.condOK = function (c) { const t = VB.toBool(this.ev(c.cond), 0); return c.neg ? !t : t; };
  I.execBlock = function (list) {
    const mode = this.modeStack[this.modeStack.length - 1];
    for (let i = 0; i < list.length; i++) {
      if (mode && mode.mode === 'resumeNext') {        /* On Error Resume Next：本过程里出错就记下 Err 继续往下走 */
        try { this.runStmt(list[i]); } catch (e) { if (e && e.__vb) { this.errObj.Number = e.vbNumber || 5; this.errObj.Description = e.message; continue; } throw e; }
      } else this.runStmt(list[i]);
    }
  };
  I.execFor = function (s) {
    const start = VB.toNum(this.ev(s.from), s.line), end = VB.toNum(this.ev(s.to), s.line);
    const step = s.step ? VB.toNum(this.ev(s.step), s.line) : 1;
    if (step === 0) throw VB.rt(X.Argument, 'Step 不能为 0。', s.line);
    let i = start;
    for (;;) {
      if (step > 0 ? i > end : i < end) break;
      this.assign(s.var, i);
      try { this.execBlock(s.body); } catch (e) { if (e && e.__sig === 'for') break; if (!(e && e.__sig === 'contFor')) throw e; }
      i = i + step;
    }
    this.assign(s.var, i);                            /* 循环结束后计数器停在"第一个越界的值"上，和 VB 一致 */
  };
  I.execForEach = function (s) {
    const coll = this.ev(s.coll);
    const items = coll && coll.__dict ? VB.lib.dictEntries(coll) : VB.lib.seqItems(coll, s.line);   /* Dictionary 的 For Each 枚举的是 KeyValuePair（.NET 语义） */
    for (let i = 0; i < items.length; i++) {
      this.assign(s.var, items[i]);
      try { this.execBlock(s.body); } catch (e) { if (e && e.__sig === 'for') break; if (!(e && e.__sig === 'contFor')) throw e; }
    }
  };
  I.execReDim = function (s) {
    for (let i = 0; i < s.targets.length; i++) {
      const t = s.targets[i], line = s.line;
      const ups = t.dims.map(function (x) { return x.k === 'range' ? this.ev(x.b) : this.ev(x); }, this);
      const lbs = t.dims.map(function (x) { return x.k === 'range' ? this.ev(x.a) : 0; }, this);
      let old = null; try { old = this.ev(t.target); } catch (e) { old = null; }
      const rec = t.target.k === 'id' ? this.scope.find(up(t.target.name)) : null;
      const elemType = old && old.__arr && old.et ? old.et : (rec && rec.t && rec.t.arr ? { name: rec.t.name, args: rec.t.args, arr: 0 } : null);
      const arr = this.makeArray(ups, lbs, elemType ? { name: elemType.name, args: elemType.args } : null, line);
      if (s.preserve && old && old.__arr) for (let k = 0; k < Math.min(old.data.length, arr.data.length); k++) arr.data[k] = old.data[k];
      this.assign(t.target, arr);
    }
  };
  I.exceptionObject = function (e) { return { __obj: true, cls: null, exc: e, f: { MESSAGE: e.message, INNEREXCEPTION: null }, typeName: e.vbType || X.Exception }; };
  I.catchMatches = function (c, e) {
    if (!c.type) return true;
    const n = up(c.type.name), t = e.vbType || '', short = up(t.split('.').pop());   /* 短名或全名都行：Catch ex As IndexOutOfRangeException */
    return n === 'EXCEPTION' || n === 'SYSTEM.EXCEPTION' || short === n || up(t) === n;
  };
  I.throwValue = function (v, line) {
    if (v && v.__obj && v.exc) { v.exc.vbLine = line; return v.exc; }
    if (v && v.__obj && v.cls) { const tos = this.findMethod(v.cls, 'ToString'); return VB.rt(X.Exception, tos ? VB.toStr(this.callProc(tos, [], v, line, v)) : v.cls.name, line); }
    return VB.rt(X.Exception, VB.toStr(v), line);
  };

  /* ── 过程调用 ── */
  /* argNodes：实参的 AST [{name, value}]（ByRef 参数要对应到调用方的变量，才能把改动带回去）；thisObj：Me。
     实参的值必须在"调用方"的作用域里求出来——所以先于切换作用域完成。 */
  I.callProc = function (def, argNodes, self, line, thisObj, parentScope) {
    if (++this.depth > 2500) { this.depth--; throw VB.sig('recursion'); }
    argNodes = argNodes || [];
    const params = def.params || [], caller = this.scope;
    const bind = [];                                  /* bind[i] = { p, given, v } */
    for (let i = 0; i < params.length; i++) {
      const p = params[i], pn = up(p.name);
      let given = (argNodes[i] && !argNodes[i].name && !argNodes[i].omitted) ? argNodes[i] : null;
      if (!given) for (let j = 0; j < argNodes.length; j++) if (argNodes[j] && argNodes[j].name && up(argNodes[j].name) === pn) { given = argNodes[j]; break; }
      if (p.optional === 'params') {                  /* ParamArray：其余位置参数打包成数组 */
        const rest = [];
        for (let j = i; j < argNodes.length; j++) if (argNodes[j] && !argNodes[j].name && !argNodes[j].omitted) rest.push(this.ev(argNodes[j].value));
        const arr = VB.lib.makeArray([rest.length], line); arr.data = rest;
        bind.push({ p: p, arr: arr });
        break;
      }
      let v;
      if (given) v = this.ev(given.value);
      else if (p.def != null) v = this.ev(p.def);
      else if (p.optional) v = VB.defaultOf(VB.typeOfDecl(p.type, p.arr));
      else throw VB.rt(X.Argument, '过程“' + def.name + '”缺少参数“' + p.name + '”。', line);
      bind.push({ p: p, given: given, v: v });
    }
    const scope = new Scope(parentScope || this.global), saveScope = this.scope, saveSelf = this.self, saveDef = this.curProcDef, saveName = this.curProcName;
    /* Static 局部变量：挂在过程定义上，每次调用都把同一个变量记录放进作用域（改动会保留到下一次调用） */
    if (def.__statics) for (const k in def.__statics) scope.vars[k] = def.__statics[k];
    this.scope = scope; this.self = thisObj || self || null;
    this.curProcDef = def; this.curProcName = def.name; this.modeStack.push({ mode: null });
    const writeBack = [];
    for (let i = 0; i < bind.length; i++) {
      const b = bind[i], p = b.p, pn = up(p.name), pt = VB.typeOfDecl(p.type, p.arr);
      if (b.arr) { scope.vars[pn] = { v: b.arr, t: T('Object', 1) }; continue; }
      if (p.byRef && b.given) {
        /* ByRef：实参是普通变量时，形参直接共用它的变量记录（子过程里的改动调用方看得见）；
           是数组元素/字段等位置时先传值，调用结束再写回 */
        const rec = this.refRecord(b.given.value, caller);
        if (rec && !rec.const) { scope.vars[pn] = rec; continue; }
        scope.vars[pn] = { v: b.v, t: pt };
        writeBack.push({ node: b.given.value, rec: scope.vars[pn] });
      } else scope.vars[pn] = { v: VB.coerce(b.v, pt, line), t: pt };
    }
    if (def.kind === 'function') { const rt = VB.typeOfDecl(def.ret); scope.vars[up(def.name)] = { v: VB.defaultOf(rt), t: rt, isRet: true }; }
    let result = null, hasResult = false;
    try { this.execBlock(def.body); }
    catch (e) { if (!(e && (e.__sig === 'proc' || e.__sig === 'exitProc'))) throw e; if (e.__sig === 'proc') { result = e.value; hasResult = true; } }   /* Exit Function 不带值：返回以过程名命名的隐式返回变量的当前值 */
    finally {
      this.depth--; this.scope = saveScope; this.self = saveSelf; this.curProcDef = saveDef; this.curProcName = saveName; this.modeStack.pop();
    }
    for (let i = 0; i < writeBack.length; i++) this.assign(writeBack[i].node, writeBack[i].rec.v, line);
    if (def.kind === 'function') return hasResult ? VB.coerce(result, VB.typeOfDecl(def.ret), line) : scope.vars[up(def.name)].v;
    return null;
  };
  /* 表达式若是一个普通变量，返回它的变量记录（在 scope 里找） */
  I.refRecord = function (node, scope) {
    if (node.k !== 'id') return null;
    const s = scope || this.scope, name = up(node.name);
    for (let x = s; x; x = x.parent) if (x.vars[name]) return x.vars[name];
    return null;
  };

  /* ── 构造（New）── */
  I.construct = function (type, args, line) {
    const n = up(type.name);
    const user = this.types[n];
    if (user && user.__cls) { const inst = { __obj: true, cls: user, f: Object.create(null) }; this.initInstance(inst, args, line); return inst; }
    if (user && user.__enum) throw VB.rt(X.InvalidOp, '不能 New 一个枚举。', line);
    const mk = VB.lib.ctors[n] || VB.lib.ctors[type.name] || (n.indexOf('SYSTEM.') < 0 ? VB.lib.ctors['SYSTEM.' + n] : null);   /* Imports System 之后写的 Text.StringBuilder 也认 */
    if (mk) return mk.call(this, args, line, type);
    if (n === 'OBJECT' || n === 'SYSTEM.OBJECT') return { __obj: true, cls: null, f: Object.create(null) };
    throw VB.rt(X.InvalidOp, '无法构造类型“' + type.name + '”（这个解释器不认识它）。', line);
  };
  I.initInstance = function (inst, args, line) {
    const argNodes = (args || []).map(function (a) { return { name: null, value: { k: 'lit', v: a, line: line } }; });
    const chain = [];                                   /* 先基类后本类初始化字段 */
    for (let c = inst.cls; c; c = this.clsOf(c.baseName)) { chain.push(c); if (!c.baseName) break; }
    chain.reverse().forEach(function (c) {
      c.fieldList.forEach(function (fn) {
        const fd = c.fields[fn];
        if (!fd || fd.isShared) return;
        const d = fd.decl;
        let v = VB.defaultOf(VB.typeOfDecl(d.type, d.dims ? 1 : 0));
        if (d.isNew) v = this.construct(d.type, this.evalArgs(d.ctorArgs), line);
        else if (d.init) v = this.ev(d.init);
        else if (d.arrInit) v = this.makeArrayFromInit(d.arrInit, d.type, line);
        else if (d.dims) { v = this.makeArray(d.dims.map(function (x) { return x.k === 'range' ? this.ev(x.b) : this.ev(x); }, this), d.dims.map(function (x) { return x.k === 'range' ? this.ev(x.a) : 0; }, this), d.type, line); }
        inst.f[fn] = VB.coerce(v, VB.typeOfDecl(d.type, d.dims ? 1 : 0), line);
      }, this);
    }, this);
    const ctor = this.pickOverload(this.findMethod(inst.cls, 'New'), argNodes);
    if (ctor) this.callProc(ctor, argNodes, null, line, inst);
    else if (args && args.length) throw VB.rt(X.Argument, '类“' + inst.cls.name + '”没有带参数的构造函数。', line);
  };
  /* Shared（共享）字段第一次用到时统一初始化 */
  I.sharedOf = function (cls) {
    if (!cls.sharedInit) {
      cls.sharedInit = true;
      const self = this;
      cls.fieldList.forEach(function (fn) {
        const fd = cls.fields[fn];
        if (!fd || !fd.isShared) return;
        const d = fd.decl;
        let v = VB.defaultOf(VB.typeOfDecl(d.type, d.dims ? 1 : 0));
        if (d.isNew) v = self.construct(d.type, self.evalArgs(d.ctorArgs), d.line || cls.line);
        else if (d.init) v = self.ev(d.init);
        else if (d.arrInit) v = self.makeArrayFromInit(d.arrInit, d.type, cls.line);
        cls.shared[fn] = { v: VB.coerce(v, VB.typeOfDecl(d.type, d.dims ? 1 : 0), cls.line), t: VB.typeOfDecl(d.type, d.dims ? 1 : 0), const: fd.isConst };
      });
    }
    return cls.shared;
  };
  VB.Interp = Interp;
  /* Structure 是值类型：变量声明出来就是"已初始化的实例"（不是 Nothing），赋值/传参时按值复制 */
  VB.userTypeHooks = {
    isStruct: function (t) { const u = VB.curInterp && VB.curInterp.types[up(t.name)]; return !!(u && u.__cls && up(u.kind) === 'STRUCTURE'); },
    newStruct: function (t, line) { return VB.curInterp.construct(t, [], line); },
    clone: function (v) { return { __obj: true, cls: v.cls, f: Object.assign(Object.create(null), v.f) }; }
  };
})();
