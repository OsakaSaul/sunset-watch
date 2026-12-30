"""Stand-in for Firebase Dynamic Links' short link interface (POST .../v1/shortLinks), which ends on 11 January 2027.

It takes the old request and answers in the old shape, without asking anybody: the new link is the deep link itself, on a
domain of yours. It is not short. If it must be short, give it to a link service where new_link returns.
By hand:  status, data = dynamic_link({"dynamicLinkInfo": {"link": "https://example.com/invite?code=1"}}); data["shortLink"]
"""
import io
import json
import re
import urllib.error
import urllib.parse

# Your own domain for links, the one that carries assetlinks.json and apple-app-site-association. Empty: the domain stays as it was.
LINK_DOMAIN = "__LINK_DOMAIN__"

_OLD = re.compile(r"https?://firebasedynamiclinks\.googleapis\.com/v1/shortLinks(?:[?#]|$)", re.I)


def new_link(link, utm=None):
    """The new address for an old deep link."""
    u = urllib.parse.urlsplit(link)
    if u.scheme not in ("http", "https") or not u.netloc:
        raise ValueError("not a web address")
    query = u.query
    have = {k for k, _ in urllib.parse.parse_qsl(query, keep_blank_values=True)}
    more = urllib.parse.urlencode({k: v for k, v in (utm or {}).items() if v and k not in have})
    query = "&".join(x for x in (query, more) if x)
    scheme, host = ("https", LINK_DOMAIN) if LINK_DOMAIN else (u.scheme, u.netloc)
    return urllib.parse.urlunsplit((scheme, host, u.path or "/", query, u.fragment))


def _fail(message):
    return 400, {"error": {"code": 400, "message": message, "status": "INVALID_ARGUMENT"}}


def dynamic_link(request):
    """One old request body (dict or JSON text). -> (status, answer in the old shape)"""
    if isinstance(request, bytes):
        request = request.decode("utf-8")
    if isinstance(request, str):
        try:
            request = json.loads(request)
        except ValueError:
            return _fail("Invalid JSON payload received.")
    request = request or {}
    info = request.get("dynamicLinkInfo") or {}
    play = (info.get("analyticsInfo") or {}).get("googlePlayAnalytics") or {}
    link = info.get("link")
    utm = {"utm_" + k: play.get("utm" + k.capitalize()) for k in ("source", "medium", "campaign", "term", "content")}
    if request.get("longDynamicLink"):
        q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(request["longDynamicLink"]).query))
        link = q.get("link")
        utm = {k: v for k, v in q.items() if k.startswith("utm_")}
    if not link:
        return _fail("Link parameter is empty")
    try:
        made = new_link(link, utm)
    except ValueError:
        return _fail("Link is not an absolute URL")
    return 200, {"shortLink": made, "previewLink": made, "warning": []}


class DynamicLinkError(Exception):
    """Raised by raise_for_status(), with .response as in requests."""

    def __init__(self, message, response):
        super().__init__(message)
        self.response = response


class _Answer:
    def __init__(self, status, data, url):
        self.status_code = self.status = self.code = status
        self.ok = self.is_success = status < 400
        self.reason = "OK" if self.ok else "Bad Request"
        self.url = url
        self.headers = {"content-type": "application/json; charset=utf-8"}
        self.content = json.dumps(data).encode("utf-8")
        self.text = self.content.decode("utf-8")
        self._read = io.BytesIO(self.content)

    def json(self, **_):
        return json.loads(self.content)

    def read(self, *size):
        return self._read.read(*size)

    def getcode(self):
        return self.status

    def close(self):
        pass

    def raise_for_status(self):
        if not self.ok:
            raise DynamicLinkError("%d Client Error: %s" % (self.status, json.loads(self.content)["error"]["message"]), self)
        return self

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False


def dynamic_link_call(original):
    """Around requests.post, session.post, httpx.post or urllib.request.urlopen: dynamic_link_call(requests.post)(url, json=...)."""

    def call(url, *args, **kwargs):
        address = getattr(url, "full_url", None) or str(url)
        if not _OLD.match(address):
            return original(url, *args, **kwargs)
        sent = kwargs.get("json")
        if sent is None:
            sent = kwargs.get("data", kwargs.get("content", args[0] if args else getattr(url, "data", None)))
        status, data = dynamic_link(sent)
        if status != 200 and getattr(original, "__name__", "") == "urlopen":  # urlopen raises on an error answer
            raise urllib.error.HTTPError(address, status, "Bad Request", {}, io.BytesIO(json.dumps(data).encode("utf-8")))
        return _Answer(status, data, address)

    return call
