// Scriptsold Scan v0.2.0 (row 5885): reads dependency files in the page. Pure functions: no page, no network.
// parseManifest(fileName, text) -> null (not a dependency file) or
//   { kind, packages: [{ eco, name, version, exact }], runtimes: [{ product, version, from }] }
// eco: npm | pypi | gem | composer | cargo | maven | go. version: the exact or lowest version named ('' if none).
// runtimes: endoflife.date product slugs (nodejs, python, ...) with the version the file pins.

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
function packageLock(obj) {
  const packages = [];
  const root = obj.packages?.[''];
  if (root) {
    const direct = { ...root.dependencies, ...root.devDependencies, ...root.optionalDependencies };
    for (const name of Object.keys(direct)) {
      const v = obj.packages[`node_modules/${name}`]?.version;
      if (v) packages.push({ eco: 'npm', name: lower(name), version: v, exact: true });
    }
  } else if (obj.dependencies) {
    for (const [name, d] of Object.entries(obj.dependencies)) if (d && d.version && !d.dev) packages.push({ eco: 'npm', name: lower(name), version: d.version, exact: true });
  }
  return { packages, runtimes: [] };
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
    for (const [name, d] of Object.entries(obj[sec] || {})) if (d && typeof d.version === 'string') packages.push({ eco: 'pypi', name: pypiName(name), version: lowVersion(d.version), exact: true });
  }
  const runtimes = [];
  const pv = obj._meta?.requires?.python_full_version || obj._meta?.requires?.python_version;
  if (pv) runtimes.push({ product: 'python', version: pv, from: '_meta.requires in Pipfile.lock' });
  return { packages, runtimes };
}
function gemfileLock(text) {
  const packages = [];
  const runtimes = [];
  const lines = String(text).split(/\r?\n/);
  let inSpecs = false;
  for (let i = 0; i < lines.length; i += 1) {
    const l = lines[i];
    if (/^\s{2}specs:\s*$/.test(l)) { inSpecs = true; continue; }
    if (/^\S/.test(l)) inSpecs = false;
    if (inSpecs) {
      const m = /^ {4}([A-Za-z0-9._-]+) \(([^)]+)\)\s*$/.exec(l);
      if (m) packages.push({ eco: 'gem', name: lower(m[1]), version: m[2].split('-')[0], exact: true });
    }
    if (/^RUBY VERSION/.test(l)) {
      const rv = /ruby\s+(\d+(\.\d+)+)/.exec(lines[i + 1] || '');
      if (rv) runtimes.push({ product: 'ruby', version: rv[1], from: 'RUBY VERSION in Gemfile.lock' });
    }
  }
  return { packages, runtimes };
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
  const packages = [];
  for (const sec of ['packages', 'packages-dev']) {
    for (const p of obj[sec] || []) {
      if (!p || !p.name) continue;
      const entry = { eco: 'composer', name: lower(p.name), version: lowVersion(p.version), exact: true };
      if (p.abandoned) entry.abandoned = p.abandoned === true ? true : String(p.abandoned);
      packages.push(entry);
    }
  }
  const runtimes = [];
  const php = obj.platform?.php;
  if (php && lowVersion(php)) runtimes.push({ product: 'php', version: lowVersion(php), from: 'platform.php in composer.lock' });
  return { packages, runtimes };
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
function sbom(obj) {
  const purls = [];
  for (const c of obj.components || []) if (c.purl) purls.push(c.purl);
  for (const p of obj.packages || []) for (const r of p.externalRefs || []) if (r.referenceType === 'purl') purls.push(r.referenceLocator);
  return { packages: purls.map(fromPurl).filter(Boolean), runtimes: [] };
}

// Which kind a file is: by its name first, then by its content.
export function kindOf(fileName, text) {
  const n = lower(String(fileName || '').split(/[\\/]/).pop());
  if (n === 'package.json') return 'package.json';
  if (n === 'package-lock.json' || n === 'npm-shrinkwrap.json') return 'package-lock.json';
  if (/^requirements.*\.txt$/.test(n)) return 'requirements.txt';
  if (n === 'pyproject.toml') return 'pyproject.toml';
  if (n === 'pipfile.lock') return 'Pipfile.lock';
  if (n === 'gemfile.lock') return 'Gemfile.lock';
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
  if (/^\[(project|tool\.poetry)/m.test(t)) return 'pyproject.toml';
  if (/^\[package\]/m.test(t) && /^\[dependencies\]/m.test(t)) return 'Cargo.toml';
  if (/^FROM\s+\S+/im.test(t) && /^(RUN|CMD|COPY|WORKDIR|ENTRYPOINT)\s/im.test(t)) return 'Dockerfile';
  if (/\b(implementation|testImplementation)\s*\(?\s*['"][^'"]+:[^'"]+:/.test(t) && /\b(plugins|dependencies)\s*\{/.test(t)) return 'build.gradle';
  const lines = t.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (lines.length && lines.every((l) => /^[A-Za-z0-9][A-Za-z0-9._-]*(\[[^\]]*\])?\s*((===|==|>=|<=|~=|!=|<|>)\s*[A-Za-z0-9.*+!_-]+\s*,?\s*)*(;.*)?$/.test(l) || /^-r\s/.test(l))) return 'requirements.txt';
  return null;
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
  const packages = r.packages.filter((p) => { const k = `${p.eco}:${p.name}`; if (!p.name || seen.has(k)) return false; seen.add(k); return true; }).slice(0, MAX_PACKAGES);
  const runtimes = [...r.runtimes, ...frameworkRuntimes(packages, kind)].filter((x) => x.product && x.version);
  return { kind, packages, runtimes };
}
