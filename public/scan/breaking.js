// Row 6041 (served at /scan/breaking.js): breaking changes of runtime release lines, from each runtime's own release notes.
// Two kinds of data, both written by hand from the official notes, nothing guessed:
//   notesUrl(product, cycle): the release-notes page of one release line, built from a fixed address pattern (only the
//     runtimes whose pattern is fixed are listed; for the rest the estimate says the notes are not on record);
//   BREAKING[product]: removals that make old code stop working, each with the release line it happened in, its source,
//     and either a deterministic rewrite (codemod) or a TODO the upgrade pull request writes above the line.
// Used by the upgrade estimate (estimate.js), the Fix-it upgrade pull requests (src/lib/fixit-upgrade.js) and the CLI.

const num = (c) => String(c ?? '').split('.').map((x) => Number(x));
/** a < b for release lines like 3.9 and 3.12, or 18 and 20 */
export function cycleLess(a, b) {
  const x = num(a);
  const y = num(b);
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d < 0;
  }
  return false;
}

const NOTES = {
  nodejs: (c) => `https://nodejs.org/en/blog/release/v${num(c)[0]}.0.0`,
  python: (c) => `https://docs.python.org/3/whatsnew/${num(c)[0]}.${num(c)[1]}.html`,
  go: (c) => `https://go.dev/doc/go${num(c)[0]}.${num(c)[1]}`,
  php: (c) => `https://www.php.net/manual/en/migration${num(c)[0]}${num(c)[1]}.php`,
  django: (c) => `https://docs.djangoproject.com/en/${num(c)[0]}.${num(c)[1]}/releases/${num(c)[0]}.${num(c)[1]}/`,
};
export const notesUrl = (product, cycle) => (NOTES[product] && cycle && /^\d/.test(String(cycle)) ? NOTES[product](cycle) : null);

// Each: in = the release line that removed it; what = plain words; find = where it shows in code (a RegExp, one line);
// fix = a deterministic rewrite of that line (only where the new form does exactly the same), else todo = the TODO text.
export const BREAKING = {
  python: [
    { in: '3.9', what: 'base64.encodestring and base64.decodestring were removed (use encodebytes and decodebytes)', find: /\bbase64\.(en|de)codestring\(/, fix: (l) => l.replace(/\bbase64\.encodestring\(/g, 'base64.encodebytes(').replace(/\bbase64\.decodestring\(/g, 'base64.decodebytes('), lang: 'python' },
    { in: '3.10', what: 'the abstract base classes are no longer importable from collections (they live in collections.abc)', find: /\bfrom collections import\b.*\b(Mapping|MutableMapping|Sequence|MutableSequence|Set|MutableSet|Iterable|Iterator|Callable|Hashable|Sized|Container|Generator|Awaitable|Coroutine|AsyncIterable|AsyncIterator)\b|\bcollections\.(Mapping|MutableMapping|Sequence|MutableSequence|MutableSet|Iterable|Iterator|Callable|Hashable|Sized|Container)\b/, fix: (l) => {
      if (/^\s*from collections import\b/.test(l)) {
        const names = l.replace(/^\s*from collections import\s*/, '').replace(/#.*$/, '').split(',').map((x) => x.trim()).filter(Boolean);
        const ABC = new Set(['Mapping', 'MutableMapping', 'Sequence', 'MutableSequence', 'Set', 'MutableSet', 'Iterable', 'Iterator', 'Callable', 'Hashable', 'Sized', 'Container', 'Generator', 'Awaitable', 'Coroutine', 'AsyncIterable', 'AsyncIterator']);
        if (names.some((n) => /\s|\(/.test(n))) return null;   // "as" names or a wrapped list: left for a person
        const abc = names.filter((n) => ABC.has(n));
        const rest = names.filter((n) => !ABC.has(n));
        const ind = /^\s*/.exec(l)[0];
        return [rest.length ? `${ind}from collections import ${rest.join(', ')}` : null, `${ind}from collections.abc import ${abc.join(', ')}`].filter(Boolean).join('\n');
      }
      return l.replace(/\bcollections\.(Mapping|MutableMapping|Sequence|MutableSequence|MutableSet|Iterable|Iterator|Callable|Hashable|Sized|Container)\b/g, 'collections.abc.$1');
    },
    // After the lines are rewritten: "import collections" alone does not load collections.abc, so it is imported too.
    post: (t) => (/\bcollections\.abc\.\w/.test(t) && !/^\s*(import collections\.abc\b|from collections import (\(|.*\babc\b))/m.test(t) ? t.replace(/^([ \t]*)import collections[ \t]*$/m, '$1import collections\n$1import collections.abc') : t),
    lang: 'python' },
    { in: '3.11', what: 'the asyncio.coroutine decorator was removed (write async def)', find: /@asyncio\.coroutine\b/, todo: 'asyncio.coroutine was removed in Python 3.11: rewrite this function as "async def" with "await" in place of "yield from".', lang: 'python' },
    { in: '3.12', what: 'the distutils package was removed (PEP 632)', find: /^\s*(from distutils\b|import distutils\b)/, todo: 'distutils was removed in Python 3.12 (PEP 632): use setuptools, or shutil/sysconfig/packaging for the helper used here.', lang: 'python' },
    { in: '3.12', what: 'the imp module was removed (use importlib)', find: /^\s*(import imp\b|from imp import\b)/, todo: 'the imp module was removed in Python 3.12: use importlib.', lang: 'python' },
    { in: '3.12', what: 'the asynchat, asyncore and smtpd modules were removed', find: /^\s*(import (asynchat|asyncore|smtpd)\b|from (asynchat|asyncore|smtpd) import\b)/, todo: 'asynchat, asyncore and smtpd were removed in Python 3.12: use asyncio (and aiosmtpd for an SMTP server).', lang: 'python' },
    { in: '3.13', what: '19 old standard-library modules were removed (PEP 594: cgi, cgitb, imghdr, telnetlib, pipes, crypt, uu and more)', find: /^\s*(import|from) (aifc|audioop|cgi|cgitb|chunk|crypt|imghdr|mailcap|msilib|nis|nntplib|ossaudiodev|pipes|sndhdr|spwd|sunau|telnetlib|uu|xdrlib)\b/, todo: 'this module was removed in Python 3.13 (PEP 594): see the release notes for the replacement.', lang: 'python' },
  ],
  nodejs: [
    { in: '17', what: 'OpenSSL 3 is built in: old hash algorithms such as md4 fail with ERR_OSSL_EVP_UNSUPPORTED (old webpack 4 builds hit this)', find: /createHash\(\s*['"]md4['"]/, todo: 'md4 is not available with OpenSSL 3 (Node.js 17 and later): use a supported hash such as sha256.', lang: 'js' },
    { in: '18', what: 'the prebuilt Linux binaries need glibc 2.28 or newer (old base images such as CentOS 7 cannot run them)', find: null, lang: 'js' },
  ],
};

/** The breaking changes crossed going from one release line to another (from < x.in <= to). */
export function breakingBetween(product, from, to) {
  return (BREAKING[product] || []).filter((b) => cycleLess(from, b.in) && !cycleLess(to, b.in));
}

/** The release-notes links of every release line crossed, at most 6 (the last ones nearest the target). */
export function notesBetween(product, from, to, cycles = []) {
  const known = cycles.filter((c) => cycleLess(from, c) && !cycleLess(to, c));
  const list = (known.length ? known : [to]).map((c) => ({ cycle: c, url: notesUrl(product, c) })).filter((x) => x.url);
  return list.slice(-6);
}
