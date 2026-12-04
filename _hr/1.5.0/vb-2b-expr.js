'use strict';
/* HTML速跑 · VB 解释器 ② 语法分析：表达式（挂在 VB.Parser.prototype 上，vb-2-parse.js 之后加载）
   运算优先级（从低到高）：OrElse/Or → Xor → AndAlso/And → Not → Is/IsNot/Like → 比较 → & → 加减
   → 乘除整除Mod → 一元正负 → ^ → 后缀（成员、调用、索引）→ 基础项。VB 里 -2^2 = 4（负号比乘方优先）。 */
window.VB = window.VB || {};
(function () {
  const P = VB.Parser.prototype, err = VB.err;
  const CONV = { CBOOL: 1, CBYTE: 1, CCHAR: 1, CDATE: 1, CDEC: 1, CDBL: 1, CINT: 1, CLNG: 1, CSBYTE: 1, CSHORT: 1, CSNG: 1, CSTR: 1, CUINT: 1, CULNG: 1, CUSHORT: 1, COBJ: 1 };
  const TYPE_KW = { STRING: 1, INTEGER: 1, DOUBLE: 1, LONG: 1, SINGLE: 1, DECIMAL: 1, DATE: 1, CHAR: 1, BOOLEAN: 1, OBJECT: 1, BYTE: 1, SHORT: 1, SBYTE: 1, UINTEGER: 1, ULONG: 1, USHORT: 1, UINT32: 1, UINT64: 1, INT32: 1, INT64: 1 };

  P.expression = function () { return this.orExpr(); };
  /* 不含比较/逻辑运算的表达式：给"赋值目标 / 调用语句"用，免得把 a = 1 里的 = 当成比较 */
  P.simpleExpr = function () { return this.concatExpr(); };
  const bin = function (op, a, b) { return { k: 'bin', op: op, a: a, b: b, line: b.line || a.line }; };

  P.orExpr = function () {
    let l = this.xorExpr();
    for (;;) { if (this.acceptKw('OrElse')) l = bin('OrElse', l, this.xorExpr()); else if (this.acceptKw('Or')) l = bin('Or', l, this.xorExpr()); else if (this.acceptOp('??')) l = bin('??', l, this.xorExpr()); else return l; }
  };
  P.xorExpr = function () { let l = this.andExpr(); while (this.acceptKw('Xor')) l = bin('Xor', l, this.andExpr()); return l; };
  P.andExpr = function () {
    let l = this.notExpr();
    for (;;) { if (this.acceptKw('AndAlso')) l = bin('AndAlso', l, this.notExpr()); else if (this.acceptKw('And')) l = bin('And', l, this.notExpr()); else return l; }
  };
  P.notExpr = function () { if (this.acceptKw('Not')) return { k: 'un', op: 'Not', a: this.notExpr() }; return this.isExpr(); };
  P.isExpr = function () {
    let l = this.cmpExpr();
    for (;;) {
      if (this.acceptKw('IsNot')) l = { k: 'is', a: l, b: this.cmpExpr(), neg: true };
      else if (this.acceptKw('Is')) l = { k: 'is', a: l, b: this.cmpExpr(), neg: false };
      else return l;
    }
  };
  P.cmpExpr = function () {
    let l = this.concatExpr();
    for (;;) {
      const tk = this.peek();
      if (tk.t === 'op' && /^(=|<>|<=|>=|<|>)$/.test(tk.v)) { this.next(); l = bin(tk.v, l, this.concatExpr()); }
      else if (this.acceptKw('Like')) l = { k: 'like', a: l, b: this.concatExpr() };
      else return l;
    }
  };
  P.concatExpr = function () { let l = this.addExpr(); while (this.acceptOp('&')) l = bin('&', l, this.addExpr()); return l; };
  P.addExpr = function () {
    let l = this.mulExpr();
    for (;;) { if (this.acceptOp('+')) l = bin('+', l, this.mulExpr()); else if (this.acceptOp('-')) l = bin('-', l, this.mulExpr()); else return l; }
  };
  P.mulExpr = function () {
    let l = this.unaryExpr();
    for (;;) {
      if (this.acceptOp('*')) l = bin('*', l, this.unaryExpr());
      else if (this.acceptOp('/')) l = bin('/', l, this.unaryExpr());
      else if (this.acceptOp('\\')) l = bin('\\', l, this.unaryExpr());
      else if (this.acceptKw('Mod')) l = bin('Mod', l, this.unaryExpr());
      else return l;
    }
  };
  P.unaryExpr = function () {
    if (this.acceptOp('-')) { const base = { k: 'un', op: '-', a: this.unaryBase() }; if (this.acceptOp('^')) return bin('^', base, this.unaryExpr()); return base; }
    return this.powerExpr();
  };
  P.unaryBase = function () { if (this.acceptOp('-')) return { k: 'un', op: '-', a: this.unaryBase() }; if (this.acceptOp('+')) return this.unaryBase(); return this.postfixExpr(); };
  P.powerExpr = function () { const b = this.postfixExpr(); if (this.acceptOp('^')) return bin('^', b, this.unaryExpr()); return b; };

  /* 后缀：.成员、?.成员、!成员、(实参)——调用和下标语法相同，运行时再分 */
  P.memberName = function () { const tk = this.peek(); if (tk.t !== 'id' && tk.t !== 'kw') this.fail('「.」后面应当是成员名'); this.next(); return tk.v; };
  P.postfixExpr = function () {
    /* 语句开头的「.成员」是 With 块里的简写 */
    let e = this.isOp('.') ? { k: 'withobj', line: this.line() } : this.primary();
    const line = e.line || this.line();
    for (;;) {
      if (this.isOp('.') || this.isOp('?.')) {
        this.next(); const nm = this.memberName();
        if (this.acceptOp('(')) { const a = this.isOp(')') ? [] : this.args(')'); this.expectOp(')'); e = { k: 'call', callee: { k: 'member', obj: e, name: nm, line: line }, args: a, line: line }; }
        else e = { k: 'member', obj: e, name: nm, line: line };
      } else if (this.acceptOp('!')) { e = { k: 'member', obj: e, name: this.memberName(), bang: true, line: line }; }
      else if (this.isOp('(')) { this.next(); const a = this.isOp(')') ? [] : this.args(')'); this.expectOp(')'); e = { k: 'call', callee: e, args: a, line: line }; }
      else return e;
    }
  };

  P.primary = function () {
    const tk = this.peek(), line = tk.line;
    if (tk.t === 'num') { this.next(); return { k: 'num', v: tk.v, line: line }; }
    if (tk.t === 'str') { this.next(); return { k: 'str', v: tk.v, line: line }; }
    if (tk.t === 'char') { this.next(); return { k: 'char', v: tk.v, line: line }; }
    if (tk.t === 'date') { this.next(); return { k: 'date', v: tk.v, line: line }; }
    if (tk.t === 'istr') { this.next(); return this.interpolated(tk.v, line); }
    if (tk.t === 'id') {
      if (tk.v.toUpperCase() === 'AGGREGATE' && this.peek(1).t === 'id' && this.isWord('IN', 2)) return this.query(line, true);   /* Aggregate x In xs … Into Sum(x) */
      if (tk.v.toUpperCase() === 'GETTYPE' && this.isOp('(', 1)) { this.next(); this.expectOp('('); const ty = this.typeExpr(); this.expectOp(')'); return { k: 'gettype', type: ty, line: line }; }   /* GetType(T)：词法层不是关键字 */
      this.next(); return { k: 'id', name: tk.v, line: line };
    }
    if (tk.t === 'op') {
      if (tk.v === '(') { this.next(); const e = this.expression(); this.expectOp(')'); e.paren = true; return e; }
      if (tk.v === '{') { this.next(); const items = this.exprArray('}'); this.expectOp('}'); return { k: 'array', items: items, line: line }; }
    }
    if (tk.t === 'kw') {
      const up = tk.v.toUpperCase();                              /* 一律用大写比较：VB 不区分大小写 */
      if (up === 'FROM' && this.isWord('IN', 2) && this.peek(1).t === 'id') return this.query(line, false);   /* From x In xs … */
      if (VB.CTX && VB.CTX[up]) { this.next(); return { k: 'id', name: tk.v, line: line }; }   /* 上下文关键字当普通名字用 */
      if (up === 'TRUE' || up === 'FALSE') { this.next(); return { k: 'bool', v: up === 'TRUE', line: line }; }
      if (up === 'NOTHING') { this.next(); return { k: 'nothing', line: line }; }
      if (up === 'ME') { this.next(); return { k: 'me', line: line }; }
      if (up === 'MYBASE' || up === 'MYCLASS') { this.next(); return { k: 'me', base: true, line: line }; }
      if (up === 'NEW') return this.newExpr();
      if (up === 'IF') { this.next(); this.expectOp('('); const c = this.expression(); this.expectOp(','); const a = this.expression(); this.expectOp(','); const b = this.expression(); this.expectOp(')'); return { k: 'ifexpr', c: c, a: a, b: b, line: line }; }
      if (up === 'GETTYPE') { this.next(); this.expectOp('('); const ty = this.typeExpr(); this.expectOp(')'); return { k: 'gettype', type: ty, line: line }; }
      if (up === 'ADDRESSOF') { this.next(); return { k: 'addressof', target: this.lvalue(), line: line }; }
      if (up === 'CTYPE' || up === 'DIRECTCAST' || up === 'TRYCAST') { this.next(); this.expectOp('('); const x = this.expression(); this.expectOp(','); const t = this.typeExpr(); this.expectOp(')'); return { k: 'ctype', x: x, type: t, try: up === 'TRYCAST', line: line }; }
      if (up === 'TYPEOF') { this.next(); const o = this.concatExpr(); this.expectKw('Is'); const tt = this.typeExpr(); return { k: 'typeof', x: o, type: tt, neg: this.acceptKw('Not'), line: line }; }
      if (up === 'FUNCTION' || up === 'SUB') return this.lambda();
      if (CONV[up]) { this.next(); return { k: 'id', name: tk.v, line: line }; }      /* CInt/CStr…：按函数调用处理 */
      if (TYPE_KW[up]) { this.next(); return { k: 'id', name: tk.v, isType: true, line: line }; }   /* String.Join / Integer.Parse…：关键字类型名当类型用 */
    }
    this.fail('这里应当是一个表达式');
  };

  /* 单词比较：Where / Order By / Skip / Take 这些 LINQ 子句关键字在词法层是普通标识符，所以 id 和 kw 都算 */
  P.isWord = function (w, off) { const tk = this.peek(off); return (tk.t === 'id' || tk.t === 'kw') && tk.v.toUpperCase() === String(w).toUpperCase(); };
  P.acceptWord = function (w) { if (this.isWord(w, 0)) { this.next(); return true; } return false; };
  /* LINQ 查询表达式：
     From x In xs [, y In ys] { Where 条件 | Order By 键 [Ascending|Descending] [, …] | Skip n | Take n | Let y = 表达式 | From … } [Select [Distinct] 表达式 [, …]]
     Aggregate x In xs { Where … } Into Count() | Sum(x) | Average(x) | Min(x) | Max(x) | Any(x) | All(x) [, …]
     → { k:'query', clauses:[{c:'from',srcs}|{c:'where',e}|{c:'order',keys}|{c:'skip',e}|{c:'take',e}|{c:'let',name,e}], select:{distinct, items}|null, into:[{fn, e}]|null } */
  P.query = function (line, aggregate) {
    const q = { k: 'query', line: line, clauses: [], select: null, distinct: false, into: null };
    const srcs = function (self) { const a = []; do { const nm = self.ident(); self.expectKw('In'); a.push({ name: nm, src: self.expression() }); } while (self.acceptOp(',')); return a; };
    if (aggregate) { this.next(); q.clauses.push({ c: 'from', srcs: srcs(this) }); }
    let needFrom = true;
    for (;;) {
      if (this.isKw('From') && this.peek(1).t === 'id' && this.isWord('IN', 2)) { this.next(); q.clauses.push({ c: 'from', srcs: srcs(this) }); needFrom = false; continue; }
      if (needFrom) break;
      if (this.acceptWord('Where')) { q.clauses.push({ c: 'where', e: this.expression() }); continue; }
      if (this.isWord('Order') && this.isWord('By', 1)) {
        this.next(); this.next(); const keys = [];
        do { const e = this.expression(); keys.push({ e: e, desc: this.acceptWord('Descending') ? true : !this.acceptWord('Ascending') }); } while (this.acceptOp(','));
        q.clauses.push({ c: 'order', keys: keys }); continue;
      }
      if (this.acceptWord('Skip')) { q.clauses.push({ c: 'skip', e: this.expression() }); continue; }
      if (this.acceptWord('Take')) { q.clauses.push({ c: 'take', e: this.expression() }); continue; }
      if (this.acceptWord('Let')) { const nm = this.ident(); this.expectOp('='); q.clauses.push({ c: 'let', name: nm, e: this.expression() }); continue; }
      if (aggregate && this.acceptWord('Into')) {
        q.into = [];
        do { const fn = this.ident(); this.expectOp('('); q.into.push({ fn: fn, e: this.isOp(')') ? null : this.expression() }); this.expectOp(')'); } while (this.acceptOp(','));
        break;
      }
      if (this.acceptKw('Select')) { q.distinct = this.acceptWord('Distinct'); q.select = { distinct: q.distinct, items: [this.expression()] }; while (this.acceptOp(',')) q.select.items.push(this.expression()); break; }
      if (this.isWord('Group') && this.isWord('By', 1)) throw err('BC30035: 这个解释器不支持 Group By，请用 Dictionary 手动分组。', line);
      if (this.isWord('Join')) throw err('BC30035: 这个解释器不支持 Join 子句，请改用 Where 配合两个 From。', line);
      break;
    }
    return q;
  };

  /* New T(实参) [With {…}] [From {…}] ｜ New T() {…} ｜ New T(n) {…} ｜ New With {.a = 1} 匿名类型 */
  P.newExpr = function () {
    const line = this.line(); this.next();
    if (this.isKw('With')) {                            /* New With {.a = 1, .b = 2}：匿名类型 */
      this.next(); this.expectOp('{'); const fields = [];
      if (!this.isOp('}')) do { this.acceptOp('.'); const pn = this.memberName(); this.expectOp('='); fields.push({ name: pn, value: this.expression() }); } while (this.acceptOp(','));
      this.expectOp('}');
      return { k: 'new', type: { name: '<anonymous>', args: [], arr: 0 }, anon: fields, args: null, arr: null, withInit: null, fromInit: null, line: line };
    }
    const node = { k: 'new', type: this.typeExpr(true), args: null, arr: null, withInit: null, fromInit: null, line: line };
    /* New Integer() {1,2} / New String(10) {} 这种：类型后的括号已由 typeExpr 吃掉 */
    for (;;) {
      if (this.isOp('(')) { this.next(); node.args = this.isOp(')') ? [] : this.args(')'); this.expectOp(')'); }
      else if (this.acceptKw('With')) { this.expectOp('{'); node.withInit = []; if (!this.isOp('}')) do { this.acceptOp('.'); const pn = this.typeName(); this.expectOp('='); node.withInit.push({ name: pn, value: this.expression() }); } while (this.acceptOp(',')); this.expectOp('}'); }
      else if (this.acceptKw('From')) { this.expectOp('{'); node.fromInit = this.isOp('}') ? [] : this.exprArray('}'); this.expectOp('}'); }
      else if (this.isOp('{')) { this.next(); node.arr = this.exprArray('}'); this.expectOp('}'); }
      else break;
    }
    return node;
  };

  /* lambda：单行 Function(x) x * 2 ｜ Function(x) As Long … ｜ Sub(x) 语句；
     多行（参数表后直接换行，函数体到 End Function / End Sub 为止）：
       Dim act = Sub(z As Integer)
         total += z
       End Sub */
  P.lambda = function () {
    const line = this.line(), kind = this.next().v.toLowerCase();
    const params = [];
    if (this.acceptOp('(')) { if (!this.isOp(')')) { do { const nm = this.ident(); let ty = null; if (this.acceptKw('As')) ty = this.typeExpr(); params.push({ name: nm, type: ty, byRef: false, optional: false, def: null, arr: 0 }); } while (this.acceptOp(',')); } this.expectOp(')'); }
    let ret = null; if (kind === 'function' && this.acceptKw('As')) ret = this.typeExpr();
    if (this.peek().t === 'nl') {
      this.skipSep();
      const body = this.block(['End']);
      this.expectEnd(kind === 'function' ? 'Function' : 'Sub');
      return { k: 'lambda', params: params, ret: ret, body: body, line: line };
    }
    if (kind === 'function') return { k: 'lambda', params: params, ret: ret, expr: this.expression(), line: line };
    const body = [];
    for (;;) { body.push(this.statement()); if (!this.acceptOp(':') || this.isOp(')')) break; }
    return { k: 'lambda', params: params, ret: null, body: body, line: line };
  };

  /* $"文本 {表达式[,对齐][:格式]} {{ }}" */
  P.interpolated = function (text, line) {
    const parts = []; let lit = '', i = 0;
    while (i < text.length) {
      const c = text.charAt(i);
      if (c === '{' && text.charAt(i + 1) === '{') { lit += '{'; i += 2; continue; }
      if (c === '}' && text.charAt(i + 1) === '}') { lit += '}'; i += 2; continue; }
      if (c === '{') {
        let j = i + 1, depth = 1, inStr = false;
        while (j < text.length && depth > 0) {
          const d = text.charAt(j);
          if (d === '"') inStr = !inStr;
          else if (!inStr && d === '{') depth++;
          else if (!inStr && d === '}') depth--;
          j++;
        }
        if (depth !== 0) throw err('BC30035: 插值字符串里的 { 没有配对的 }。', line);
        let inner = text.slice(i + 1, j - 1), align = 0, fmt = null;
        const ci = inner.lastIndexOf(':'); if (ci >= 0) { fmt = inner.slice(ci + 1); inner = inner.slice(0, ci); }
        const cm = inner.match(/,(-?\d+)\s*$/); if (cm) { align = +cm[1]; inner = inner.slice(0, cm.index); }
        const p = new VB.Parser(VB.lex(inner));
        const e = p.expression(); if (p.peek().t !== 'nl' && p.peek().t !== 'eof') throw err('BC30035: 插值字符串里的表达式无法识别：' + inner, line);
        if (lit) { parts.push({ lit: lit }); lit = ''; }
        parts.push({ expr: e, align: align, fmt: fmt });
        i = j; continue;
      }
      lit += c; i++;
    }
    if (lit) parts.push({ lit: lit });
    return { k: 'istr', parts: parts, line: line };
  };
})();
