'use strict';
/* HTML速跑 · VB 解释器 ② 语法分析：程序结构与语句（表达式在 vb-2b-expr.js）
   递归下降，产出 AST。语句节点统一 {k, line, ...}：
     dim {decls:[{name, type, dims, init, isNew, ctorArgs, arrInit, fromInit, withInit}]}   const {decls}
     assign {target, op, value}   call {callee, args:[{name, value}]}   print {parts}
     if {cond, then, elifs:[{cond, body}], els}   select {expr, cases:[{tests:[{kind, op, a, b}], body}], els}
     for {var, from, to, step, body}   foreach {var, type, coll, body}   do {pre, post, body}   while {cond, body}
     try {body, catches:[{var, type, body}], fin}   throw {value}   exit {what}   continue {what}   return {value}
     proc {kind, name, params, ret, body, shared}   class {kind, name, base, body}   enum {name, members}   prop {name, type, init}
     namespace {name, body}   redim {preserve, targets}   erase {names}   onerror {mode}   with {obj, body}
     using {decl, body}   label   end   noop                                                       */
window.VB = window.VB || {};
(function () {
  const err = VB.err;
  const upKeys = function (s) { const o = {}; s.split(' ').forEach(function (k) { if (k) o[k.toUpperCase()] = 1; }); return o; };
  const MODS = upKeys('Public Private Friend Protected Shared Static ReadOnly Dim Partial NotInheritable MustInherit Overridable Overrides Shadows Default WriteOnly NotOverridable MustOverride Overloads');
  /* 上下文关键字：词法层是关键字，但只在 LINQ 查询里才当关键字，其它位置可以当普通名字用（Sub Hanoi(…, from As String)） */
  const CTX = VB.CTX = upKeys('From');
  const DECL_KW = upKeys('Sub Function Class Structure Module Enum Property Interface Operator Event Delegate Const Dim Namespace As New');
  const ASSIGN_OPS = { '=': 1, '+=': 1, '-=': 1, '*=': 1, '/=': 1, '\\=': 1, '^=': 1, '&=': 1, '<<=': 1, '>>=': 1 };

  VB.Parser = function (toks) { this.t = toks; this.i = 0; };
  const P = VB.Parser.prototype;
  P.peek = function (k) { return this.t[Math.min(this.i + (k || 0), this.t.length - 1)]; };
  P.next = function () { return this.t[this.i++]; };
  P.line = function () { return this.peek().line; };
  P.isKw = function (k, off) { const tk = this.peek(off); return tk.t === 'kw' && tk.v.toUpperCase() === String(k).toUpperCase(); };
  P.isOp = function (o, off) { const tk = this.peek(off); return tk.t === 'op' && tk.v === o; };
  P.acceptKw = function (k) { if (this.isKw(k)) { this.next(); return true; } return false; };
  P.acceptOp = function (o) { if (this.isOp(o)) { this.next(); return true; } return false; };
  P.fail = function (msg) { const tk = this.peek(); throw err('BC30035: 语法错误：' + (msg || '这里出现了意外的「' + (tk.t === 'eof' ? '文件结尾' : tk.s) + '」') + '（在「' + (tk.t === 'eof' ? '文件结尾' : tk.s) + '」附近）', this.line()); };
  P.expectKw = function (k) { if (!this.acceptKw(k)) this.fail('应当出现「' + k + '」，实际是「' + this.peek().s + '」'); };
  P.expectOp = function (o) { if (!this.acceptOp(o)) this.fail('应当出现「' + o + '」，实际是「' + this.peek().s + '」'); };
  P.isCtx = function (off) { const tk = this.peek(off); return tk.t === 'kw' && !!CTX[tk.v.toUpperCase()]; };
  P.ident = function () { const tk = this.peek(); if (tk.t !== 'id' && !this.isCtx()) this.fail('应当是名称，实际是「' + tk.s + '」'); this.next(); return tk.v; };
  P.skipSep = function () { while (this.peek().t === 'nl' || this.isOp(':')) this.next(); };
  P.atSep = function () { return this.peek().t === 'nl' || this.isOp(':') || this.peek().t === 'eof'; };
  P.endOfStmt = function () { if (this.peek().t !== 'eof') { if (this.atSep()) this.skipSep(); else this.fail('语句没有结束（多了「' + this.peek().s + '」）'); } };
  P.skipLine = function () { while (this.peek().t !== 'nl' && this.peek().t !== 'eof') this.next(); };

  VB.parse = function (src) { return new VB.Parser(VB.lex(src)).parseProgram(); };
  P.parseProgram = function () {
    const body = [];
    for (;;) { this.skipSep(); if (this.peek().t === 'eof') break; body.push(this.statement()); this.endOfStmt(); }
    return { k: 'program', body: body };
  };
  /* 解析一个语句块，直到遇到 stops 里的某个关键字序列（如 'End If'、'ElseIf'、'Case'）为止，停在读到它之前 */
  P.block = function (stops) {
    const body = [];
    for (;;) {
      this.skipSep();
      if (this.peek().t === 'eof') throw err('BC30680: 语句块没有结束（缺少 ' + stops[0] + '）。', this.line());
      if (this.atStop(stops)) break;
      body.push(this.statement());
      this.endOfStmt();
    }
    return body;
  };
  P.atStop = function (stops) {
    const tk = this.peek();
    if (tk.t !== 'kw') return false;
    const up = tk.v.toUpperCase(), self = this;
    return stops.some(function (s) { const parts = s.split(' '); return parts[0].toUpperCase() === up && (parts.length === 1 || self.isKw(parts[1].toUpperCase(), 1)); });
  };
  P.expectEnd = function (kw) { this.expectKw('End'); this.expectKw(kw); };

  /* ─────────── 语句 ─────────── */
  P.statement = function () {
    const line = this.line();
    if (this.peek().t === 'id' && this.isOp(':', 1)) { this.next(); this.next(); return { k: 'label', line: line }; }   /* 标签 Start: */
    /* 修饰符：Public/Private/Friend/Protected/Shared/Static/ReadOnly/Dim/Const… */
    const mods = [];
    for (;;) {
      const cur = this.peek();
      if (cur.t !== 'kw' || !MODS[cur.v.toUpperCase()]) break;
      const nxt = this.peek(1);
      if (!(nxt && (nxt.t === 'id' || (nxt.t === 'kw' && (MODS[nxt.v.toUpperCase()] || DECL_KW[nxt.v.toUpperCase()]))))) break;
      mods.push(this.next().v.toUpperCase());
    }
    if (this.acceptKw('Dim')) return this.declStmt(line, mods.indexOf('CONST') >= 0, mods);
    if (this.acceptKw('Const')) return this.declStmt(line, true, mods);
    if (mods.length && this.peek().t === 'id') return this.declStmt(line, mods.indexOf('CONST') >= 0, mods);
    const tk = this.peek();
    if (tk.t === 'kw') {
      switch (tk.v.toUpperCase()) {                    /* 标签一律大写：VB 不区分大小写 */
        case 'SUB': case 'FUNCTION': return this.procDef(line, mods);
        case 'CLASS': return this.classDef(line, mods, 'Class');
        case 'STRUCTURE': return this.classDef(line, mods, 'Structure');
        case 'MODULE': return this.classDef(line, mods, 'Module');
        case 'ENUM': return this.enumDef(line);
        case 'PROPERTY': return this.propDef(line, mods);
        case 'NAMESPACE': { this.next(); const name = this.ident(); const body = this.block(['End']); this.expectEnd('Namespace'); return { k: 'namespace', name: name, body: body, line: line }; }
        case 'IMPORTS': this.skipLine(); return { k: 'noop', line: line };
        case 'OPTION': this.skipLine(); return { k: 'noop', line: line };
        case 'IF': return this.ifStmt(line);
        case 'SELECT': return this.selectStmt(line);
        case 'FOR': return this.forStmt(line);
        case 'DO': return this.doStmt(line);
        case 'WHILE': { this.next(); const cond = this.expression(); const body = this.block(['End While', 'Wend']); if (!this.acceptKw('Wend')) this.expectEnd('While'); return { k: 'while', cond: cond, body: body, line: line }; }
        case 'TRY': return this.tryStmt(line);
        case 'THROW': { this.next(); return { k: 'throw', value: this.expression(), line: line }; }
        case 'EXIT': { this.next(); return { k: 'exit', what: (this.peek().t === 'kw' ? this.next().v : 'Sub').toUpperCase(), line: line }; }
        case 'CONTINUE': { this.next(); return { k: 'continue', what: (this.peek().t === 'kw' ? this.next().v : 'Do').toUpperCase(), line: line }; }
        case 'RETURN': { this.next(); return { k: 'return', value: this.atSep() ? null : this.expression(), line: line }; }
        case 'REDIM': {
          this.next(); const pres = this.acceptKw('Preserve'), targets = [];
          do { const tgt = this.lvalue(); this.expectOp('('); const dm = this.dims(); this.expectOp(')'); targets.push({ target: tgt, dims: dm }); } while (this.acceptOp(','));
          return { k: 'redim', preserve: pres, targets: targets, line: line };
        }
        case 'ERASE': { this.next(); const names = [this.ident()]; while (this.acceptOp(',')) names.push(this.ident()); return { k: 'erase', names: names, line: line }; }
        case 'ON': {
          this.next(); this.expectKw('Error');
          if (this.acceptKw('Resume')) { this.expectKw('Next'); return { k: 'onerror', mode: 'resumeNext', line: line }; }
          this.expectKw('GoTo');
          if (this.peek().t === 'num' && +this.peek().v === 0) { this.next(); return { k: 'onerror', mode: 'off', line: line }; }
          throw err('BC30035: 不支持「On Error GoTo 标签」，请改用 Try…Catch 或 On Error Resume Next。', line);
        }
        case 'RESUME': { this.next(); this.acceptKw('Next'); return { k: 'noop', line: line }; }
        case 'GOTO': case 'GOSUB': throw err('BC30035: 不支持「' + tk.v + '」：这段解释器面向结构化写法，请用条件/循环/过程代替。', line);
        case 'END': this.next(); return { k: 'end', line: line };          /* 单独的 End = 结束程序；End If 等由各语句自己消费 */
        case 'STOP': this.next(); return { k: 'noop', line: line };
        case 'CALL': this.next(); return this.callStmt(line);
        case 'LET': case 'SET': this.next(); return this.callStmt(line);
        case 'WITH': { this.next(); const obj = this.expression(); const body = this.block(['End']); this.expectEnd('With'); return { k: 'with', obj: obj, body: body, line: line }; }
        case 'USING': { this.next(); const decl = this.declOne(line); const body = this.block(['End']); this.expectEnd('Using'); return { k: 'using', decl: decl, body: body, line: line }; }
        case 'SYNCLOCK': { this.next(); this.expression(); const body = this.block(['End']); this.expectEnd('SyncLock'); return { k: 'block', body: body, line: line }; }
        case 'INTERFACE': this.skipLine(); while (!this.atStop(['End Interface'])) { if (this.peek().t === 'eof') this.fail('缺少 End Interface'); this.next(); } this.expectEnd('Interface'); return { k: 'noop', line: line };
        case 'EVENT': case 'DELEGATE': case 'OPERATOR': case 'DECLARE': case 'ADDHANDLER': case 'REMOVEHANDLER': case 'RAISEEVENT': case 'IMPLEMENTS': case 'HANDLES':
          this.skipLine(); return { k: 'noop', line: line };
        case 'ERROR': { this.next(); return { k: 'call', callee: { k: 'member', obj: { k: 'id', name: 'Err' }, name: 'Raise' }, args: [{ name: null, value: this.expression() }], line: line }; }
        case 'PRINT': return this.printStmt(line);
      }
    } else if (tk.t === 'op' && (tk.v === '?' || tk.v === '??')) return this.printStmt(line);
    else if (tk.t === 'id' && tk.v.toUpperCase() === 'PRINT') return this.printStmt(line);     /* VB6 的 Print 语句 */
    return this.callStmt(line);
  };
  /* Print a; b, c  /  ? x  （VB6 风格输出）：分号 = 紧挨着输出，逗号 = 跳到下一个制表位（每 14 列一个） */
  P.printStmt = function (line) {
    this.next(); const parts = []; let noNl = false;
    if (!this.atSep()) for (;;) {
      parts.push({ e: this.expression(), sep: null });
      const c = this.acceptOp(',') ? ',' : this.acceptOp(';') ? ';' : null;
      if (!c) break;
      parts[parts.length - 1].sep = c;
      if (this.atSep()) { noNl = true; break; }             /* 以分号/逗号结尾：不换行 */
    }
    return { k: 'print', parts: parts, noNl: noNl, line: line };
  };

  /* 左值：名字、成员、带参数的成员/索引（不含任何运算符） */
  P.lvalue = function () {
    const line = this.line(); let e = { k: 'id', name: this.ident(), line: line };
    for (;;) {
      if (this.acceptOp('.')) {
        const nm = this.ident();
        if (this.acceptOp('(')) { const args = this.isOp(')') ? [] : this.args(')'); this.expectOp(')'); e = { k: 'call', callee: { k: 'member', obj: e, name: nm, line: line }, args: args, line: line }; }
        else e = { k: 'member', obj: e, name: nm, line: line };
      } else if (this.isOp('(') && e.k === 'call' && this.acceptOp('(')) {   /* 连续索引 a(i)(j) */
        const a2 = this.isOp(')') ? [] : this.args(')'); this.expectOp(')'); e = { k: 'call', callee: e, args: a2, line: line };
      } else break;
    }
    return e;
  };

  /* ─────────── 声明 ─────────── */
  P.declStmt = function (line, isConst, mods) {
    const decls = [];
    do { decls.push(this.declOne(line)); } while (this.acceptOp(','));
    return { k: isConst ? 'const' : 'dim', decls: decls, mods: mods || [], line: line };
  };
  /* name [(dims)] [As [New] Type…] [= init | {…} | From {…} | With {…}]   （VB 的数组维度写在圆括号里，如 a(10)） */
  P.declOne = function (line) {
    const name = this.ident(), d = { name: name, type: null, dims: null, init: null, isNew: false, ctorArgs: null, arrInit: null, fromInit: null, withInit: null };
    if (this.acceptOp('(')) { d.dims = this.dims(); this.expectOp(')'); }      /* a(10)、a(2,3)、a(1 To 5)、a() 动态数组 */
    if (this.acceptKw('As')) {
      if (this.acceptKw('New')) {
        d.isNew = true; d.type = this.typeExpr(true);
        if (this.acceptOp('(')) { d.ctorArgs = this.isOp(')') ? [] : this.args(')'); this.expectOp(')'); }
        for (;;) {
          if (this.acceptKw('From')) { this.expectOp('{'); d.fromInit = this.isOp('}') ? [] : this.exprArray('}'); this.expectOp('}'); }
          else if (this.acceptKw('With')) {
            this.expectOp('{'); d.withInit = [];
            if (!this.isOp('}')) do { this.acceptOp('.'); const pn = this.typeName(); this.expectOp('='); d.withInit.push({ name: pn, value: this.expression() }); } while (this.acceptOp(','));
            this.expectOp('}');
          } else if (this.acceptOp('{')) { d.arrInit = this.isOp('}') ? [] : this.exprArray('}'); this.expectOp('}'); }
          else break;
        }
      } else {
        d.type = this.typeExpr();
        if (this.acceptOp('=')) d.init = this.expression();
        else if (this.acceptOp('{')) { d.arrInit = this.isOp('}') ? [] : this.exprArray('}'); this.expectOp('}'); }
        else if (this.acceptKw('From')) { this.expectOp('{'); d.fromInit = this.isOp('}') ? [] : this.exprArray('}'); this.expectOp('}'); }
        else if (this.acceptKw('With')) {
          this.expectOp('{'); d.withInit = [];
          if (!this.isOp('}')) do { const pn = this.ident(); this.expectOp('='); d.withInit.push({ name: pn, value: this.expression() }); } while (this.acceptOp(','));
          this.expectOp('}');
        }
      }
    } else if (this.acceptOp('=')) d.init = this.expression();
    else if (this.acceptOp('{')) { d.arrInit = this.isOp('}') ? [] : this.exprArray('}'); this.expectOp('}'); }
    return d;
  };
  /* 数组维度：n  或  0 To n  或 1 To 3, 1 To 4 */
  P.dims = function () {
    const list = [];
    for (;;) {
      if (this.isOp(')') || this.isOp(',')) { list.push({ k: 'num', v: -1 }); }       /* 空维度：(,) 或 (,) 里的空位 */
      else {
        const a = this.expression();
        if (this.acceptKw('To')) list.push({ k: 'range', a: a, b: this.expression() }); else list.push(a);
      }
      if (!this.acceptOp(',')) break;
    }
    return list;
  };
  /* 类型名：Integer、String、List(Of String)、Dictionary(Of String, Integer)、System.Text.StringBuilder */
  P.typeExpr = function (inNew) {
    let name = this.typeName();
    while (this.acceptOp('.')) name += '.' + this.typeName();
    const args = [];
    let arr = 0;
    if (this.acceptOp('(')) {                           /* List(Of Integer) 是泛型，Integer() 是数组 */
      if (this.acceptKw('Of')) { do { args.push(this.typeExpr()); } while (this.acceptOp(',')); this.expectOp(')'); }
      else if (this.isOp(')')) { this.next(); arr++; }
      else if (inNew) { this.i--; return { name: name, args: args, arr: 0 }; }   /* New Point(1, 2)：括号是构造参数，留给 New 表达式处理 */
      else this.fail('类型名后面只能跟 () 或 (Of …)');
    }
    while (this.isOp('(') && this.isOp(')', 1)) { this.next(); this.next(); arr++; }   /* List(Of Integer())：只有紧跟 ) 的空括号才是数组标记；New Queue(Of Integer)(…) 的括号是构造参数 */
    return { name: name, args: args, arr: arr };
  };
  /* 类型名里有很多是关键字（String、Integer、Date、Object…），所以关键字也当名称接受 */
  P.typeName = function () { const tk = this.peek(); if (tk.t !== 'id' && tk.t !== 'kw') this.fail('应当是类型名，实际是「' + tk.s + '」'); this.next(); return tk.v; };

  /* ─────────── 过程 / 类 / 枚举 / 属性 ─────────── */
  P.params = function () {
    const list = [];
    if (this.isOp(')')) return list;
    do {
      const byRef = this.acceptKw('ByRef');
      if (!byRef) this.acceptKw('ByVal');
      let opt = false;
      if (this.acceptKw('Optional')) opt = true;
      if (this.acceptKw('ParamArray')) opt = 'params';
      const name = this.ident();
      let arr = 0;
      while (this.acceptOp('(')) this.expectOp(')');
      let type = null, def = null;
      if (this.acceptKw('As')) type = this.typeExpr();
      if (this.acceptOp('=')) def = this.expression();
      list.push({ name: name, byRef: byRef, optional: opt, type: type, arr: arr, def: def });
    } while (this.acceptOp(','));
    return list;
  };
  P.procDef = function (line, mods) {
    const kind = this.next().v.toLowerCase();                      /* sub | function */
    const name = this.acceptKw('New') ? 'New' : this.ident();
    this.expectOp('('); const params = this.params(); this.expectOp(')');
    let ret = null;
    if (kind === 'function' && this.acceptKw('As')) ret = this.typeExpr();
    if (this.isKw('Handles') || this.isKw('Implements')) this.skipLine();   /* Handles/Implements 子句占满本行 */
    else if (mods.indexOf('MUSTOVERRIDE') >= 0) { if (!this.atSep()) this.fail('语句没有结束（多了「' + this.peek().s + '」）'); return { k: 'proc', kind: kind, name: name, params: params, ret: ret, body: [], shared: false, mods: mods, line: line }; }   /* MustOverride：只有签名没有函数体 */
    else this.endOfStmt();                                                    /* 过程体可以紧跟在同一行（用冒号分隔） */
    const body = this.block(['End']);
    this.expectEnd(kind === 'sub' ? 'Sub' : 'Function');
    return { k: 'proc', kind: kind, name: name, params: params, ret: ret, body: body, shared: mods.indexOf('SHARED') >= 0 || mods.indexOf('STATIC') >= 0, mods: mods, line: line };
  };
  P.enumDef = function (line) {
    this.next(); const name = this.ident(); this.skipSep(); const members = [];
    while (!this.atStop(['End Enum'])) {
      if (this.peek().t === 'eof') this.fail('缺少 End Enum');
      const mn = this.ident(); let val = null;
      if (this.acceptOp('=')) val = this.expression();
      members.push({ name: mn, value: val });
      this.endOfStmt();
    }
    this.expectEnd('Enum');
    return { k: 'enum', name: name, members: members, line: line };
  };
  P.classDef = function (line, mods, kind) {
    this.next(); const name = this.ident(); let base = null;
    this.skipSep();
    while (this.isKw('Inherits') || this.isKw('Implements')) {
      const isinh = this.next().v.toUpperCase() === 'INHERITS';
      const t = this.typeExpr(); if (isinh) base = t.name;
      this.endOfStmt();
    }
    const body = this.block(['End ' + kind]);
    this.expectEnd(kind);
    return { k: 'class', kind: kind, name: name, base: base, body: body, line: line };
  };
  /* Property 三种写法：
     ① 自动属性（Public [ReadOnly] Property Name As String [= 初值]）一行结束，当成字段；
     ② 带 Get/Set 访问器的完整属性 → propfull { name, type, getter: 语句块|null, setter: {param, body}|null, mods }
     ③ VB6 的 Property Get / Let / Set Name 分开写：整体当成一个可读写的字段，把访问器块跳过 */
  P.propDef = function (line, mods) {
    this.next();
    let accessor = null;
    if (this.isKw('Get') || this.isKw('Let') || this.isKw('Set')) accessor = this.next().v;     /* VB6：Property Get Name() As T */
    const name = this.ident();
    let params = [];
    if (this.acceptOp('(')) { if (!this.isOp(')')) params = this.params(); this.expectOp(')'); }
    let type = null, init = null;
    if (this.acceptKw('As')) type = this.typeExpr();
    if (this.acceptOp('=')) init = this.expression();
    const node = { k: 'prop', name: name, type: type, init: init, mods: mods, line: line };
    /* 自动属性到行尾就结束了（不吞掉换行，交给调用方）；后面紧跟 Get/Set 才是访问器块 */
    if (!accessor) {
      let k = 0; while (this.peek(k).t === 'nl' || (this.peek(k).t === 'op' && this.peek(k).v === ':')) k++;
      const nk = this.peek(k);
      if (!(nk.t === 'kw' && /^(GET|SET)$/.test(nk.v.toUpperCase()))) return node;
      let getter = null, setter = null;
      for (;;) {
        this.skipSep();
        if (this.atStop(['End Property'])) break;
        if (this.peek().t === 'eof') this.fail('缺少 End Property');
        if (this.acceptKw('Get')) { getter = this.block(['End']); this.expectEnd('Get'); }
        else if (this.acceptKw('Set')) {
          let p = 'value';
          if (this.acceptOp('(')) { p = this.ident(); if (this.acceptKw('As')) this.typeExpr(); this.expectOp(')'); }
          setter = { param: p, body: this.block(['End']) }; this.expectEnd('Set');
        }
        else this.fail('属性里只能出现 Get / Set 访问器');
      }
      this.expectEnd('Property');
      if (params.length) throw err('BC30035: 这个解释器不支持带参数的属性（默认属性），请改成方法。', line);
      return { k: 'propfull', name: name, type: type, params: params, getter: getter, setter: setter, mods: mods, line: line };
    }
    while (!this.atStop(['End Property'])) { if (this.peek().t === 'eof') this.fail('缺少 End Property'); this.next(); }
    this.expectEnd('Property');
    return node;
  };
  P.skipToClose = function () { let depth = 1; while (depth > 0 && this.peek().t !== 'eof') { if (this.isOp('(')) depth++; else if (this.isOp(')')) depth--; this.next(); } };

  /* ─────────── 控制流 ─────────── */
  P.ifStmt = function (line) {
    this.next(); const cond = this.expression(); this.expectKw('Then');
    const node = { k: 'if', cond: cond, then: [], elifs: [], els: null, line: line };
    if (this.atSep()) {                                              /* 块形式 */
      node.then = this.block(['End If', 'ElseIf', 'Else']);
      while (this.acceptKw('ElseIf')) { const c = this.expression(); this.expectKw('Then'); node.elifs.push({ cond: c, body: this.block(['End If', 'ElseIf', 'Else']) }); }
      if (this.acceptKw('Else')) node.els = this.block(['End If']);
      this.expectEnd('If');
    } else {                                                         /* 单行：If c Then 语句 [: 语句] [Else 语句…] */
      for (;;) { node.then.push(this.statement()); if (!this.acceptOp(':')) break; }
      if (this.acceptKw('Else')) { const els = []; for (;;) { els.push(this.statement()); if (!this.acceptOp(':')) break; } node.els = els; }
    }
    return node;
  };
  P.selectStmt = function (line) {
    this.next(); this.expectKw('Case'); const expr = this.expression(); this.skipSep();
    const node = { k: 'select', expr: expr, cases: [], els: null, line: line };
    while (this.acceptKw('Case')) {
      if (this.acceptKw('Else')) { node.els = this.block(['End Select', 'Case']); continue; }
      const tests = [];
      do {
        if (this.acceptKw('Is')) { const op = this.next().v; tests.push({ kind: 'is', op: op, b: this.expression() }); }
        else { const a = this.expression(); if (this.acceptKw('To')) tests.push({ kind: 'range', a: a, b: this.expression() }); else tests.push({ kind: 'eq', a: a }); }
      } while (this.acceptOp(','));
      node.cases.push({ tests: tests, body: this.block(['End Select', 'Case']) });
    }
    this.expectEnd('Select');
    return node;
  };
  P.forStmt = function (line) {
    this.next();
    if (this.acceptKw('Each')) {
      const name = this.ident(); let type = null;
      if (this.acceptKw('As')) type = this.typeExpr();
      this.expectKw('In'); const coll = this.expression();
      const body = this.block(['Next']);
      this.expectKw('Next'); this.nextNames();
      return { k: 'foreach', var: { k: 'id', name: name, line: line }, type: type, coll: coll, body: body, line: line };
    }
    const target = this.lvalue();
    if (this.acceptKw('As')) this.typeExpr();
    this.expectOp('='); const from = this.expression(); this.expectKw('To'); const to = this.expression();
    let step = null; if (this.acceptKw('Step')) step = this.expression();
    const body = this.block(['Next']);
    this.expectKw('Next'); this.nextNames();
    return { k: 'for', var: target, from: from, to: to, step: step, body: body, line: line };
  };
  P.nextNames = function () { if (this.peek().t === 'id') { this.next(); while (this.isOp(',')) { this.next(); if (this.peek().t === 'id') this.next(); } } };
  P.doStmt = function (line) {
    this.next(); const node = { k: 'do', pre: null, post: null, body: [], line: line };
    if (this.acceptKw('While')) node.pre = { cond: this.expression(), neg: false };
    else if (this.acceptKw('Until')) node.pre = { cond: this.expression(), neg: true };
    node.body = this.block(['Loop']);
    this.expectKw('Loop');
    if (this.acceptKw('While')) node.post = { cond: this.expression(), neg: false };
    else if (this.acceptKw('Until')) node.post = { cond: this.expression(), neg: true };
    return node;
  };
  P.tryStmt = function (line) {
    this.next(); const node = { k: 'try', body: this.block(['Catch', 'Finally']), catches: [], fin: null, line: line };
    while (this.acceptKw('Catch')) {
      let v = null, type = null;
      if (!this.atSep()) { v = this.ident(); if (this.acceptKw('As')) type = this.typeExpr(); }
      if (this.acceptKw('When')) this.expression();
      node.catches.push({ var: v, type: type, body: this.block(['Catch', 'Finally', 'End Try']) });
    }
    if (this.acceptKw('Finally')) node.fin = this.block(['End Try']);
    this.expectEnd('Try');
    return node;
  };

  /* ─────────── 调用 / 赋值 ─────────── */
  P.callStmt = function (line) {
    const expr = this.simpleExpr();                                  /* 先只读"不含比较运算"的表达式，避免把 a = 1 的 = 当成比较 */
    const tk = this.peek();
    if (tk.t === 'op' && ASSIGN_OPS[tk.v]) {
      this.next();
      if (expr.k !== 'id' && expr.k !== 'member' && expr.k !== 'call') throw err('BC30068: 表达式不是一个变量，不能给它赋值。', line);
      return { k: 'assign', target: expr, op: tk.v, value: this.expression(), line: line };
    }
    if (expr.k === 'call') return { k: 'call', callee: expr.callee, args: expr.args, line: line };
    /* 无括号的过程调用：MySub 或 MySub a, b */
    const args = [];
    if (!this.atSep()) do { args.push(this.arg()); } while (this.acceptOp(','));
    return { k: 'call', callee: expr, args: args, line: line };
  };
  /* 实参：[name :=] 表达式；省略的实参（Say("x", , "**")）用 omitted 标记，调用时才用可选参数的默认值 */
  P.arg = function () {
    let name = null;
    if (this.peek().t === 'id' && this.isOp(':=', 1)) { name = this.next().v; this.next(); }
    if (this.isOp(',') || this.isOp(')')) return { name: name, value: { k: 'nothing' }, omitted: true };
    return { name: name, value: this.expression() };
  };
  P.args = function (closing) {
    const list = [];
    for (;;) {
      if (this.isOp(closing)) { if (list.length) list.push({ name: null, value: { k: 'nothing' } }); break; }
      list.push(this.arg());
      if (!this.acceptOp(',')) break;
    }
    return list;
  };
  P.exprArray = function (closing) {
    const list = [];
    if (this.isOp(closing)) return list;
    for (;;) {
      if (this.isOp(closing)) { list.push({ k: 'nothing' }); break; }
      if (this.isOp(',')) list.push({ k: 'nothing' }); else list.push(this.expression());
      if (!this.acceptOp(',')) break;
    }
    return list;
  };
})();
