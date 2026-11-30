// A small DOM for tests: parses the site's own (well-formed) HTML into nodes that app.js, try-it.js and
// video-mode.js can run against, and collects the text a visitor would see. Not a general HTML parser.
const VOID = new Set(['meta', 'link', 'br', 'img', 'input', 'hr', 'source', 'area', 'base', 'col', 'wbr']);
const RAW = new Set(['script', 'style', 'textarea', 'title']);

const decode = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(Number(d)))
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export class Text {
  constructor(value) { this.nodeType = 3; this.nodeValue = value; this.parentNode = null; }
  get textContent() { return this.nodeValue; }
}

export class Element {
  constructor(tag, doc) {
    this.nodeType = 1;
    this.tagName = tag.toUpperCase();
    this.ownerDocument = doc;
    this.attrs = new Map();
    this.childNodes = [];
    this.parentNode = null;
    this.listeners = {};
    this._value = undefined;
  }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  hasAttribute(k) { return this.attrs.has(k); }
  removeAttribute(k) { this.attrs.delete(k); }
  get id() { return this.getAttribute('id') || ''; }
  get className() { return this.getAttribute('class') || ''; }
  set className(v) { this.setAttribute('class', v); }
  get classList() {
    const get = () => this.className.split(/\s+/).filter(Boolean);
    return {
      add: (...c) => { this.className = [...new Set([...get(), ...c])].join(' '); },
      remove: (...c) => { this.className = get().filter((x) => !c.includes(x)).join(' '); },
      contains: (c) => get().includes(c),
    };
  }
  get dataset() {
    const o = {};
    for (const [k, v] of this.attrs) if (k.startsWith('data-')) o[k.slice(5).replace(/-([a-z])/g, (m, c) => c.toUpperCase())] = v;
    return o;
  }
  get hidden() { return this.hasAttribute('hidden'); }
  set hidden(v) { if (v) this.setAttribute('hidden', ''); else this.removeAttribute('hidden'); }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  appendChild(n) { n.parentNode = this; this.childNodes.push(n); return n; }
  append(...kids) { for (const k of kids) this.appendChild(typeof k === 'string' ? new Text(k) : k); }
  replaceChildren(...kids) { this.childNodes = []; this.append(...kids); }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
  set textContent(v) { this.childNodes = []; this.append(String(v)); }
  get value() {
    if (this._value !== undefined) return this._value;
    if (this.tagName === 'TEXTAREA') return this.textContent;
    if (this.tagName === 'SELECT') {
      const opts = all(this, (n) => n.tagName === 'OPTION');
      const sel = opts.find((o) => o.hasAttribute('selected')) || opts[0];
      return sel ? (sel.getAttribute('value') ?? sel.textContent) : '';
    }
    return this.getAttribute('value') || '';
  }
  set value(v) { this._value = String(v); }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  async dispatch(type, event = {}) {
    const e = { type, target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...event };
    for (const f of this.listeners[type] || []) await f(e);
    return e;
  }
  click() { return this.dispatch('click'); }
  focus() {}
  querySelectorAll(sel) { return select(this, sel); }
  querySelector(sel) { return select(this, sel)[0] || null; }
}

function all(root, pred, out = []) {
  for (const c of root.childNodes) {
    if (c.nodeType !== 1) continue;
    if (pred(c)) out.push(c);
    all(c, pred, out);
  }
  return out;
}

// Selectors used by the site's scripts: "tag", "[attr]", "tag[attr]".
function select(root, sel) {
  const m = /^([a-z0-9]*)(?:\[([a-z-]+)\])?$/i.exec(sel.trim());
  if (!m) throw new Error(`fake-dom: unsupported selector ${sel}`);
  const [, tag, attr] = m;
  return all(root, (n) => (!tag || n.tagName === tag.toUpperCase()) && (!attr || n.hasAttribute(attr)));
}

export class Document {
  constructor() {
    this.nodeType = 9;
    this.childNodes = [];
    this.documentElement = null;
  }
  appendChild(n) { n.parentNode = this; this.childNodes.push(n); return n; }
  createElement(tag) { return new Element(tag, this); }
  createTextNode(t) { return new Text(t); }
  get body() { return this.documentElement && this.documentElement.querySelector('body'); }
  get head() { return this.documentElement && this.documentElement.querySelector('head'); }
  get title() { const t = this.documentElement && this.documentElement.querySelector('title'); return t ? t.textContent : ''; }
  set title(v) { const t = this.documentElement.querySelector('title'); if (t) t.textContent = v; }
  getElementById(id) { return all(this.documentElement, (n) => n.getAttribute('id') === id)[0] || null; }
  querySelectorAll(sel) { return select(this.documentElement, sel); }
  querySelector(sel) { return select(this.documentElement, sel)[0] || null; }
}

export function parseHtml(html) {
  const doc = new Document();
  const root = { appendChild: (n) => doc.appendChild(n) };
  const stack = [root];
  const top = () => stack[stack.length - 1];
  const re = /<!--[\s\S]*?-->|<![^>]*>|<\/([a-zA-Z0-9]+)\s*>|<([a-zA-Z0-9]+)((?:\s+[^\s=\/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(html))) {
    if (m[5] !== undefined) { top().appendChild(new Text(decode(m[5]))); continue; }
    if (m[1]) {
      const tag = m[1].toUpperCase();
      const i = stack.map((n) => n.tagName).lastIndexOf(tag);
      if (i > 0) stack.length = i;
      continue;
    }
    if (!m[2]) continue; // comment or doctype
    const tag = m[2].toLowerCase();
    const el = new Element(tag, doc);
    for (const a of m[3].matchAll(/([^\s=\/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) el.setAttribute(a[1].toLowerCase(), decode(a[2] ?? a[3] ?? a[4] ?? ''));
    top().appendChild(el);
    if (tag === 'html') doc.documentElement = el;
    if (VOID.has(tag) || m[4]) continue;
    if (RAW.has(tag)) {
      const end = html.toLowerCase().indexOf(`</${tag}`, re.lastIndex);
      const raw = html.slice(re.lastIndex, end < 0 ? html.length : end);
      if (raw) el.appendChild(new Text(tag === 'script' || tag === 'style' ? raw : decode(raw)));
      re.lastIndex = end < 0 ? html.length : html.indexOf('>', end) + 1;
      continue;
    }
    stack.push(el);
  }
  return doc;
}

// What a visitor sees: the title, text outside script, style and noscript, the text-bearing attributes,
// and the value shown in each text box.
export function visibleText(doc) {
  const out = [doc.title];
  const walk = (n) => {
    if (n.nodeType === 3) { out.push(n.nodeValue); return; }
    if (n.nodeType !== 1) return;
    if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'HEAD'].includes(n.tagName)) return;
    for (const a of ['title', 'alt', 'placeholder', 'aria-label']) if (n.hasAttribute(a)) out.push(n.getAttribute(a));
    if (n.tagName === 'TEXTAREA') { out.push(n.value); return; }
    for (const c of n.childNodes) walk(c);
  };
  walk(doc.documentElement);
  return out.join('\n');
}
