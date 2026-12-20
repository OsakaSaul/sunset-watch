"""scriptsold-runtime 0.1.0: tell Scriptsold when an API you call answers that it is going away.

https://scriptsold.com/runtime/  MIT licence. Standard library only. Python 3.8 or later.

What it reads from each API response, and nothing else: the host, the path (ids, numbers and tokens replaced by :id,
query string dropped), the method, the status, and these response headers when present: Sunset (RFC 8594),
Deprecation (RFC 9745), Link (only to find rel="sunset" / rel="deprecation"), Warning, X-Shopify-API-Deprecated-Reason.
It reports only responses that carry one of those headers or answer 410 Gone. It never reads or sends a request or
response body, a request header, a query string, a cookie or a key. Reports go at most once a minute, and the same
host + path at most once an hour (the count in between is added up).

    import scriptsold_runtime
    scriptsold_runtime.install(key="ssrk_...")      # requests and httpx, whichever are installed
"""
import json
import os
import re
import threading
import time
import urllib.request
from datetime import datetime, timezone
from urllib.parse import unquote, urlsplit

__version__ = "0.1.0"
DEFAULT_ENDPOINT = "https://scriptsold.com/runtime/api/v1/signals"
SIGNAL_HEADERS = ("sunset", "deprecation", "link", "warning", "x-shopify-api-deprecated-reason")
LOG_PREFIX = "scriptsold-runtime "
HOUR = 3600.0

_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)
_HEX = re.compile(r"^[0-9a-f]{12,}$", re.I)
_TOKEN = re.compile(r"^[A-Za-z0-9_.~=+-]+$")
_REL = re.compile(r'rel\s*=\s*"?[^";]*\b(sunset|deprecation)\b', re.I)
_W299 = re.compile(r"(^|,)\s*299\b")


def _segment(seg):
    s = unquote(seg)
    if not s:
        return s
    if s.isdigit() or _UUID.match(s) or _HEX.match(s) or "@" in s:
        return ":id"
    if len(s) >= 16 and any(c.isdigit() for c in s) and _TOKEN.match(s):
        return ":id"
    if len(s) > 64:
        return ":id"
    return seg[:64]


def template_path(path):
    """'/v1/users/12345/orders?x=1' -> '/v1/users/:id/orders'."""
    p = re.split(r"[?#]", str(path or "/"))[0]
    parts = p.split("/")[:12]
    out = "/".join(x if i == 0 else _segment(x) for i, x in enumerate(parts)) or "/"
    return (out if out.startswith("/") else "/" + out)[:200]


def _header(headers, name):
    if headers is None:
        return None
    get = getattr(headers, "get", None)
    if get is not None:
        v = get(name)
        if v is None:
            for k in list(getattr(headers, "keys", lambda: [])()):
                if str(k).lower() == name:
                    v = headers[k]
                    break
        return v
    return None


def signal_of(url, method, status, headers):
    """One response -> the report entry (a dict), or None when it carries no deprecation signal."""
    try:
        u = urlsplit(str(url))
    except ValueError:
        return None
    if not u.hostname:
        return None
    picked = {}
    for name in SIGNAL_HEADERS:
        v = _header(headers, name)
        if v is None or v == "":
            continue
        v = str(v)
        if name == "link" and not _REL.search(v):
            continue
        if name == "warning" and not _W299.search(v):
            continue
        picked[name] = v[:1000]
    try:
        st = int(status)
    except (TypeError, ValueError):
        st = None
    if not picked and st != 410:
        return None
    return {
        "host": u.hostname.lower(),
        "path": template_path(u.path),
        "method": str(method or "GET").upper(),
        "status": st,
        "headers": picked,
        "at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z",
    }


class Reporter:
    """Remembers signals and sends them. mode='post' (default) or 'log' (one line per signal, for a log drain)."""

    def __init__(self, key=None, mode=None, endpoint=None, flush_seconds=60.0, opener=None, log=None, now=time.time):
        self.key = key or os.environ.get("SCRIPTSOLD_RUNTIME_KEY", "")
        self.mode = mode or os.environ.get("SCRIPTSOLD_RUNTIME_MODE", "post")
        self.endpoint = endpoint or DEFAULT_ENDPOINT
        self.own_host = urlsplit(self.endpoint).hostname or ""
        self.flush_seconds = flush_seconds
        self._open = opener or urllib.request.urlopen
        self._log = log or (lambda line: print(line, flush=True))
        self._now = now
        self._pending = {}
        self._last = {}
        self._lock = threading.Lock()
        self._timer = None

    @staticmethod
    def _id(e):
        return "%s %s %s %s %s" % (e["host"], e["method"], e["path"], e["status"], json.dumps(e["headers"], sort_keys=True))

    def note(self, url, method, status, headers):
        try:
            self.record(signal_of(url, method, status, headers))
        except Exception:  # never breaks the app
            pass

    def record(self, entry):
        # Never reports Scriptsold's own report address (the report itself is not an API answer to watch).
        if not entry or (entry["host"] == self.own_host and entry["path"].startswith("/runtime/api/")):
            return
        with self._lock:
            i = self._id(entry)
            if i in self._pending:
                self._pending[i]["n"] += 1
                self._pending[i]["at"] = entry["at"]
            else:
                self._pending[i] = dict(entry, n=1)
            if self._timer is None and self.flush_seconds:
                self._timer = threading.Timer(self.flush_seconds, self._tick)
                self._timer.daemon = True
                self._timer.start()

    def _tick(self):
        with self._lock:
            self._timer = None
        self.flush()

    def flush(self):
        t = self._now()
        with self._lock:
            ready = []
            for i, e in list(self._pending.items()):
                if i in self._last and t - self._last[i] < HOUR:
                    continue
                ready.append(e)
                del self._pending[i]
                self._last[i] = t
                if len(ready) >= 50:
                    break
        if not ready:
            return 0
        if self.mode == "log":
            for e in ready:
                self._log(LOG_PREFIX + json.dumps(e, separators=(",", ":")))
            return len(ready)
        if not self.key:
            return 0
        req = urllib.request.Request(
            self.endpoint,
            data=json.dumps({"v": 1, "signals": ready}).encode(),
            headers={"content-type": "application/json", "authorization": "Bearer " + self.key, "user-agent": "scriptsold-runtime-python/" + __version__},
            method="POST",
        )
        try:
            self._open(req, timeout=10).close()
        except Exception:  # never breaks the app; the next report carries on
            pass
        return len(ready)


def requests_hook(reporter):
    """A requests response hook: session.hooks['response'].append(requests_hook(reporter))."""
    def hook(response, *args, **kwargs):
        reporter.note(response.url, getattr(response.request, "method", "GET"), response.status_code, response.headers)
        return response
    return hook


def httpx_hooks(reporter):
    """event_hooks for httpx.Client: httpx.Client(event_hooks=httpx_hooks(reporter))."""
    def hook(response):
        reporter.note(str(response.request.url), response.request.method, response.status_code, response.headers)
    return {"response": [hook]}


def httpx_async_hooks(reporter):
    """event_hooks for httpx.AsyncClient."""
    async def hook(response):
        reporter.note(str(response.request.url), response.request.method, response.status_code, response.headers)
    return {"response": [hook]}


def install(key=None, reporter=None, **kw):
    """Watches every requests.Session and httpx client in this process (whichever are installed). Returns the reporter."""
    rep = reporter or Reporter(key=key, **kw)
    try:
        import requests

        if not getattr(requests.Session.send, "_scriptsold", False):
            def send(self, request, _orig=requests.Session.send, **kwargs):
                r = _orig(self, request, **kwargs)
                rep.note(r.url, request.method, r.status_code, r.headers)
                return r

            send._scriptsold = True
            requests.Session.send = send
    except ImportError:
        pass
    try:
        import httpx

        for cls, is_async in ((httpx.Client, False), (httpx.AsyncClient, True)):
            if getattr(cls.send, "_scriptsold", False):
                continue
            orig = cls.send
            if is_async:
                async def asend(self, request, *a, _orig=orig, **k):
                    r = await _orig(self, request, *a, **k)
                    rep.note(str(request.url), request.method, r.status_code, r.headers)
                    return r
                asend._scriptsold = True
                cls.send = asend
            else:
                def ssend(self, request, *a, _orig=orig, **k):
                    r = _orig(self, request, *a, **k)
                    rep.note(str(request.url), request.method, r.status_code, r.headers)
                    return r
                ssend._scriptsold = True
                cls.send = ssend
    except ImportError:
        pass
    return rep
