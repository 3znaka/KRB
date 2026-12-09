class FilterSyntaxError extends Error {
  constructor(message, position, source) {
    super(`${message} at position ${position}: ${source}`);
    this.position = position;
    this.source = source;
    this.name = "FilterSyntaxError";
  }
}
const OPERATORS = ["===", "!==", "==", "!=", "<=", ">=", "&&", "||", "<", ">", "=", "!"];
function tokenize(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const start = i++;
      let value = "";
      while (i < src.length && src[i] !== ch) {
        if (src[i] === "\\" && i + 1 < src.length) {
          value += src[i + 1];
          i += 2;
        } else value += src[i++];
      }
      if (i >= src.length) throw new FilterSyntaxError("Unterminated string", start, src);
      i++;
      out.push({ kind: "str", value, pos: start });
      continue;
    }
    if (/[0-9]/.test(ch)) {
      const start = i;
      while (i < src.length && /[0-9.]/.test(src[i])) i++;
      const text = src.slice(start, i);
      const value = Number(text);
      if (!Number.isFinite(value)) throw new FilterSyntaxError(`Bad number "${text}"`, start, src);
      out.push({ kind: "num", value, pos: start });
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i;
      while (i < src.length && /[\w$]/.test(src[i])) i++;
      out.push({ kind: "id", value: src.slice(start, i), pos: start });
      continue;
    }
    if (ch === "(" || ch === ")" || ch === "," || ch === ".") {
      out.push({ kind: "punct", value: ch, pos: i });
      i++;
      continue;
    }
    const op = OPERATORS.find((o) => src.startsWith(o, i));
    if (op) {
      out.push({ kind: "op", value: op, pos: i });
      i += op.length;
      continue;
    }
    throw new FilterSyntaxError(`Unexpected character "${ch}"`, i, src);
  }
  out.push({ kind: "eof", pos: src.length });
  return out;
}
class Parser {
  constructor(tokens, src) {
    this.tokens = tokens;
    this.src = src;
  }
  i = 0;
  parse() {
    const node = this.parseOr();
    const t = this.peek();
    if (t.kind !== "eof") this.fail(t, "Unexpected token");
    return node;
  }
  peek() {
    return this.tokens[this.i];
  }
  next() {
    return this.tokens[this.i++];
  }
  isOp(t, value) {
    return t.kind === "op" && t.value === value;
  }
  isId(t, value) {
    return t.kind === "id" && t.value === value;
  }
  expectPunct(value) {
    const t = this.next();
    if (t.kind !== "punct" || t.value !== value) this.fail(t, `Expected "${value}"`);
  }
  fail(t, message) {
    throw new FilterSyntaxError(message, t.pos, this.src);
  }
  parseOr() {
    let left = this.parseAnd();
    while (this.isOp(this.peek(), "||")) {
      this.next();
      left = { type: "or", left, right: this.parseAnd() };
    }
    return left;
  }
  parseAnd() {
    let left = this.parseComparison();
    while (this.isOp(this.peek(), "&&")) {
      this.next();
      left = { type: "and", left, right: this.parseComparison() };
    }
    return left;
  }
  parseComparison() {
    const left = this.parseUnary();
    const t = this.peek();
    if (this.isId(t, "in")) {
      this.next();
      return { type: "in", negated: false, left, list: this.parseList() };
    }
    if (this.isOp(t, "!") && this.tokens[this.i + 1]?.kind === "id" && this.tokens[this.i + 1].value === "in") {
      this.next();
      this.next();
      return { type: "in", negated: true, left, list: this.parseList() };
    }
    if (t.kind === "op") {
      const map = {
        "===": "===",
        "==": "===",
        "!==": "!==",
        "!=": "!==",
        "<": "<",
        "<=": "<=",
        ">": ">",
        ">=": ">=",
        "=": "==="
      };
      const op = map[t.value];
      if (op) {
        this.next();
        return { type: "cmp", op, left, right: this.parseUnary() };
      }
    }
    return left;
  }
  parseList() {
    this.expectPunct("(");
    const items = [];
    if (this.peek().kind === "punct" && this.peek().value === ")") {
      this.next();
      return items;
    }
    for (; ; ) {
      items.push(this.parseUnary());
      const t = this.next();
      if (t.kind === "punct" && t.value === ")") break;
      if (t.kind !== "punct" || t.value !== ",") this.fail(t, 'Expected "," or ")" in list');
    }
    return items;
  }
  parseUnary() {
    const t = this.peek();
    if (this.isOp(t, "!")) {
      this.next();
      return { type: "not", arg: this.parseUnary() };
    }
    return this.parsePrimary();
  }
  parsePrimary() {
    const t = this.next();
    if (t.kind === "num" || t.kind === "str") return { type: "lit", value: t.value };
    if (t.kind === "punct" && t.value === "(") {
      const inner = this.parseOr();
      this.expectPunct(")");
      return inner;
    }
    if (t.kind === "id") {
      if (t.value === "true") return { type: "lit", value: true };
      if (t.value === "false") return { type: "lit", value: false };
      if (t.value === "null") return { type: "lit", value: null };
      if (t.value === "has" && this.isPunct(this.peek(), "(")) {
        this.next();
        const arg = this.parseOr();
        this.expectPunct(")");
        return { type: "has", arg };
      }
      let node = { type: "ident", name: t.value };
      while (this.isPunct(this.peek(), ".")) {
        this.next();
        const p = this.next();
        if (p.kind !== "id") this.fail(p, 'Expected property name after "."');
        node = { type: "member", object: node, prop: p.value };
      }
      return node;
    }
    this.fail(t, "Unexpected token");
  }
  isPunct(t, value) {
    return t.kind === "punct" && t.value === value;
  }
}
const getOwn = (obj, key) => {
  if (obj === null || typeof obj !== "object") return void 0;
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : void 0;
};
const resolveIdent = (name, s) => {
  switch (name) {
    case "feature":
      return s.feature;
    case "props":
      return s.props;
    case "geometry":
    case "geometryType":
      return s.geometry;
    default:
      return getOwn(s.props, name);
  }
};
const evaluate = (node, s) => {
  switch (node.type) {
    case "lit":
      return node.value;
    case "ident":
      return resolveIdent(node.name, s);
    case "member":
      return getOwn(evaluate(node.object, s), node.prop);
    case "not":
      return !truthy(evaluate(node.arg, s));
    case "and":
      return truthy(evaluate(node.left, s)) && truthy(evaluate(node.right, s));
    case "or":
      return truthy(evaluate(node.left, s)) || truthy(evaluate(node.right, s));
    case "has":
      return evaluate(node.arg, s) !== void 0;
    case "in": {
      const value = evaluate(node.left, s);
      const hit = node.list.some((item) => evaluate(item, s) === value);
      return node.negated ? !hit : hit;
    }
    case "cmp": {
      const a = evaluate(node.left, s);
      const b = evaluate(node.right, s);
      switch (node.op) {
        case "===":
          return a === b;
        case "!==":
          return a !== b;
        case "<":
          return a < b;
        case "<=":
          return a <= b;
        case ">":
          return a > b;
        case ">=":
          return a >= b;
      }
    }
  }
};
const truthy = (v) => Boolean(v);
const compileFilterExpression = (expr) => {
  const ast = new Parser(tokenize(expr), expr).parse();
  return (feature) => {
    const props = feature.properties ?? {};
    const scope = {
      feature,
      props,
      geometry: feature.geometry?.type ?? null
    };
    return truthy(evaluate(ast, scope));
  };
};
export {
  FilterSyntaxError,
  compileFilterExpression
};
