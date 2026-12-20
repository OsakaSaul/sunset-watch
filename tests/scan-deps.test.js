// Row 5885: Scriptsold Scan dependency files. Parsers (public/scan/manifests.js) and the check handler
// (src/api/scan-check.js) with a fake fetch: no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseManifest, kindOf, fromPurl, lowVersion } from '../public/scan/manifests.js';
import { scanCheck, behindMajor, cycleFor, runtimeStatus } from '../src/api/scan-check.js';
import { createLimiter } from '../src/lib/limits.js';

const names = (m) => m.packages.map((p) => `${p.eco}:${p.name}@${p.version}${p.exact ? '' : '~'}`);
const rts = (m) => m.runtimes.map((r) => `${r.product}@${r.version}`);

test('package.json: ranges keep their lowest version, engines.node and react become runtimes', () => {
  const m = parseManifest('package.json', JSON.stringify({ engines: { node: '>=16' }, dependencies: { request: '^2.88.0', react: '17.0.2', local: 'file:../x' }, devDependencies: { '@Types/Node': '~18.0.0' } }));
  assert.equal(m.kind, 'package.json');
  assert.deepEqual(names(m), ['npm:request@2.88.0~', 'npm:react@17.0.2', 'npm:@types/node@18.0.0~']);
  assert.deepEqual(rts(m), ['nodejs@16', 'react@17.0.2']);
});
test('package-lock v3: every resolved package, exact versions, direct ones first (row 6002)', () => {
  const m = parseManifest('', JSON.stringify({ lockfileVersion: 3, packages: { '': { dependencies: { a: '^1' } }, 'node_modules/a': { version: '1.2.3' }, 'node_modules/b': { version: '9.9.9' } } }));
  assert.equal(m.kind, 'package-lock.json');
  assert.deepEqual(names(m), ['npm:a@1.2.3', 'npm:b@9.9.9']);
  assert.deepEqual(m.packages.map((p) => p.direct), [true, false]);
  assert.equal(m.packages[1].via, null, 'b is required by nothing: transitive with no direct dependency behind it');
});
test('requirements.txt, pyproject.toml, Pipfile.lock', () => {
  assert.deepEqual(names(parseManifest('requirements.txt', 'Django==2.2.28\nnose>=1.3 ; python_version<"3"\n-r other.txt\n# c\nrequests[socks]~=2.0')), ['pypi:django@2.2.28', 'pypi:nose@1.3~', 'pypi:requests@2.0~']);
  const py = parseManifest('pyproject.toml', '[project]\nname = "x"\nrequires-python = ">=3.7"\ndependencies = [\n  "flask>=1.0",\n  "Django==3.2",\n]\n');
  assert.deepEqual(names(py), ['pypi:flask@1.0~', 'pypi:django@3.2']);
  assert.deepEqual(rts(py), ['python@3.7', 'django@3.2']);
  const poetry = parseManifest('pyproject.toml', '[tool.poetry.dependencies]\npython = "^3.8"\nrequests = { version = "^2.25" }\n');
  assert.deepEqual(names(poetry), ['pypi:requests@2.25~']);
  assert.deepEqual(rts(poetry), ['python@3.8']);
  const pl = parseManifest('Pipfile.lock', JSON.stringify({ _meta: { requires: { python_version: '3.6' } }, default: { six: { version: '==1.15.0' } }, develop: {} }));
  assert.deepEqual(names(pl), ['pypi:six@1.15.0']);
  assert.deepEqual(rts(pl), ['python@3.6']);
});
test('Gemfile.lock, composer.json and .lock, go.mod, Cargo.toml', () => {
  const g = parseManifest('Gemfile.lock', 'GEM\n  remote: https://rubygems.org/\n  specs:\n    rails (5.2.8)\n      actionpack (= 5.2.8)\n    nokogiri (1.13.0-x86_64-linux)\n\nRUBY VERSION\n   ruby 2.7.6p219\n');
  assert.deepEqual(names(g), ['gem:rails@5.2.8', 'gem:nokogiri@1.13.0']);
  assert.deepEqual(rts(g), ['ruby@2.7.6', 'rails@5.2.8']);
  const cj = parseManifest('composer.json', JSON.stringify({ require: { php: '^7.4', 'laravel/framework': '^8.0', 'ext-json': '*' } }));
  assert.deepEqual(names(cj), ['composer:laravel/framework@8.0~']);
  assert.deepEqual(rts(cj), ['php@7.4', 'laravel@8.0']);
  const cl = parseManifest('composer.lock', JSON.stringify({ 'content-hash': 'x', packages: [{ name: 'swiftmailer/swiftmailer', version: 'v6.3.0', abandoned: 'symfony/mailer' }] }));
  assert.equal(cl.packages[0].abandoned, 'symfony/mailer');
  const gm = parseManifest('go.mod', 'module x\n\ngo 1.19\n\nrequire (\n\tgithub.com/golang/protobuf v1.5.2 // indirect\n\tgithub.com/BurntSushi/toml v0.3.1\n)\nrequire golang.org/x/net v0.1.0\n');
  assert.deepEqual(names(gm), ['go:github.com/golang/protobuf@1.5.2', 'go:github.com/BurntSushi/toml@0.3.1', 'go:golang.org/x/net@0.1.0']);
  assert.deepEqual(rts(gm), ['go@1.19']);
  const c = parseManifest('Cargo.toml', '[package]\nname = "x"\nrust-version = "1.60"\n\n[dependencies]\nserde = "1.0"\ntokio = { version = "0.2", features = ["full"] }\n');
  assert.deepEqual(names(c), ['cargo:serde@1.0~', 'cargo:tokio@0.2~']);
  assert.deepEqual(rts(c), ['rust@1.60']);
});
test('pom.xml, build.gradle, Dockerfile, version files, SBOM', () => {
  const pom = parseManifest('pom.xml', '<project><parent><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-parent</artifactId><version>2.5.0</version></parent><properties><java.version>1.8</java.version><lib.v>3.1</lib.v></properties><dependencies><dependency><groupId>g</groupId><artifactId>a</artifactId><version>${lib.v}</version></dependency></dependencies></project>');
  assert.deepEqual(names(pom), ['maven:org.springframework.boot:spring-boot-starter-parent@2.5.0', 'maven:g:a@3.1']);
  assert.deepEqual(rts(pom), ['eclipse-temurin@8', 'spring-boot@2.5.0']);
  const gr = parseManifest('build.gradle', "plugins {\n id 'org.springframework.boot' version '2.6.3'\n}\nsourceCompatibility = '11'\ndependencies {\n implementation 'com.google.guava:guava:30.1-jre'\n}\n");
  assert.deepEqual(names(gr), ['maven:com.google.guava:guava@30.1']);
  assert.deepEqual(rts(gr), ['spring-boot@2.6.3', 'eclipse-temurin@11']);
  const d = parseManifest('Dockerfile', 'ARG V=3.8\nFROM python:${V}-slim-buster AS build\nFROM node:lts\nFROM postgres:11.2\nFROM debian:buster\nENV NODE_VERSION 14.21.3\nRUN true\n');
  assert.deepEqual(rts(d), ['python@3.8', 'postgresql@11.2', 'debian@buster', 'nodejs@14.21.3']);
  assert.deepEqual(rts(parseManifest('.nvmrc', 'v16.20.0\n')), ['nodejs@16.20.0']);
  assert.deepEqual(rts(parseManifest('.python-version', '3.9.1')), ['python@3.9.1']);
  const sb = parseManifest('bom.json', JSON.stringify({ bomFormat: 'CycloneDX', components: [{ purl: 'pkg:npm/%40babel/core@7.0.0' }, { purl: 'pkg:pypi/Django@2.2' }, { purl: 'pkg:deb/debian/x@1' }] }));
  assert.equal(sb.kind, 'sbom');
  assert.deepEqual(names(sb), ['npm:@babel/core@7.0.0', 'pypi:django@2.2']);
  assert.deepEqual(fromPurl('pkg:maven/org.x/y@1.0'), { eco: 'maven', name: 'org.x:y', version: '1.0', exact: true });
});
test('pasted code is not a dependency file; lowVersion', () => {
  assert.equal(kindOf('', 'import requests\nrequests.get("https://x")'), null);
  assert.equal(parseManifest('app.js', 'fetch("/x")'), null);
  assert.equal(lowVersion('>=3.8,<4'), '3.8');
  assert.equal(lowVersion('~> 2.0'), '2.0');
});

test('behindMajor, cycleFor, runtimeStatus', () => {
  assert.equal(behindMajor('2.88.0', '3.0.0'), true);
  assert.equal(behindMajor('3.1.0', '3.9.0'), false);
  assert.equal(behindMajor('0.2.0', '0.3.1'), true);
  assert.equal(behindMajor('1.0.0', '2.0.0-beta.1'), false);
  assert.equal(behindMajor('30.1', '33.4.8-jre'), true);
  const cycles = [{ cycle: '3.12', eol: '2028-10-31' }, { cycle: '3.8', eol: '2024-10-07' }, { cycle: '3.9', eol: '2025-10-31' }, { cycle: '3.10', eol: '2026-10-31' }, { cycle: '3.11', eol: '2027-10-31' }];
  assert.equal(cycleFor(cycles, '3.10.4').cycle, '3.10');
  assert.equal(cycleFor(cycles, '3.1'), null);
  assert.equal(runtimeStatus(cycles, '3.8.10', '2026-12-19', 'python').status, 'ended');
  assert.equal(runtimeStatus(cycles, '3.11', '2026-12-19', 'python').status, 'scheduled');
  assert.equal(runtimeStatus(cycles, '3.12', '2026-12-19', 'python').status, 'supported');
  assert.equal(runtimeStatus([{ cycle: '10', codename: 'Buster', eol: '2024-06-30' }], 'buster', '2026-12-19', 'debian').status, 'ended');
  assert.equal(runtimeStatus([{ cycle: '6', eol: true }], '6.2', '2026-12-19', 'x').status, 'ended');
});

const ORIGIN = 'https://scriptsold.com';
function ctxWith(routes) {
  const calls = [];
  return {
    calls,
    now: () => Date.parse('2026-12-19T00:00:00Z'),
    scanLimiter: createLimiter({ max: 100, windowMs: 1000 }),
    fetch: async (url) => {
      calls.push(url);
      const hit = Object.entries(routes).find(([k]) => url === k);
      if (!hit) return new Response('nope', { status: 404 });
      const [, v] = hit;
      return new Response(typeof v === 'string' ? v : JSON.stringify(v), { status: 200 });
    },
  };
}
const post = (body, origin = ORIGIN) => new Request(`${ORIGIN}/scan/api/check`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('scan check: npm deprecated version, PyPI yanked, Go deprecated, behind major, endoflife ended', async () => {
  const ctx = ctxWith({
    'https://registry.npmjs.org/request/latest': { version: '2.88.2', deprecated: 'request has been deprecated' },
    'https://registry.npmjs.org/left-pad/latest': { version: '1.3.0' },
    'https://registry.npmjs.org/left-pad/1.0.0': { version: '1.0.0' },
    'https://pypi.org/pypi/django/json': { info: { version: '5.1', classifiers: [] }, releases: { '2.2.28': [{ yanked: false }] } },
    'https://pypi.org/pypi/bad/json': { info: { version: '2.0', classifiers: [] }, releases: { '1.0': [{ yanked: true, yanked_reason: 'broken' }] } },
    'https://proxy.golang.org/github.com/golang/protobuf/@latest': { Version: 'v1.5.4' },
    'https://proxy.golang.org/github.com/golang/protobuf/@v/v1.5.4.mod': '// Deprecated: Use the "google.golang.org/protobuf" module instead.\nmodule github.com/golang/protobuf\n',
    'https://endoflife.date/api/python.json': [{ cycle: '3.12', eol: '2028-10-31' }, { cycle: '3.6', eol: '2021-12-23' }],
  });
  const res = await scanCheck(ctx, post({
    packages: [
      { eco: 'npm', name: 'request', version: '2.88.0', exact: false },
      { eco: 'npm', name: 'left-pad', version: '1.0.0', exact: true },
      { eco: 'pypi', name: 'django', version: '2.2.28', exact: true },
      { eco: 'pypi', name: 'bad', version: '1.0', exact: true },
      { eco: 'go', name: 'github.com/golang/protobuf', version: '1.5.2', exact: true },
    ],
    runtimes: [{ product: 'python', version: '3.6' }],
  }));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const j = await res.json();
  const by = Object.fromEntries(j.packages.map((p) => [p.name, p]));
  assert.match(by.request.deprecated.message, /deprecated/);
  assert.equal(by['left-pad'].deprecated, null);
  assert.equal(by.django.behindMajor, true);
  assert.equal(by.django.deprecated, null);
  assert.match(by.bad.deprecated.message, /yanked by its maintainer: broken/);
  assert.match(by['github.com/golang/protobuf'].deprecated.message, /^Deprecated: Use/);
  assert.equal(j.runtimes[0].status, 'ended');
  assert.equal(j.runtimes[0].eol, '2021-12-23');
  assert.equal(j.runtimes[0].url, 'https://endoflife.date/python');
});
test('scan check: refuses other origins, more than 8 items, bad names; a registry miss is an error, never a label', async () => {
  const ctx = ctxWith({});
  assert.equal((await scanCheck(ctx, post({ packages: [] }, 'https://evil.example'))).status, 403);
  assert.equal((await scanCheck(ctx, post({ packages: Array.from({ length: 9 }, () => ({ eco: 'npm', name: 'a', version: '1' })) }))).status, 400);
  assert.equal((await scanCheck(ctx, post({ packages: [{ eco: 'npm', name: '../../x', version: '1' }] }))).status, 400);
  assert.equal((await scanCheck(ctx, post({ packages: [{ eco: 'rpm', name: 'a', version: '1' }] }))).status, 400);
  const j = await (await scanCheck(ctx, post({ packages: [{ eco: 'npm', name: 'nothere', version: '1.0.0', exact: true }], runtimes: [{ product: 'nothere', version: '1' }] }))).json();
  assert.equal(j.packages[0].error, 'not on npm');
  assert.equal(j.packages[0].deprecated, undefined);
  assert.equal(j.runtimes[0].status, 'unknown');
});
