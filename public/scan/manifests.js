// Scriptsold Scan v0.2.0 (row 5885): reads dependency files in the page. Pure functions: no page, no network.
// parseManifest(fileName, text) -> null (not a dependency file) or
//   { kind, packages: [{ eco, name, version, exact }], runtimes: [{ product, version, from }] }
// eco: npm | pypi | gem | composer | cargo | maven | go. version: the exact or lowest version named ('' if none).
// runtimes: endoflife.date product slugs (nodejs, python, ...) with the version the file pins.
// Lockfiles (row 6002): every resolved package, deduped by name@version, with direct (true, false, or null when the file
// cannot tell), parent (the package that requires it) and via (the direct dependency that brings it in).

const MAX_PACKAGES = 400;

const lower = (s) => String(s || '').trim().toLowerCase();
const pypiName = (n) => lower(n).replace(/[-_.]+/g, '-');
// The lowest concrete version in a range such as ^1.2.3, ~>2.0, >=3.8,<4, ==1.0.0, 1.2.* ('' if none).
export function lowVersion(range) {
  const m = /(\d+(?:\.\d+){0,3})/.exec(String(range || '').replace(/\.\*/g, ''));
  return m ? m[1] : '';
}
const isExact = (range) => /^\s*(==|=)?\s*v?\d+(\.\d+){1,3}([-+.][0-9A-Za-z.-]+)?\s*$/.test(String(range || ''));

// Framework or runtime packages that endoflife.date tracks, by ecosystem.
const FRAMEWORKS = {
  npm: { react: 'react', vue: 'vue', '@angular/core': 'angular', angular: 'angularjs', next: 'nextjs', nuxt: 'nuxt', electron: 'electron', jquery: 'jquery', bootstrap: 'bootstrap', 'ember-source': 'emberjs' },
  pypi: { django: 'django' },
  gem: { rails: 'rails' },
  composer: { 'laravel/framework': 'laravel', 'symfony/symfony': 'symfony', 'symfony/http-kernel': 'symfony', 'drupal/core': 'drupal' },
  maven: { 'org.springframework.boot:spring-boot': 'spring-boot', 'org.springframework.boot:spring-boot-starter-parent': 'spring-boot', 'org.springframework:spring-core': 'spring-framework' },
};
// Docker base images -> endoflife.date product.
const IMAGES = {
  node: 'nodejs', python: 'python', ruby: 'ruby', php: 'php', golang: 'go', 'eclipse-temurin': 'eclipse-temurin', openjdk: 'eclipse-temurin',
  postgres: 'postgresql', mysql: 'mysql', mariadb: 'mariadb', redis: 'redis', mongo: 'mongodb', nginx: 'nginx', httpd: 'apache-http-server',
  alpine: 'alpine-linux', debian: 'debian', ubuntu: 'ubuntu', centos: 'centos', amazonlinux: 'amazon-linux', elasticsearch: 'elasticsearch', rabbitmq: 'rabbitmq',
};

function frameworkRuntimes(packages, from) {
  const out = [];
  for (const p of packages) {
    const product = FRAMEWORKS[p.eco]?.[p.name];
    if (product && p.version) out.push({ product, version: p.version, from: `${p.name} in ${from}` });
  }
  return out;
}

function jsonOf(text) {
  try { const v = JSON.parse(String(text)); return v && typeof v === 'object' ? v : null; } catch { return null; }
}

// ---- one parser per file kind; each returns { packages, runtimes } ----
function packageJson(obj) {
  const packages = [];
  for (const sec of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    for (const [name, range] of Object.entries(obj[sec] || {})) {
      if (typeof range !== 'string' || /^(file:|link:|git|github:|https?:|workspace:)/.test(range)) continue;
      packages.push({ eco: 'npm', name: lower(name), version: lowVersion(range), exact: isExact(range) });
    }
  }
  const runtimes = [];
  if (obj.engines && typeof obj.engines.node === 'string' && lowVersion(obj.engines.node)) runtimes.push({ product: 'nodejs', version: lowVersion(obj.engines.node), from: 'engines.node in package.json' });
  return { packages, runtimes };
}
// Resolved packages plus who requires whom -> the same list with direct / parent / via set.
// nodes: [{ key, eco, name, version, deps: [key] }]; roots: keys of the direct dependencies, or null when the file does not say
// (then the packages no other package requires count as direct). Breadth first, so via is the nearest direct dependency.
function withGraph(nodes, roots) {
  const byKey = new Map(nodes.map((n) => [n.key, n]));
  const required = new Set(nodes.flatMap((n) => n.deps));
  const rootKeys = (roots || nodes.filter((n) => !required.has(n.key)).map((n) => n.key)).filter((k) => byKey.has(k));
  const info = new Map(rootKeys.map((k) => [k, { direct: true, parent: null, via: null }]));
  let level = rootKeys.map((k) => ({ key: k, via: byKey.get(k).name }));
  while (level.length) {
    const next = [];
    for (const { key, via } of level) {
      for (const d of byKey.get(key).deps) {
        if (info.has(d) || !byKey.has(d)) continue;
        info.set(d, { direct: false, parent: byKey.get(key).name, via });
        next.push({ key: d, via });
      }
    }
    level = next;
  }
  const out = [];
  const seen = new Set();
  for (const n of nodes) {
    const id = `${n.eco}:${n.name}@${n.version}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const i = info.get(n.key) || { direct: roots ? false : null, parent: null, via: null };
    out.push({ eco: n.eco, name: n.name, version: n.version, exact: true, direct: i.direct, parent: i.parent, via: i.via, ...(n.extra || {}) });
  }
  return out;
}
// npm's lookup: node_modules/<name> under the requiring package first, then each folder up to the top.
function npmResolve(packages, from, name) {
  let base = from;
  for (;;) {
    const k = `${base ? `${base}/` : ''}node_modules/${name}`;
    if (packages[k]) return k;
    if (!base) return null;
    const i = base.lastIndexOf('/node_modules/');
    base = i >= 0 ? base.slice(0, i) : '';
  }
}
function packageLock(obj) {
  const root = obj.packages?.[''];
  if (obj.packages && typeof obj.packages === 'object') {   // lockfileVersion 2 and 3
    const all = obj.packages;
    const nodes = [];
    for (const [path, d] of Object.entries(all)) {
      if (!path || !d || d.link || !d.version || !path.includes('node_modules/')) continue;
      const name = lower(d.name || path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length));
      const req = { ...d.dependencies, ...d.optionalDependencies, ...d.peerDependencies };
      const deps = Object.keys(req).map((n) => npmResolve(all, path, n)).filter(Boolean);
      nodes.push({ key: path, eco: 'npm', name, version: d.version, deps, extra: d.deprecated ? { lockDeprecated: String(d.deprecated) } : null });
    }
    const direct = root ? Object.keys({ ...root.dependencies, ...root.devDependencies, ...root.optionalDependencies, ...root.peerDependencies }) : null;
    const rootKeys = direct ? direct.map((n) => npmResolve(all, '', n)).filter(Boolean) : null;
    return { packages: withGraph(nodes, rootKeys), runtimes: [] };
  }
  // lockfileVersion 1: nested "dependencies" with "requires"; the file has no list of direct ones.
  const nodes = [];
  const walk = (deps, path) => {
    for (const [name, d] of Object.entries(deps || {})) {
      if (!d || !d.version || /^(file:|link:|git)/.test(d.version)) continue;
      const key = `${path}node_modules/${name}`;
      nodes.push({ key, eco: 'npm', name: lower(name), version: d.version, deps: [], requires: Object.keys(d.requires || {}), path, extra: d.deprecated ? { lockDeprecated: String(d.deprecated) } : null });
      walk(d.dependencies, `${key}/`);
    }
  };
  walk(obj.dependencies, '');
  const byKey = new Map(nodes.map((n) => [n.key, n]));
  for (const n of nodes) {
    n.deps = n.requires.map((r) => {
      let base = `${n.key}/`;
      for (;;) {
        const k = `${base}node_modules/${r}`;
        if (byKey.has(k)) return k;
        if (base === '') return null;
        const i = base.slice(0, -1).lastIndexOf('node_modules/');
        base = i > 0 ? base.slice(0, i) : '';
      }
    }).filter(Boolean);
  }
  return { packages: withGraph(nodes, null), runtimes: [] };
}
function requirementsTxt(text) {
  const packages = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const l = raw.replace(/#.*/, '').trim();
    if (!l || /^(-|git\+|https?:|\.|\/)/.test(l)) continue;
    const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)(\[[^\]]*\])?\s*(.*)$/.exec(l);
    if (m) packages.push({ eco: 'pypi', name: pypiName(m[1]), version: lowVersion(m[3].split(';')[0]), exact: /^===?\s*[\d.]+\s*(;|$)/.test(m[3]) });
  }
  return { packages, runtimes: [] };
}
// Only the parts of TOML these files use: [section] headers, key = "string", key = { version = "..." }, and arrays of strings.
function tomlSections(text) {
  const sections = {};
  let cur = '';
  let arrKey = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const l = raw.replace(/\s+#.*$/, '').trim();
    if (!l) continue;
    if (arrKey) {
      for (const s of l.matchAll(/"([^"]*)"|'([^']*)'/g)) sections[cur][arrKey].push(s[1] ?? s[2]);
      if (l.includes(']')) arrKey = null;
      continue;
    }
    const h = /^\[([^\]]+)\]$/.exec(l);
    if (h) { cur = h[1].trim(); sections[cur] = sections[cur] || {}; continue; }
    const kv = /^("?[A-Za-z0-9_.@/-]+"?)\s*=\s*(.*)$/.exec(l);
    if (!kv) continue;
    const key = kv[1].replace(/"/g, '');
    sections[cur] = sections[cur] || {};
    const v = kv[2];
    if (v.startsWith('[')) {
      sections[cur][key] = [...v.matchAll(/"([^"]*)"|'([^']*)'/g)].map((s) => s[1] ?? s[2]);
      if (!v.includes(']')) arrKey = key;
    } else if (v.startsWith('{')) {
      const vm = /version\s*=\s*["']([^"']+)["']/.exec(v);
      sections[cur][key] = vm ? vm[1] : '';
    } else sections[cur][key] = v.replace(/^["']|["']$/g, '');
  }
  return sections;
}
function pyprojectToml(text) {
  const s = tomlSections(text);
  const packages = [];
  const runtimes = [];
  for (const dep of s.project?.dependencies || []) {
    const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)(\[[^\]]*\])?\s*(.*)$/.exec(dep.trim());
    if (m) packages.push({ eco: 'pypi', name: pypiName(m[1]), version: lowVersion(m[3].split(';')[0]), exact: /^==/.test(m[3].trim()) });
  }
  const poetry = s['tool.poetry.dependencies'] || {};
  for (const [name, range] of Object.entries(poetry)) {
    if (name === 'python') continue;
    packages.push({ eco: 'pypi', name: pypiName(name), version: lowVersion(range), exact: isExact(range) });
  }
  const py = s.project?.['requires-python'] || poetry.python;
  if (py && lowVersion(py)) runtimes.push({ product: 'python', version: lowVersion(py), from: 'requires-python in pyproject.toml' });
  return { packages, runtimes };
}
function pipfileLock(obj) {
  const packages = [];
  for (const sec of ['default', 'develop']) {
    for (const [name, d] of Object.entries(obj[sec] || {})) if (d && typeof d.version === 'string') packages.push({ eco: 'pypi', name: pypiName(name), version: lowVersion(d.version), exact: true, direct: null, parent: null, via: null });
  }
  const runtimes = [];
  const pv = obj._meta?.requires?.python_full_version || obj._meta?.requires?.python_version;
  if (pv) runtimes.push({ product: 'python', version: pv, from: '_meta.requires in Pipfile.lock' });
  return { packages, runtimes };
}
// poetry.lock: [[package]] blocks with name, version and a [package.dependencies] table. The direct ones live in
// pyproject.toml, so here the packages nothing else requires count as direct.
function poetryLock(text) {
  const nodes = [];
  let cur = null;
  let inDeps = false;
  for (const raw of String(text).split(/\r?\n/)) {
    const l = raw.trim();
    if (l === '[[package]]') { cur = { eco: 'pypi', name: '', version: '', depNames: [] }; nodes.push(cur); inDeps = false; continue; }
    if (/^\[/.test(l)) { inDeps = l === '[package.dependencies]'; if (!l.startsWith('[package.')) cur = null; continue; }   // [package.extras] etc. stay with the package
    if (!cur) continue;
    const kv = /^("?[A-Za-z0-9_.-]+"?)\s*=\s*(.*)$/.exec(l);
    if (!kv) continue;
    const key = kv[1].replace(/"/g, '');
    if (inDeps) cur.depNames.push(pypiName(key));
    else if (key === 'name') cur.name = pypiName(kv[2].replace(/^["']|["']$/g, ''));
    else if (key === 'version') cur.version = kv[2].replace(/^["']|["']$/g, '');
  }
  const ok = nodes.filter((n) => n.name && n.version);
  const byName = new Map(ok.map((n) => [n.name, `${n.name}@${n.version}`]));
  return { packages: withGraph(ok.map((n) => ({ key: `${n.name}@${n.version}`, eco: 'pypi', name: n.name, version: n.version, deps: n.depNames.map((d) => byName.get(d)).filter(Boolean) })), null), runtimes: [] };
}
// Cargo.lock: [[package]] blocks; the workspace's own crates have no source, and their dependencies are the direct ones.
function cargoLock(text) {
  const blocks = [];
  let cur = null;
  let inDeps = false;
  for (const raw of String(text).split(/\r?\n/)) {
    const l = raw.trim();
    if (l === '[[package]]') { cur = { name: '', version: '', source: '', deps: [] }; blocks.push(cur); inDeps = false; continue; }
    if (/^\[/.test(l)) { cur = null; continue; }
    if (!cur) continue;
    if (inDeps) { for (const s of l.matchAll(/"([^"]+)"/g)) cur.deps.push(s[1]); if (l.includes(']')) inDeps = false; continue; }
    const kv = /^([a-z_-]+)\s*=\s*(.*)$/.exec(l);
    if (!kv) continue;
    if (kv[1] === 'dependencies') { for (const s of kv[2].matchAll(/"([^"]+)"/g)) cur.deps.push(s[1]); inDeps = !kv[2].includes(']'); continue; }
    if (['name', 'version', 'source'].includes(kv[1])) cur[kv[1]] = kv[2].replace(/^"|"$/g, '');
  }
  const ok = blocks.filter((b) => b.name && b.version);
  const keyOf = (spec) => {   // "name" or "name 1.2.3" or "name 1.2.3 (registry+...)"
    const [n, v] = spec.split(' ');
    const m = ok.filter((b) => b.name === n && (!v || b.version === v));
    return m.length ? `${m[0].name}@${m[0].version}` : null;
  };
  const local = ok.filter((b) => !b.source);
  const nodes = ok.filter((b) => b.source).map((b) => ({ key: `${b.name}@${b.version}`, eco: 'cargo', name: lower(b.name), version: b.version, deps: b.deps.map(keyOf).filter(Boolean) }));
  const roots = local.length ? [...new Set(local.flatMap((b) => b.deps.map(keyOf).filter(Boolean)))] : null;
  return { packages: withGraph(nodes, roots), runtimes: [] };
}
function gemfileLock(text) {
  const runtimes = [];
  const lines = String(text).split(/\r?\n/);
  const nodes = [];
  const directNames = [];
  let section = '';
  let inSpecs = false;
  let cur = null;
  for (let i = 0; i < lines.length; i += 1) {
    const l = lines[i];
    if (/^\S/.test(l)) { section = l.trim(); inSpecs = false; cur = null; }
    if (/^\s{2}specs:\s*$/.test(l)) { inSpecs = true; continue; }
    if (inSpecs) {
      const m = /^ {4}([A-Za-z0-9._-]+) \(([^)]+)\)\s*$/.exec(l);
      if (m) { cur = { key: lower(m[1]), eco: 'gem', name: lower(m[1]), version: m[2].split('-')[0], deps: [] }; nodes.push(cur); continue; }
      const d = /^ {6}([A-Za-z0-9._-]+)/.exec(l);
      if (d && cur) cur.deps.push(lower(d[1]));
    }
    if (section === 'DEPENDENCIES') { const d = /^ {2}([A-Za-z0-9._-]+)/.exec(l); if (d) directNames.push(lower(d[1])); }
    if (/^RUBY VERSION/.test(l)) {
      const rv = /ruby\s+(\d+(\.\d+)+)/.exec(lines[i + 1] || '');
      if (rv) runtimes.push({ product: 'ruby', version: rv[1], from: 'RUBY VERSION in Gemfile.lock' });
    }
  }
  return { packages: withGraph(nodes, directNames.length ? directNames : null), runtimes };
}
function composerJson(obj) {
  const packages = [];
  const runtimes = [];
  for (const sec of ['require', 'require-dev']) {
    for (const [name, range] of Object.entries(obj[sec] || {})) {
      if (name === 'php') { if (lowVersion(range)) runtimes.push({ product: 'php', version: lowVersion(range), from: 'require.php in composer.json' }); continue; }
      if (!name.includes('/') || /^ext-|^lib-/.test(name)) continue;
      packages.push({ eco: 'composer', name: lower(name), version: lowVersion(range), exact: isExact(range) });
    }
  }
  return { packages, runtimes };
}
function composerLock(obj) {
  const nodes = [];
  for (const sec of ['packages', 'packages-dev']) {
    for (const p of obj[sec] || []) {
      if (!p || !p.name) continue;
      const deps = Object.keys({ ...p.require }).filter((n) => n.includes('/')).map(lower);
      nodes.push({ key: lower(p.name), eco: 'composer', name: lower(p.name), version: lowVersion(p.version), deps, extra: p.abandoned ? { abandoned: p.abandoned === true ? true : String(p.abandoned) } : null });
    }
  }
  const runtimes = [];
  const php = obj.platform?.php;
  if (php && lowVersion(php)) runtimes.push({ product: 'php', version: lowVersion(php), from: 'platform.php in composer.lock' });
  return { packages: withGraph(nodes, null), runtimes };   // composer.json holds the direct list; here: required by nothing else
}
function goMod(text) {
  const packages = [];
  const runtimes = [];
  let block = false;
  for (const raw of String(text).split(/\r?\n/)) {
    const l = raw.replace(/\/\/.*$/, '').trim();
    const gv = /^go\s+(\d+\.\d+(\.\d+)?)$/.exec(l);
    if (gv) runtimes.push({ product: 'go', version: gv[1], from: 'go directive in go.mod' });
    if (/^require\s*\($/.test(l)) { block = true; continue; }
    if (block && l === ')') { block = false; continue; }
    const m = (block ? /^(\S+)\s+v(\S+)/ : /^require\s+(\S+)\s+v(\S+)/).exec(l);
    if (m) packages.push({ eco: 'go', name: m[1], version: m[2].replace(/\+incompatible$/, ''), exact: true });
  }
  return { packages, runtimes };
}
function cargoToml(text) {
  const s = tomlSections(text);
  const packages = [];
  for (const sec of ['dependencies', 'dev-dependencies', 'build-dependencies']) {
    for (const [name, range] of Object.entries(s[sec] || {})) if (lowVersion(range)) packages.push({ eco: 'cargo', name: lower(name), version: lowVersion(range), exact: /^=/.test(String(range)) });
  }
  const runtimes = [];
  const rv = s.package?.['rust-version'];
  if (rv) runtimes.push({ product: 'rust', version: rv, from: 'rust-version in Cargo.toml' });
  return { packages, runtimes };
}
function pomXml(text) {
  const t = String(text);
  const props = {};
  const pm = /<properties>([\s\S]*?)<\/properties>/.exec(t);
  if (pm) for (const m of pm[1].matchAll(/<([A-Za-z0-9_.-]+)>\s*([^<\s]+)\s*<\/\1>/g)) props[m[1]] = m[2];
  const val = (v) => String(v || '').replace(/\$\{([^}]+)\}/g, (_, k) => props[k] || '');
  const packages = [];
  const parent = /<parent>([\s\S]*?)<\/parent>/.exec(t);
  const blocks = [...t.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)].map((m) => m[1]);
  if (parent) blocks.unshift(parent[1]);
  for (const b of blocks) {
    const g = /<groupId>([^<]+)<\/groupId>/.exec(b)?.[1];
    const a = /<artifactId>([^<]+)<\/artifactId>/.exec(b)?.[1];
    const v = val(/<version>([^<]+)<\/version>/.exec(b)?.[1]);
    if (g && a && v) packages.push({ eco: 'maven', name: `${g.trim()}:${a.trim()}`, version: lowVersion(v), exact: true });
  }
  const runtimes = [];
  const jv = props['java.version'] || props['maven.compiler.release'] || props['maven.compiler.source'];
  if (jv) runtimes.push({ product: 'eclipse-temurin', version: jv.replace(/^1\./, ''), from: 'Java version in pom.xml' });
  return { packages, runtimes };
}
function buildGradle(text) {
  const t = String(text);
  const packages = [];
  for (const m of t.matchAll(/\b(?:implementation|api|compile|runtimeOnly|compileOnly|testImplementation|classpath)\s*\(?\s*['"]([^:'"\s]+):([^:'"\s]+):([^'"\s@]+)['"]/g)) {
    packages.push({ eco: 'maven', name: `${m[1]}:${m[2]}`, version: lowVersion(m[3]), exact: true });
  }
  const runtimes = [];
  const boot = /id\s*\(?\s*['"]org\.springframework\.boot['"]\s*\)?\s*version\s*['"]([^'"]+)['"]/.exec(t);
  if (boot) runtimes.push({ product: 'spring-boot', version: lowVersion(boot[1]), from: 'Spring Boot plugin in build.gradle' });
  const jv = /(?:sourceCompatibility|targetCompatibility)\s*=\s*(?:JavaVersion\.VERSION_)?['"]?(1[._])?(\d+)/.exec(t) || /languageVersion\.set\(\s*JavaLanguageVersion\.of\((\d+)\)/.exec(t);
  if (jv) runtimes.push({ product: 'eclipse-temurin', version: jv[2] || jv[1], from: 'Java version in build.gradle' });
  return { packages, runtimes };
}
function dockerfile(text) {
  const runtimes = [];
  const args = {};
  for (const raw of String(text).split(/\r?\n/)) {
    const l = raw.trim();
    const arg = /^ARG\s+([A-Za-z_][A-Za-z0-9_]*)=(\S+)/i.exec(l);
    if (arg) args[arg[1]] = arg[2];
    const from = /^FROM\s+(?:--platform=\S+\s+)?(\S+)/i.exec(l);
    if (from) {
      const ref = from[1].replace(/\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/g, (_, k) => args[k] || '');
      const [img, tag = 'latest'] = ref.split('@')[0].split(':');
      const base = img.split('/').pop();
      const product = IMAGES[base];
      if (!product || /^(latest|lts|current|stable|mainline)/.test(tag)) continue;
      const v = /^v?(\d+(\.\d+)*)/.exec(tag)?.[1] || tag.split('-')[0];
      runtimes.push({ product, version: v, from: `FROM ${img}:${tag} in Dockerfile` });
    }
    const env = /^ENV\s+(NODE_VERSION|PYTHON_VERSION|RUBY_VERSION|PHP_VERSION|GOLANG_VERSION)[= ](\S+)/i.exec(l);
    if (env) runtimes.push({ product: { NODE_VERSION: 'nodejs', PYTHON_VERSION: 'python', RUBY_VERSION: 'ruby', PHP_VERSION: 'php', GOLANG_VERSION: 'go' }[env[1].toUpperCase()], version: lowVersion(env[2]), from: `ENV ${env[1]} in Dockerfile` });
  }
  return { packages: [], runtimes };
}
function versionFile(text, product, name) {
  const v = String(text).trim().split(/\s+/)[0] || '';
  const m = /^v?(\d+(\.\d+)*)/.exec(v);
  return { packages: [], runtimes: m ? [{ product, version: m[1], from: name }] : [] };
}
// purl: pkg:npm/%40scope/name@1.2.3 -> { eco, name, version }
const PURL_ECO = { npm: 'npm', pypi: 'pypi', gem: 'gem', composer: 'composer', cargo: 'cargo', maven: 'maven', golang: 'go' };
export function fromPurl(purl) {
  const m = /^pkg:([a-z]+)\/([^@?#]+)@([^?#]+)/.exec(String(purl || ''));
  if (!m || !PURL_ECO[m[1]]) return null;
  const eco = PURL_ECO[m[1]];
  const parts = decodeURIComponent(m[2]).split('/');
  let name = parts.join('/');
  if (eco === 'maven') name = parts.join(':');
  if (eco === 'pypi') name = pypiName(name);
  else if (eco !== 'go') name = lower(name);
  return { eco, name, version: decodeURIComponent(m[3]), exact: true };
}
// pkg:generic/<runtime>@<version> (and CycloneDX components of type platform or framework with a runtime name) are runtimes.
const GENERIC_RUNTIMES = { node: 'nodejs', nodejs: 'nodejs', python: 'python', cpython: 'python', ruby: 'ruby', php: 'php', go: 'go', golang: 'go', dotnet: 'dotnet', 'dotnet-runtime': 'dotnet', java: 'eclipse-temurin', openjdk: 'eclipse-temurin', rust: 'rust', perl: 'perl' };
function sbom(obj) {
  const purls = [];
  const runtimes = [];
  const runtimeOf = (purl, from) => {
    const m = /^pkg:generic\/([^@?#/]+)@([^?#]+)/.exec(String(purl || ''));
    const product = m && GENERIC_RUNTIMES[lower(decodeURIComponent(m[1]))];
    if (product && lowVersion(m[2])) { runtimes.push({ product, version: lowVersion(decodeURIComponent(m[2])), from }); return true; }
    return false;
  };
  for (const c of obj.components || []) {
    if (c.purl && runtimeOf(c.purl, `${c.purl} in the SBOM`)) continue;
    if (!c.purl && ['platform', 'framework'].includes(c.type) && GENERIC_RUNTIMES[lower(c.name)] && lowVersion(c.version)) { runtimes.push({ product: GENERIC_RUNTIMES[lower(c.name)], version: lowVersion(c.version), from: `${c.name} ${c.version} in the SBOM` }); continue; }
    if (c.purl) purls.push(c.purl);
  }
  for (const p of obj.packages || []) for (const r of p.externalRefs || []) if (r.referenceType === 'purl' && !runtimeOf(r.referenceLocator, `${r.referenceLocator} in the SBOM`)) purls.push(r.referenceLocator);
  return { packages: purls.map(fromPurl).filter(Boolean), runtimes };
}

// Which kind a file is: by its name first, then by its content.
export const SBOM_NAME = /^(s?bom|.+\.(cdx|spdx|s?bom))\.json$/;
export function kindOf(fileName, text) {
  const n = lower(String(fileName || '').split(/[\\/]/).pop());
  if (n === 'package.json') return 'package.json';
  if (n === 'package-lock.json' || n === 'npm-shrinkwrap.json') return 'package-lock.json';
  if (/^requirements.*\.txt$/.test(n)) return 'requirements.txt';
  if (n === 'pyproject.toml') return 'pyproject.toml';
  if (n === 'pipfile.lock') return 'Pipfile.lock';
  if (n === 'gemfile.lock') return 'Gemfile.lock';
  if (n === 'poetry.lock') return 'poetry.lock';
  if (n === 'cargo.lock') return 'Cargo.lock';
  if (n === 'composer.json') return 'composer.json';
  if (n === 'composer.lock') return 'composer.lock';
  if (n === 'go.mod') return 'go.mod';
  if (n === 'cargo.toml') return 'Cargo.toml';
  if (n === 'pom.xml') return 'pom.xml';
  if (n === 'build.gradle' || n === 'build.gradle.kts') return 'build.gradle';
  if (n === 'dockerfile' || n.endsWith('.dockerfile') || n.startsWith('dockerfile.')) return 'Dockerfile';
  if (n === '.nvmrc' || n === '.node-version') return '.nvmrc';
  if (n === '.python-version') return '.python-version';
  const t = String(text || '');
  // Row 6042: an SBOM file by its usual names (bom.json, sbom.json, *.cdx.json, *.spdx.json, *.bom.json). With its text,
  // the content decides: a file so named that is not CycloneDX or SPDX JSON is not read as one.
  if (SBOM_NAME.test(n)) { if (!t) return 'sbom'; const o = /^\s*\{/.test(t) ? jsonOf(t) : null; return o && (o.bomFormat === 'CycloneDX' || o.spdxVersion) ? 'sbom' : null; }
  const obj = /^\s*\{/.test(t) ? jsonOf(t) : null;
  if (obj) {
    if (obj.bomFormat === 'CycloneDX' || obj.spdxVersion) return 'sbom';
    if (obj.lockfileVersion && (obj.packages || obj.dependencies)) return 'package-lock.json';
    if (obj._meta && (obj.default || obj.develop)) return 'Pipfile.lock';
    if (obj['content-hash'] && obj.packages) return 'composer.lock';
    if ((obj.require || obj['require-dev']) && !obj.dependencies) return 'composer.json';
    if (obj.dependencies || obj.devDependencies || obj.engines) return 'package.json';
    return null;
  }
  if (/^\s*<project[\s>]/m.test(t) && /<dependenc/.test(t)) return 'pom.xml';
  if (/^module\s+\S+\s*$/m.test(t) && /^go\s+\d/m.test(t)) return 'go.mod';
  if (/^GEM\s*$/m.test(t) && /^\s{2}specs:/m.test(t)) return 'Gemfile.lock';
  if (/^\[\[package\]\]/m.test(t) && /^checksum\s*=/m.test(t)) return 'Cargo.lock';
  if (/^\[\[package\]\]/m.test(t) && /^\[metadata\]/m.test(t)) return 'poetry.lock';
  if (/^\[(project|tool\.poetry)/m.test(t)) return 'pyproject.toml';
  if (/^\[package\]/m.test(t) && /^\[dependencies\]/m.test(t)) return 'Cargo.toml';
  if (/^FROM\s+\S+/im.test(t) && /^(RUN|CMD|COPY|WORKDIR|ENTRYPOINT)\s/im.test(t)) return 'Dockerfile';
  if (/\b(implementation|testImplementation)\s*\(?\s*['"][^'"]+:[^'"]+:/.test(t) && /\b(plugins|dependencies)\s*\{/.test(t)) return 'build.gradle';
  const lines = t.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (lines.length && lines.every((l) => /^[A-Za-z0-9][A-Za-z0-9._-]*(\[[^\]]*\])?\s*((===|==|>=|<=|~=|!=|<|>)\s*[A-Za-z0-9.*+!_-]+\s*,?\s*)*(;.*)?$/.test(l) || /^-r\s/.test(l))) return 'requirements.txt';
  return null;
}

// The order lookups are spent in (row 6002): direct dependencies first, then transitive ones the lockfile itself marks
// deprecated, then the other transitive ones. Stable within each group.
export function lookupOrder(packages) {
  const rank = (p) => (p.direct === false ? (p.lockDeprecated ? 1 : 2) : 0);
  return packages.map((p, i) => [p, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([p]) => p);
}
// One sentence for a transitive package: which direct dependency brings it in, and through which package.
export function transitiveNote(p) {
  if (!p || p.direct !== false) return '';
  if (!p.via) return 'Transitive: no direct dependency in this file requires it.';
  return p.parent && p.parent !== p.via ? `Transitive: pulled in by ${p.via} (through ${p.parent}).` : `Transitive: pulled in by ${p.via}.`;
}
// Counts for "how many were checked": by direct / transitive.
export function lookupCounts(packages, checked) {
  const c = (list, d) => list.filter((p) => (d ? p.direct !== false : p.direct === false)).length;
  return { direct: c(packages, true), transitive: c(packages, false), checked_direct: c(checked, true), checked_transitive: c(checked, false) };
}

export function parseManifest(fileName, text) {
  const kind = kindOf(fileName, text);
  if (!kind) return null;
  const obj = jsonOf(text);
  const parsers = {
    'package.json': () => packageJson(obj || {}),
    'package-lock.json': () => packageLock(obj || {}),
    'requirements.txt': () => requirementsTxt(text),
    'pyproject.toml': () => pyprojectToml(text),
    'Pipfile.lock': () => pipfileLock(obj || {}),
    'Gemfile.lock': () => gemfileLock(text),
    'poetry.lock': () => poetryLock(text),
    'Cargo.lock': () => cargoLock(text),
    'composer.json': () => composerJson(obj || {}),
    'composer.lock': () => composerLock(obj || {}),
    'go.mod': () => goMod(text),
    'Cargo.toml': () => cargoToml(text),
    'pom.xml': () => pomXml(text),
    'build.gradle': () => buildGradle(text),
    Dockerfile: () => dockerfile(text),
    '.nvmrc': () => versionFile(text, 'nodejs', '.nvmrc'),
    '.python-version': () => versionFile(text, 'python', '.python-version'),
    sbom: () => sbom(obj || {}),
  };
  const r = parsers[kind]();
  const seen = new Set();
  const all = lookupOrder(r.packages.filter((p) => { const k = `${p.eco}:${p.name}@${p.version}`; if (!p.name || seen.has(k)) return false; seen.add(k); return true; }));
  const packages = all.slice(0, MAX_PACKAGES);
  const runtimes = [...r.runtimes, ...frameworkRuntimes(packages.filter((p) => p.direct !== false), kind)].filter((x) => x.product && x.version);
  return { kind, packages, runtimes, packagesInFile: all.length };
}
