'use strict';
/* HTML速跑 · VB 解释器 ③ 求值核心：表达式、成员访问、调用、赋值
   （挂在 Interp.prototype 上；内置函数与类型在 vb-4-stdlib.js，通过 VB.lib / VB.* 调用） */
window.VB = window.VB || {};
(function () {
  const up = function (s) { return String(s).toUpperCase(); };
  const X = VB.X, rt = VB.rt;
  const hasOwn = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };   /* 字段表是无原型对象，不能直接用 o.hasOwnProperty */
  const I = VB.Interp.prototype;                     /* vb-3-interp.js 导出的 VB.Interp */
  I.toDisplay = function (v) { return VB.toStr(v); };

  /* ─────────── 表达式求值 ─────────── */
  I.ev = function (n) {                              /* 对一个 AST 节点求值（纯解释，不是 eval） */
    switch (n.k) {
      case 'lit': case 'num': case 'str': case 'char': case 'date': case 'bool': return n.v;
      case 'nothing': return null;
      case 'id': return this.evalId(n);
      case 'me': return this.self;
      case 'withobj': return this.withStack.length ? this.withStack[this.withStack.length - 1] : null;
      case 'member': return this.evalMember(n);
      case 'call': return this.evalCall(n, false);
      case 'new': return this.evalNew(n);
      case 'query': return this.evalQuery(n);
      case 'array': {
        const self = this, items = n.items.map(function (x) { return self.ev(x); });
        const arr = VB.lib.makeArray([items.length], n.line); arr.data = items; return arr;
      }
      case 'bin': {
        const op = n.op, a = this.ev(n.a);
        if (op === 'AndAlso') return VB.toBool(a, n.line) ? VB.toBool(this.ev(n.b), n.line) : false;
        if (op === 'OrElse') return VB.toBool(a, n.line) ? true : VB.toBool(this.ev(n.b), n.line);
        if (op === '??') return (a === null || a === undefined) ? this.ev(n.b) : a;
        return VB.binop(op, a, this.ev(n.b), n.line);
      }
      case 'un': {
        const v = this.ev(n.a);
        if (n.op === 'Not') { if (typeof v === 'boolean') return !v; if (typeof v === 'number') return ~v; if (v === null) throw rt(X.NullRef, '未将对象引用设置到对象的实例。', n.line); return !VB.toBool(v, n.line); }
        return -VB.toNum(v, n.line);
      }
      case 'like': return VB.likeMatch(VB.toStr(this.ev(n.a)), VB.toStr(this.ev(n.b)));
      case 'is': {
        const a = this.ev(n.a), b = this.ev(n.b), same = (a === null || a === undefined) && (b === null || b === undefined) || a === b;
        return n.neg ? !same : same;
      }
      case 'typeof': return this.isInstanceOf(this.ev(n.x), n.type, n.line) !== !!n.neg;
      case 'ifexpr': return VB.toBool(this.ev(n.c), n.line) ? this.ev(n.a) : this.ev(n.b);
      case 'ctype': return VB.cast(this.ev(n.x), n.type, this, n.try, n.line);
      case 'gettype': return this.typeObject(n.type, n.line);
      case 'addressof': return this.resolveCallable(n.target, n.line);
      case 'lambda': return { __lambda: n, scope: this.scope, self: this.self };
      case 'istr': {
        const self = this;
        return n.parts.map(function (p) { return p.lit != null ? p.lit : VB.formatValue(self.ev(p.expr), p.fmt || '', p.align || 0, p.expr.line); }).join('');
      }
      default: throw rt(X.InvalidOp, '无法求值的表达式：' + n.k, n.line);
    }
  };

  /* 名字解析：变量 → 过程（无参函数直接调用）→ 内置函数/常量 → 类型名/命名空间 */
  I.evalId = function (n) {
    const name = up(n.name), rec = this.scope.find(name);
    if (rec) {
      if (rec.v && (rec.v.__lambda || rec.v.__proc)) return rec.v;       /* 委托/lambda 变量 */
      return rec.v;
    }
    if (name === 'ERR') return { __err: this.errObj };
    if (n.isType && VB.lib.names[name]) return VB.lib.names[name];      /* 写成关键字的类型名（String、Integer…）一定按类型解析，哪怕同名函数存在 */
    /* 类的方法里可以不带 Me. 直接引用本类的成员：实例字段 → 属性 → 方法（无参函数直接调用）→ 共享字段 */
    if (this.self && this.self.cls && hasOwn(this.self.f, name)) return this.self.f[name];
    const owner = this.ownerClass();
    if (owner) {
      const pr = this.findProp(owner, name);
      if (pr) return this.readProp(pr, this.self, n.line);
      const om = this.pickOverload(this.findMethod(owner, name), null);
      if (om) return om.kind === 'function' && !om.params.some(function (p) { return !p.optional; }) ? this.callProc(om, [], this.self || null, n.line, this.self || null) : { __proc: om, self: this.self || null };
      const sf = this.sharedField(owner, name);
      if (sf) return sf.v;
    }
    if (this.procs[name]) {
      const def = this.pickOverload(this.procs[name], null);
      if (def.kind === 'function' && !def.params.some(function (p) { return !p.optional; })) return this.callProc(def, [], null, n.line, null);
      return { __proc: def, self: null };
    }
    if (VB.lib.globalFuncs[name]) {
      const f = VB.lib.globalFuncs[name];
      return typeof f === 'function' ? (f.noArgs ? f.call(this, [], n.line, []) : f) : f;
    }
    if (this.types[name]) return this.types[name].__cls ? { __typeobj: this.types[name] } : this.types[name];
    if (VB.lib.names[name]) return VB.lib.names[name];
    throw rt('BC30451', '未声明“' + n.name + '”。它可能无法访问，因为它的保护级别。', n.line);
  };
  /* 把 AddressOf 的目标、或"当作值用"的过程，解析成可调用对象 */
  I.resolveCallable = function (t, line) {
    if (t.k === 'id') {
      const rec = this.scope.find(up(t.name));
      if (rec && rec.v && (rec.v.__lambda || rec.v.__proc)) return rec.v;
      if (this.procs[up(t.name)]) return { __proc: this.pickOverload(this.procs[up(t.name)], null), self: null };
      if (VB.lib.globalFuncs[up(t.name)]) return VB.lib.globalFuncs[up(t.name)];
    }
    if (t.k === 'member') return this.evalMember(t);
    throw rt(X.InvalidOp, '需要过程名。', line);
  };
  /* 类型对象：用户类/枚举，或内置类型 */
  I.typeObject = function (type, line) {
    const n = up(type.name);
    if (this.types[n]) return this.types[n].__cls ? { __typeobj: this.types[n] } : this.types[n];
    if (VB.lib.names[n]) return VB.lib.names[n];
    throw rt('BC30002', '未定义类型“' + type.name + '”。', line);
  };
  /* TypeOf x Is T */
  I.isInstanceOf = function (v, type, line) {
    const n = up(type.name);
    if (n === 'OBJECT') return true;
    if (v === null || v === undefined) return false;
    if (n === 'STRING') return typeof v === 'string';
    if (n === 'DOUBLE' || n === 'SINGLE' || n === 'DECIMAL') return typeof v === 'number';
    if (INT_NAMES[n]) return typeof v === 'number' && Number.isInteger(v) && v >= INT_NAMES[n][0] && v <= INT_NAMES[n][1];
    if (n === 'BOOLEAN') return typeof v === 'boolean';
    if (n === 'DATE' || n === 'DATETIME') return v instanceof Date;
    if (n === 'ARRAY') return !!v.__arr;
    if (n === 'EXCEPTION') return !!(v.__obj && v.exc);
    if (n === 'CHAR') return typeof v === 'string' && v.length === 1;
    if (v.__obj && v.cls) { for (let c = v.cls; c; c = this.clsOf(c.baseName)) if (up(c.name) === n) return true; return false; }
    return false;
  };
  const INT_NAMES = { BYTE: [0, 255], SBYTE: [-128, 127], SHORT: [-32768, 32767], USHORT: [0, 65535], INTEGER: [VB.INT_MIN, VB.INT_MAX], UINTEGER: [0, 4294967295], LONG: [-VB.LONG_MAX, VB.LONG_MAX], ULONG: [0, VB.LONG_MAX * 2] };

  /* ─────────── 成员访问 ─────────── */
  /* MyBase：同一个实例，但从基类的角度去找成员 */
  I.baseView = function () {
    if (!this.self || !this.self.cls || !this.self.cls.baseName) return this.self;
    const b = this.clsOf(this.self.cls.baseName);
    return b ? { __obj: true, cls: b, f: this.self.f, real: this.self.real || this.self } : this.self;
  };
  /* 成员访问左侧的对象：MyBase.X 从基类找；Array.X / String.X 这类"既是类型名又是函数名"的名字，带点时按类型算 */
  I.objFor = function (node) {
    if (node.k === 'me' && node.base) return this.baseView();
    if (node.k === 'id' && !node.isType) {
      const nm = up(node.name);
      if (VB.lib.names[nm] && !this.scope.find(nm) && !this.procs[nm] && typeof VB.lib.globalFuncs[nm] === 'function') return VB.lib.names[nm];
    }
    return this.ev(node);
  };
  I.evalMember = function (n) {
    let obj;
    if (n.obj.k === 'withobj') {
      obj = null;
      for (let i = this.withStack.length - 1; i >= 0; i--) if (this.hasMember(this.withStack[i], n.name)) { obj = this.withStack[i]; break; }
      if (obj === null) obj = this.withStack.length ? this.withStack[this.withStack.length - 1] : null;
    } else obj = this.objFor(n.obj);
    if (n.bang) {                                     /* a!key → 字典/默认属性 */
      if (obj && obj.__dict) return obj.map.get(VB.mapKey(n.name));
      if (obj && obj.__obj) return obj.f[up(n.name)];
      throw rt(X.InvalidOp, '「!」只能用于字典或对象。', n.line);
    }
    return this.getMember(obj, n.name, n.line);
  };
  I.hasMember = function (obj, name) {
    try { const m = this.getMemberRaw(obj, name, 0); return m !== undefined; } catch (e) { return false; }
  };
  /* 取成员：属性直接返回值；方法返回"绑定后的可调用对象"；无参函数成员直接调用（VB 允许省略括号） */
  I.getMember = function (obj, name, line) {
    const m = this.getMemberRaw(obj, name, line);
    if (m && m.autoCall) return this.invokeCallable(m, [], line, []);
    return m;
  };
  I.getMemberRaw = function (obj, name, line) {
    const n = up(name);
    if (obj === null || obj === undefined) throw rt(X.NullRef, '未将对象引用设置到对象的实例。', line);
    if (typeof obj === 'string') return VB.lib.stringMember(obj, n, line);
    if (typeof obj === 'number' || typeof obj === 'boolean') return VB.lib.primMember(obj, n, line);
    if (obj.__arr) return VB.lib.arrayMember.call(this, obj, n, line);
    if (obj.__enumv) {
      if (n === 'TOSTRING') { const f = function () { return obj.name; }; f.autoCall = true; return f; }   /* c.ToString() 和不带括号的 c.ToString 都给出成员名 */
      throw rt(X.MissingMember, '“' + obj.enumName + '”没有成员“' + name + '”。', line);
    }
    if (obj.__err) {                                  /* Err 对象：Number / Description / Clear / Raise */
      if (n === 'NUMBER') return obj.__err.Number;
      if (n === 'DESCRIPTION') return obj.__err.Description;
      if (n === 'SOURCE') return obj.__err.Source || '';
      if (n === 'CLEAR') return function () { obj.__err.Number = 0; obj.__err.Description = ''; obj.__err.Source = ''; return null; };
      if (n === 'RAISE') return function (a, ln) { const num = a[0] == null ? 5 : Math.trunc(VB.toNum(a[0], ln)); throw rt('System.Exception(' + num + ')', a.length > 2 && a[2] != null ? VB.toStr(a[2]) : a.length > 1 && VB.toStr(a[1]) || '应用程序定义的错误', ln); };
      throw rt(X.MissingMember, '“Err”没有成员“' + name + '”。', line);
    }
    if (obj.__lambda || obj.__proc) throw rt(X.InvalidOp, '方法是过程，必须调用（加括号）。', line);
    if (obj.__obj && obj.exc) {
      if (n === 'MESSAGE') return obj.exc.message;
      if (n === 'INNEREXCEPTION') return null;
      if (n === 'PARAMNAME') return obj.f.PARAMNAME === undefined ? null : obj.f.PARAMNAME;
      if (n === 'TOSTRING') return (obj.exc.vbType || X.Exception) + ': ' + obj.exc.message;
      if (n === 'SOURCE' || n === 'STACKTRACE' || n === 'TARGETSITE') return n === 'STACKTRACE' ? '   在 ' + (this.curProcName || '<主程序>') + '() 的第 ' + (obj.exc.vbLine || 0) + ' 行' : '';
      if (n === 'GETTYPE') return { __typeName: obj.exc.vbType || X.Exception };
      throw rt(X.MissingMember, '“Exception”没有成员“' + name + '”。', line);
    }
    if (obj.__obj) {                                  /* 用户类的实例：字段 → 属性 → 方法链 */
      if (hasOwn(obj.f, n)) return obj.f[n];
      const pr = this.findProp(obj.cls, n);
      if (pr) return this.readProp(pr, obj, line);
      const def = this.pickOverload(this.findMethod(obj.cls, n), null);
      if (def) return def.kind === 'function' && !def.params.some(function (p) { return !p.optional; }) ? { __proc: def, self: obj, autoCall: true } : { __proc: def, self: obj };
      if (n === 'GETTYPE') return { __typeobj: obj.cls };
      if (n === 'TOSTRING') return { __proc: { kind: 'function', name: 'ToString', params: [], body: [{ k: 'return', value: { k: 'str', v: obj.cls.name } }] }, self: obj, autoCall: true };
      if (n === 'EQUALS') return function (args) { return obj === args[0]; };
      if (n === 'GETHASHCODE') return function () { return 0; };
      throw rt(X.MissingMember, '“' + (obj.cls ? obj.cls.name : 'Object') + '”没有成员“' + name + '”。', line);
    }
    if (obj.__cls) {                                  /*类名.共享成员 / Module.成员 / 嵌套类型 */
      if (n === 'NAME') return obj.name;              /* GetType(Circle).Name */
      const bag = this.sharedOf(obj);
      if (bag[n]) return bag[n].v;
      const pr = this.findProp(obj, n);
      if (pr && pr.shared) return this.readProp(pr, null, line);
      const def = this.pickOverload(this.findMethod(obj, n), null);
      if (def) return { __proc: def, self: null };
      if (this.types[n]) return this.types[n].__cls ? { __typeobj: this.types[n] } : this.types[n];
      throw rt(X.MissingMember, '“' + obj.name + '”没有共享成员“' + name + '”。', line);
    }
    if (obj.__typeobj) return this.getMemberRaw(obj.__typeobj, name, line);   /* 类对象本身就是 {__cls}，直接进去找共享成员 */
    if (obj.__kvp) {                                    /* Dictionary 的 For Each 项：KeyValuePair(Of K, V) */
      if (n === 'KEY') return obj.key;
      if (n === 'VALUE') return obj.value;
      if (n === 'TOSTRING') return '[' + VB.toStr(obj.key) + ', ' + VB.toStr(obj.value) + ']';
      throw rt(X.MissingMember, '“KeyValuePair”没有成员“' + name + '”。', line);
    }
    if (obj.__enum) {
      const m = obj.members[n];
      if (m) return m;
      if (n === 'GETVALUES' || n === 'GETNAMES') return function (args, line2) {
        const arr = VB.lib.makeArray([obj.list.length], line2);
        arr.data = n === 'GETNAMES' ? obj.list.slice() : obj.list.map(function (k) { return obj.members[up(k)]; });
        return arr;
      };
      throw rt(X.MissingMember, '枚举“' + obj.name + '”没有成员“' + name + '”。', line);
    }
    if (obj.__typeName) return VB.lib.typeMember(obj.__typeName, n, line);
    if (obj.__ns) return VB.lib.nsMember(obj, n, line);
    if (obj.__list || obj.__dict || obj.__sb || obj.__random || obj.__queue || obj.__stack || obj.__set || obj.__hs || obj.__timespan) return VB.lib.objMember.call(this, obj, n, line);
    if (obj instanceof Date) return VB.lib.dateMember(obj, n, line);
    if (obj.__bound) throw rt(X.InvalidOp, '不能对方法再取成员。', line);
    throw rt(X.MissingMember, '类型“' + VB.typeName(obj) + '”没有成员“' + name + '”。', line);
  };
  /* 给成员赋值：obj.Field = v */
  I.setMember = function (obj, name, v, line) {
    const n = up(name);
    if (obj === null || obj === undefined) throw rt(X.NullRef, '未将对象引用设置到对象的实例。', line);
    if (obj.__obj) {
      if (obj.exc) throw rt(X.InvalidOp, '异常对象的属性是只读的。', line);
      if (hasOwn(obj.f, n)) {
        const fd0 = this.fieldDecl(obj.cls, n);
        if (fd0 && fd0.readOnly && !(this.curProcDef && up(this.curProcDef.name) === 'NEW' && this.curProcDef.owner === obj.cls)) throw rt(X.InvalidOp, '属性“' + name + '”是只读的（ReadOnly 属性只能在本类的构造函数里赋值）。', line);
        obj.f[n] = v; return;
      }
      const pr = this.findProp(obj.cls, n);
      if (pr) return this.writeProp(pr, obj, v, line);
      const setter = this.findMethod(obj.cls, 'set_' + n);
      if (setter) { this.callProc(setter, [{ name: null, value: { k: 'lit', v: v, line: line } }], null, line, obj); return; }
      const fd = this.fieldDecl(obj.cls, n);
      if (fd) { obj.f[n] = VB.coerce(v, VB.typeOfDecl(fd.decl.type, fd.decl.dims ? 1 : 0), line); return; }
      obj.f[n] = v; return;                            /* Option Strict Off：动态加字段 */
    }
    if (obj.__cls) { const bag = this.sharedOf(obj); if (bag[n]) { if (bag[n].const) throw rt(X.InvalidOp, '常量不能作为赋值目标。', line); bag[n].v = VB.coerce(v, bag[n].t, line); return; } const pr = this.findProp(obj, n); if (pr && pr.shared) return this.writeProp(pr, null, v, line); throw rt(X.MissingMember, '“' + obj.name + '”没有共享成员“' + name + '”。', line); }
    if (obj.__list || obj.__dict || obj.__sb || obj.__set || obj.__queue || obj.__stack) return VB.lib.objSet(obj, n, v, line);
    throw rt(X.MissingMember, '不能给“' + name + '”赋值。', line);
  };
  /* 当前方法所属的类（实例方法里是 Me 的类，共享方法里是过程的 owner） */
  I.ownerClass = function () {
    if (this.self && this.self.cls) return this.self.real ? this.self.real.cls : this.self.cls;   /* MyBase 视图：仍按真实对象的类找成员 */
    const d = this.curProcDef;
    return d && d.owner && d.owner.__cls ? d.owner : null;
  };
  /* 沿继承链找共享字段（派生类的方法里可以直接用基类的 Shared 成员） */
  I.sharedField = function (cls, name) {
    for (let c = cls; c; c = this.clsOf(c.baseName)) { const bag = this.sharedOf(c); if (bag[name]) return bag[name]; }
    return null;
  };
  I.fieldDecl = function (cls, n) { for (let c = cls; c; c = this.clsOf(c.baseName)) if (c.fields[n]) return c.fields[n]; return null; };
  /* 带 Get/Set 的完整属性：沿继承链找 */
  I.findProp = function (cls, name) { if (!cls) return null; const n = up(name); for (let c = cls; c; c = this.clsOf(c.baseName)) if (c.props && c.props[n]) return c.props[n]; return null; };
  I.readProp = function (pr, obj, line) {
    if (!pr.getter) throw rt(X.InvalidOp, '属性“' + pr.name + '”是只写的（WriteOnly），不能读取。', line);
    if (!obj) throw rt(X.NullRef, '未将对象引用设置到对象的实例。', line);
    return this.callProc(pr.getter, [], obj, line, obj);
  };
  I.writeProp = function (pr, obj, v, line) {
    if (!pr.setter) throw rt(X.InvalidOp, '属性“' + pr.name + '”是只读的（ReadOnly），不能赋值。', line);
    if (!obj) throw rt(X.NullRef, '未将对象引用设置到对象的实例。', line);
    this.callProc(pr.setter, [{ name: null, value: { k: 'lit', v: v, line: line } }], obj, line, obj);
  };

  /* ── 重载决议（简化版）：同名过程有多个时，按实参的静态类型和形参类型"像不像"挑最合适的 ── */
  const CAT = function (name) { const n = up(name || '').split('.').pop(); if (INT_NAMES[n]) return 'int'; if (n === 'DOUBLE' || n === 'SINGLE' || n === 'DECIMAL') return 'num'; if (n === 'STRING') return 'str'; if (n === 'BOOLEAN') return 'bool'; if (n === 'DATE' || n === 'DATETIME') return 'date'; if (n === 'CHAR') return 'char'; if (n === 'OBJECT') return 'any'; return 'other'; };
  const catOfVal = function (v) { return typeof v === 'number' ? (Number.isInteger(v) ? 'int' : 'num') : typeof v === 'string' ? 'str' : typeof v === 'boolean' ? 'bool' : v instanceof Date ? 'date' : v === null || v === undefined ? 'null' : 'other'; };
  I.staticCat = function (node) {                       /* 不求值地估计一个实参表达式的类型（避免副作用被执行两次） */
    if (!node) return 'none';
    switch (node.k) {
      case 'num': return Number.isInteger(node.v) ? 'int' : 'num';
      case 'str': return 'str'; case 'istr': return 'str'; case 'char': return 'char'; case 'bool': return 'bool'; case 'date': return 'date'; case 'nothing': return 'null';
      case 'lit': return catOfVal(node.v);
      case 'un': return this.staticCat(node.a);
      case 'id': { const r = this.scope.find(up(node.name)); if (!r) return 'other'; if (r.t && r.t.name) return CAT(r.t.name); return catOfVal(r.v); }
      default: return 'other';
    }
  };
  I.pickOverload = function (cands, argNodes) {
    if (!cands || !Array.isArray(cands)) return cands;
    if (cands.length === 1) return cands[0];
    const self = this, nodes = (argNodes || []).filter(function (a) { return a && !a.name; });
    let best = cands[0], bestScore = -Infinity;
    cands.forEach(function (def) {
      let score = 0;
      const required = def.params.filter(function (p) { return !p.optional; }).length;
      const hasParams = def.params.some(function (p) { return p.optional === 'params'; });
      if (nodes.length < required || (!hasParams && nodes.length > def.params.length)) score -= 100;   /* 参数个数不对：基本不考虑 */
      nodes.forEach(function (a, i) {
        const p = def.params[Math.min(i, def.params.length - 1)];
        const pc = !p || (p.optional === 'params' && i >= def.params.length - 1) ? 'any' : CAT(p.type && p.type.name), ac = self.staticCat(a.value);
        score += pc === 'any' || ac === 'other' || ac === 'none' ? 1 : pc === ac ? 2 : (pc === 'num' && ac === 'int') ? 1 : -1;
      });
      if (score > bestScore) { bestScore = score; best = def; }
    });
    return best;
  };

  /* ── LINQ 查询表达式 ── */
  I.evalQuery = function (n) {
    const self = this, line = n.line, scope = new VB.Scope(this.scope), save = this.scope;
    const names = [];                                   /* 当前可见的范围变量 */
    let rows = [[]];
    const bind = function (row) { for (let i = 0; i < names.length; i++) scope.vars[names[i]] = { v: row[i], t: null }; };
    this.scope = scope;
    try {
      for (let ci = 0; ci < n.clauses.length; ci++) {
        const c = n.clauses[ci];
        bind(rows[0] || []);
        if (c.c === 'from') {
          c.srcs.forEach(function (s) {
            const src = self.ev(s.src);
            const items = src && src.__dict ? VB.lib.dictEntries(src) : VB.lib.seqItems(src, line) || [];
            const next = [];
            rows.forEach(function (r) { items.forEach(function (it) { next.push(r.concat([it])); }); });
            rows = next; names.push(up(s.name));
          });
        } else if (c.c === 'where') rows = rows.filter(function (r) { bind(r); return VB.toBool(self.ev(c.e), line); });
        else if (c.c === 'order') {
          const keys = c.keys.slice();
          rows = rows.map(function (r, i) { bind(r); return { r: r, i: i, k: keys.map(function (k) { return self.ev(k.e); }) }; }).sort(function (a, b) {
            for (let j = 0; j < keys.length; j++) { const cmp = VB.cmp(a.k[j], b.k[j], line); if (cmp !== 0) return keys[j].desc ? -cmp : cmp; }
            return a.i - b.i;
          }).map(function (x) { return x.r; });
        }
        else if (c.c === 'skip') { const k = Math.max(0, Math.trunc(VB.toNum(self.ev(c.e), line))); rows = rows.slice(k); }
        else if (c.c === 'take') { const k = Math.max(0, Math.trunc(VB.toNum(self.ev(c.e), line))); rows = rows.slice(0, k); }
        else if (c.c === 'let') { const col = names.length; names.push(up(c.name)); rows = rows.map(function (r) { bind(r); return r.concat([self.ev(c.e)]); }); }
      }
      bind(rows[0] || []);
      /* Aggregate … Into Sum(x)：直接算出聚合值 */
      if (n.into) {
        const res = n.into.map(function (a) {
          const vals = function () { return rows.map(function (r) { bind(r); return a.e ? self.ev(a.e) : null; }); };
          const nums = function () { return vals().map(function (x) { return VB.toNum(x, line); }); };
          const fn = up(a.fn);
          if (fn === 'COUNT') return rows.length;
          if (fn === 'LONGCOUNT') return rows.length;
          if (fn === 'SUM') return nums().reduce(function (x, y) { return x + y; }, 0);
          if (fn === 'AVERAGE') { const a2 = nums(); if (!a2.length) throw rt(X.InvalidOp, '序列不包含任何元素。', line); return a2.reduce(function (x, y) { return x + y; }, 0) / a2.length; }
          if (fn === 'MIN') return Math.min.apply(null, nums());
          if (fn === 'MAX') return Math.max.apply(null, nums());
          if (fn === 'ANY') return rows.some(function (r) { bind(r); return VB.toBool(self.ev(a.e), line); });
          if (fn === 'ALL') return rows.every(function (r) { bind(r); return VB.toBool(self.ev(a.e), line); });
          throw VB.notSupported('聚合函数 ' + a.fn, line);
        });
        if (res.length === 1) return res[0];
        const o = { __obj: true, cls: anonCls(), f: Object.create(null) };
        n.into.forEach(function (a, i) { o.f[up(a.fn)] = res[i]; });
        return o;
      }
      let out;
      if (n.select) out = rows.map(function (r) { bind(r); return n.select.items.length === 1 ? self.ev(n.select.items[0]) : { __obj: true, cls: anonCls(), f: n.select.items.reduce(function (f, it, i) { f[up(it.k === 'id' ? it.name : 'Item' + (i + 1))] = self.ev(it); return f; }, Object.create(null)) }; });
      else out = rows.length && rows[0].length === 1 ? rows.map(function (r) { return r[0]; }) : rows.map(function (r) { const o = { __obj: true, cls: anonCls(), f: Object.create(null) }; names.forEach(function (nm, i) { o.f[nm] = r[i]; }); return o; });
      if (n.distinct) { const d = []; out.forEach(function (x) { if (!d.some(function (y) { return VB.eq(y, x, line); })) d.push(x); }); out = d; }
      return VB.toArrayObj(out);
    } finally { this.scope = save; }
  };
  const ANON = { __cls: true, kind: 'Class', name: '<anonymous>', anon: true, baseName: null, fields: Object.create(null), procs: Object.create(null), props: Object.create(null), shared: Object.create(null), sharedInit: true, fieldList: [] };
  const anonCls = function () { return ANON; };

  /* ─────────── 调用 / 下标 ─────────── */
  I.evalCall = function (n, asStmt) {
    const line = n.line, c = n.callee;
    if (c.k === 'id') {
      const name = up(c.name), def = this.pickOverload(this.procs[name], n.args);
      /* 不带 Me. 的方法调用按"真实对象"的类做虚分发：MyBase.Describe() 里的 Area() 会落到子类的 Overrides */
      const owner = this.ownerClass(), om = owner ? this.pickOverload(this.findMethod(owner, name), n.args) : null;
      if (om) return this.callProc(om, n.args, this.self || null, line, this.self || null);   /* 不带 Me. 调用本类方法 */
      if (def) return this.callProc(def, n.args, null, line, null);
      const rec = this.scope.find(name);
      if (rec && rec.v && (rec.v.__lambda || rec.v.__proc)) return this.invokeCallable(rec.v, this.evalArgs(n.args), line, n.args);
      if (rec && rec.isRet) {                            /* 嵌套函数递归调用自己：过程名的隐式返回变量遮住了外层作用域里的函数本身 */
        for (let s = this.scope.parent; s; s = s.parent) { const r2 = s.vars[name]; if (r2 && r2.v && (r2.v.__lambda || r2.v.__proc)) return this.invokeCallable(r2.v, this.evalArgs(n.args), line, n.args); }
      }
      const gf = VB.lib.globalFuncs[name];
      if (typeof gf === 'function') return gf.call(this, this.evalArgs(n.args), line, n.args);
      if (rec) return this.getIndex(rec.v, this.evalArgs(n.args), line);
      if (this.types[name]) throw rt(X.InvalidOp, '“' + c.name + '”是类型，不能当函数调用（New ' + c.name + '(…) 才是构造）。', line);
      if (VB.lib.names[name]) throw rt(X.InvalidOp, '“' + c.name + '”是类型名，不能当函数调用。', line);
      throw rt('BC30451', '未声明“' + c.name + '”。', line);
    }
    if (c.k === 'member') {
      let obj;
      if (c.obj.k === 'withobj') {
        obj = null;
        for (let i = this.withStack.length - 1; i >= 0; i--) if (this.hasMember(this.withStack[i], c.name)) { obj = this.withStack[i]; break; }
        if (obj === null) obj = this.withStack[this.withStack.length - 1];
      } else obj = this.objFor(c.obj);
      let m;
      try { m = this.getMemberRaw(obj, c.name, line); } catch (e) { if (e && e.vbType === X.NullRef) throw e; m = undefined; }   /* 对 Nothing 调方法必须是空引用异常，不能当成"没有这个成员" */
      if (m && m.__typeobj && up(c.name) === 'GETTYPE' && !n.args.length) return m;   /* obj.GetType()：类型对象本身就是要返回的值 */
      const vals = function () { return this.evalArgs(n.args); }.bind(this);
      if (m === undefined || m === null || m === '') {       /* 不是成员：可能是 List/字典的默认属性索引 d("k") */
        if (obj && (obj.__dict || obj.__list)) return this.getIndex(obj, vals(), line);
        throw rt(X.MissingMember, '“' + (obj && obj.cls ? obj.cls.name : VB.typeName(obj)) + '”没有成员“' + c.name + '”。', line);
      }
      /* 用户过程直接把实参的 AST 交给 callProc（它会在当前——调用方——作用域里求值，并处理 ByRef）；其它可调用对象用求好的值 */
      if (m && m.__proc) { const d = this.pickOverload(m.__proc, n.args); return this.callProc(d, n.args, m.self || null, line, m.self || null); }
      if (m && (m.__lambda || m.__bound || typeof m === 'function')) return this.invokeCallable(m, vals(), line, n.args);
      if (n.args.length && obj) {                        /* 属性形式取到的是值，但带了括号和参数：试试序列方法（如 xs.Count(谓词)） */
        const sm = VB.lib.seqMethod(this, obj, up(c.name), line);
        if (sm) return sm(vals(), line);
      }
      if (obj && (obj.__dict || obj.__list) && up(c.name) === 'ITEM') return this.getIndex(obj, vals(), line);
      throw rt(X.InvalidOp, '“' + c.name + '”不是过程，不能调用。', line);
    }
    if (c.k === 'call') return this.getIndex(this.evalCall(c, false), this.evalArgs(n.args), n.line);   /* a(i)(j) */
    const fv = this.ev(c);
    if (fv && (fv.__proc || fv.__lambda || fv.__bound || typeof fv === 'function')) return this.invokeCallable(fv, this.evalArgs(n.args), line, n.args);
    return this.getIndex(fv, this.evalArgs(n.args), line);
  };
  /* 调用一个"可调用对象"：用户过程 / lambda / 绑定的内置方法 */
  I.invokeCallable = function (f, vals, line, argNodes) {
    if (typeof f === 'function') return f.call(this, vals, line, argNodes || []);
    if (f.__bound) return f.__bound.call(this, vals, line, argNodes || []);
    if (f.__proc) return this.callProc(f.__proc, argNodes && argNodes.length ? argNodes : vals.map(function (v) { return { name: null, value: { k: 'lit', v: v, line: line } }; }), f.self || null, line, f.self || null, f.scope || null);   /* 嵌套函数（过程里定义的 Function）：作用域链接着定义它的过程 */
    if (f.__lambda) {
      const def = { kind: 'function', name: '<lambda>', params: f.__lambda.params, ret: f.__lambda.ret, body: f.__lambda.body || [{ k: 'return', value: f.__lambda.expr }], owner: null };
      const save = this.scope, self = f.self || null;
      this.scope = f.scope || this.scope;                /* lambda 看得到定义它的地方的变量（闭包：{__lambda, scope, self}） */
      try { return this.callProcLambda(def, vals, self, line); }
      finally { this.scope = save; }
    }
    throw rt(X.InvalidOp, '这个值不是过程，不能调用。', line);
  };
  /* lambda 调用：参数按值绑定到"定义处作用域 + 新作用域"，再执行 */
  I.callProcLambda = function (def, vals, self, line) {
    const scope = new VB.Scope(this.scope), save = this.scope, saveSelf = this.self, saveDef = this.curProcDef, saveName = this.curProcName;
    this.scope = scope; this.self = self; this.curProcDef = def; this.curProcName = '<lambda>'; this.modeStack.push({ mode: null });
    if (++this.depth > 2500) { this.depth--; throw VB.sig('recursion'); }
    (def.params || []).forEach(function (p, i) { const v = i < vals.length ? vals[i] : null; scope.vars[up(p.name)] = { v: VB.coerce(v, VB.typeOfDecl(p.type, 0), line), t: VB.typeOfDecl(p.type, 0) }; });
    let result = null;
    try { this.execBlock(def.body); }
    catch (e) { if (!(e && (e.__sig === 'proc' || e.__sig === 'exitProc'))) throw e; if (e.__sig === 'proc') result = e.value; }
    finally { this.depth--; this.scope = save; this.self = saveSelf; this.curProcDef = saveDef; this.curProcName = saveName; this.modeStack.pop(); }
    return result;
  };

  /* 下标：数组 / List / 字典 / 字符串 */
  I.getIndex = function (v, idx, line) {
    if (v === null || v === undefined) throw rt(X.NullRef, '未将对象引用设置到对象的实例。', line);
    if (v.__arr) {
      if (idx.length !== v.dims.length) throw rt(X.Rank, '数组的维数不正确。', line);
      let off = 0;
      for (let d = 0; d < idx.length; d++) { const i = idx[d]; if (typeof i !== 'number' || !Number.isInteger(i)) throw rt(X.Cast, '数组下标必须是整数。', line); const k = i - v.lb[d]; if (k < 0 || k >= v.dims[d]) throw rt(X.Index, '索引超出了数组界限。', line); off = off * v.dims[d] + k; }
      return v.data[off];
    }
    if (v.__list) { const i = idx[0]; if (typeof i !== 'number') throw rt(X.Argument, 'List 的下标必须是整数。', line); if (i < 0 || i >= v.items.length || !Number.isInteger(i)) throw rt(X.ArgRange, '下标超出范围。必须为非负值并且小于集合的大小。', line); return v.items[i]; }
    if (v.__dict) { const k = VB.mapKey(idx[0]); if (!v.map.has(k)) throw rt('System.Collections.Generic.KeyNotFoundException', '给定的键不在字典中。', line); return v.map.get(k); }
    if (typeof v === 'string') { const i = idx[0]; if (i < 0 || i >= v.length || !Number.isInteger(i)) throw rt(X.ArgRange, '索引和长度必须引用该字符串内的位置。', line); return v.charAt(i); }
    if (v.__set || v.__hs) { const arr = VB.lib.seqItems(v, line); return arr[idx[0]]; }
    throw rt(X.InvalidOp, '类型“' + VB.typeName(v) + '”不能用下标访问。', line);
  };
  I.setIndex = function (v, idx, val, line) {
    if (v === null || v === undefined) throw rt(X.NullRef, '未将对象引用设置到对象的实例。', line);
    if (v.__arr) {
      let off = 0;
      for (let d = 0; d < v.dims.length; d++) { const k = idx[d] - v.lb[d]; if (k < 0 || k >= v.dims[d]) throw rt(X.Index, '索引超出了数组界限。', line); off = off * v.dims[d] + k; }
      v.data[off] = VB.coerce(val, v.et, line); return;
    }
    if (v.__list) { const i = idx[0]; if (i < 0 || i >= v.items.length || !Number.isInteger(i)) throw rt(X.ArgRange, '下标超出范围。', line); v.items[i] = val; return; }
    if (v.__dict) { VB.lib.dictSet(v, idx[0], val); return; }
    throw rt(X.InvalidOp, '类型“' + VB.typeName(v) + '”不能用下标赋值。', line);
  };

  /* New ── */
  I.evalNew = function (n) {
    const args = n.args ? this.evalArgs(n.args) : [];
    let obj;
    if (n.anon) {                                      /* New With {.a = 1}：匿名类型 */
      obj = { __obj: true, cls: anonCls(), f: Object.create(null) };
      n.anon.forEach(function (w) { obj.f[up(w.name)] = this.ev(w.value); }, this);
      return obj;
    }
    if (n.arr) {
      const tname = up(n.type.name), prim = INT_NAMES[tname] || tname === 'STRING' || tname === 'DOUBLE' || tname === 'SINGLE' || tname === 'DECIMAL' || tname === 'BOOLEAN' || tname === 'OBJECT' || tname === 'DATE' || tname === 'CHAR';
      if (prim || n.type.arr > 0) obj = this.makeArrayFromInit(n.arr, { name: n.type.name, args: n.type.args }, n.line);
      else obj = this.construct(n.type, args, n.line);
    } else obj = this.construct(n.type, args, n.line);
    if (n.fromInit) this.evalArgs(n.fromInit).forEach(function (it) { VB.lib.seqAdd(obj, it, n.line); });
    if (n.withInit) n.withInit.forEach(function (w) { this.setMember(obj, w.name, this.ev(w.value), n.line); }, this);
    return obj;
  };

  /* ─────────── 赋值 ─────────── */
  I.execAssign = function (s) {
    let v = this.ev(s.value);
    if (s.op !== '=') {
      const cur = this.readTarget(s.target);
      v = VB.binop(s.op.slice(0, -1), cur, v, s.line);
    }
    this.assign(s.target, v, s.line);
  };
  I.readTarget = function (t) {
    if (t.k === 'id') {
      const r = this.scope.find(up(t.name));
      if (r) return r.v;
      if (this.self && this.self.cls && hasOwn(this.self.f, up(t.name))) return this.self.f[up(t.name)];   /* 不带 Me. 的实例字段 */
      const owner = this.ownerClass(), pr = owner ? this.findProp(owner, up(t.name)) : null;
      if (pr) return this.readProp(pr, this.self, t.line);                                               /* 不带 Me. 的属性 */
      const sf = owner ? this.sharedField(owner, up(t.name)) : null;
      return sf ? sf.v : null;																		   /* 共享字段 */
    }
    if (t.k === 'member') return this.evalMember(t);
    return this.evalCall(t, false);
  };
  I.assign = function (t, v, line) {
    if (t.k === 'id') {
      const name = up(t.name); let r = this.scope.find(name);
      if (!r && this.self && this.self.cls && hasOwn(this.self.f, name)) return this.setMember(this.self, t.name, v, line);   /* 不带 Me. 给实例字段赋值 */
      const owner = this.ownerClass();
      if (!r && owner) { const pr = this.findProp(owner, name); if (pr) return this.writeProp(pr, this.self, v, line); }   /* 不带 Me. 给属性赋值 */
      const sf = !r && owner ? this.sharedField(owner, name) : null;
      if (sf) { if (sf.const) throw rt(X.InvalidOp, '“' + t.name + '”是常量，不能作为赋值目标。', line); sf.v = VB.coerce(v, sf.t, line); return; }
      if (!r) { r = this.scope.vars[name] = { v: null, t: null }; }          /* Option Explicit Off：未声明的名字自动声明 */
      if (r.const) throw rt(X.InvalidOp, '“' + t.name + '”是常量，不能作为赋值目标。', line);
      r.v = VB.coerce(v, r.t, line); return;
    }
    if (t.k === 'member') {
      let obj;
      if (t.obj.k === 'withobj') {
        obj = null;
        for (let i = this.withStack.length - 1; i >= 0; i--) if (this.hasMember(this.withStack[i], t.name)) { obj = this.withStack[i]; break; }
        if (obj === null) obj = this.withStack[this.withStack.length - 1];
      } else obj = this.ev(t.obj);
      if (obj && (obj.__dict || obj.__list) && !this.hasMember(obj, t.name)) return this.setIndex(obj, this.evalArgs(t.args || []), v, line);
      return this.setMember(obj, t.name, v, line);
    }
    if (t.k === 'call') {
      if (t.callee.k === 'member') {
        let obj; const c = t.callee;
        if (c.obj.k === 'withobj') obj = this.withStack[this.withStack.length - 1]; else obj = this.ev(c.obj);
        if (up(c.name) === 'ITEM' && obj && (obj.__dict || obj.__list)) return this.setIndex(obj, this.evalArgs(t.args), v, line);
        if (obj && (obj.__dict || obj.__list) && !obj.__arr && !this.hasMember(obj, c.name)) return this.setIndex(obj, [c.name], v, line);
        const m = this.getMemberRaw(obj, c.name, line);
        if (m && m.__bound) return this.setIndex(obj, this.evalArgs(t.args), v, line);
        throw rt(X.InvalidOp, '“' + c.name + '”不是变量，不能赋值。', line);
      }
      const container = this.ev(t.callee);
      return this.setIndex(container, this.evalArgs(t.args), v, line);
    }
    throw rt(X.InvalidOp, '表达式不是一个变量，不能给它赋值。', line);
  };

  /* Case Is 的比较 */
  I.compare = function (op, a, b, line) {
    const c = VB.cmp(a, b, line);
    return op === '=' ? c === 0 : op === '<>' ? c !== 0 : op === '<' ? c < 0 : op === '>' ? c > 0 : op === '<=' ? c <= 0 : c >= 0;
  };
})();
