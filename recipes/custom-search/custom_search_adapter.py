# Stand-in for Google's Custom Search JSON API, which ends on January 1, 2027. Made with scriptsold.com/google-custom-search
# It takes the call you already make, asks the search service you chose, and answers in the old shape (items, title,
# link, snippet, searchInformation, queries), so the rest of your code stays as it is. Any other address passes through.
#
# Settings (environment variables):
#   SEARCH_PROVIDER    agent (Google Agent Search, your own sites) | brave | serpapi | searxng   (now: __WAY__)
#   SEARCH_API_KEY     the key of that service (searxng needs none)
#   SEARCH_PROJECT_ID  agent only: the Google Cloud project
#   SEARCH_APP_ID      agent only: the id of the search app
#   SEARCH_BASE_URL    searxng only: the address of your own instance
#   SEARCH_SITES       optional, not for agent: only these sites, for example "example.com,docs.example.com"
# Not covered, and said out loud: image search (searchType=image). Fields only Google sent, such as pagemap, are missing.
# Needs Python 3.8 or newer and nothing from outside.
import asyncio
import datetime
import html
import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request

_OLD = re.compile(r"^https?://(www|content|customsearch|content-customsearch)\.googleapis\.com/customsearch/v1(/siterestrict)?/?(\?|$)", re.I)
_NEEDS = {"agent": ["SEARCH_API_KEY", "SEARCH_PROJECT_ID", "SEARCH_APP_ID"], "brave": ["SEARCH_API_KEY"], "serpapi": ["SEARCH_API_KEY"], "searxng": ["SEARCH_BASE_URL"]}


def _env(name):
    return os.environ.get(name, "")


def _plain(text):
    return html.unescape(re.sub(r"<[^>]*>", "", str(text or ""))).replace("\xa0", " ")


def _whole(value, fallback):
    try:
        number = int(value)
    except (TypeError, ValueError):
        return fallback
    return number if number > 0 else fallback


def _fail(status, message):
    return status, {"error": {"code": status, "message": message, "errors": [{"message": message, "domain": "search", "reason": "searchFailed"}], "status": "SEARCH_FAILED"}}


def _words(p, provider):
    """The old options that belong in the words of the search."""
    q = str(p.get("q") or "")
    if p.get("exactTerms"):
        q += ' "%s"' % p["exactTerms"]
    if p.get("excludeTerms"):
        q += " -%s" % p["excludeTerms"]
    if p.get("orTerms"):
        q += " (%s)" % " OR ".join(str(p["orTerms"]).split())
    if provider == "agent":
        return q.strip()
    if p.get("fileType"):
        q += " filetype:%s" % p["fileType"]
    without = p.get("siteSearchFilter") == "e"
    if p.get("siteSearch"):
        q += " %ssite:%s" % ("-" if without else "", p["siteSearch"])
    sites = [s.strip() for s in _env("SEARCH_SITES").split(",") if s.strip()]
    if sites and (without or not p.get("siteSearch")):
        q += " site:%s" % sites[0] if len(sites) == 1 else " (%s)" % " OR ".join("site:%s" % s for s in sites)
    return q.strip()


def _request(provider, p, num, start):
    """-> (address, headers, body or None)"""
    key = _env("SEARCH_API_KEY")
    q = _words(p, provider)
    found = re.match(r"^([dwmy])(\d*)$", str(p.get("dateRestrict") or ""))
    age = (found.group(1), int(found.group(2) or 1)) if found else None
    found = re.match(r"^lang_([a-z]{2})", str(p.get("lr") or ""), re.I)
    lang = found.group(1).lower() if found else ""
    if provider == "agent":
        config = "projects/%s/locations/global/collections/default_collection/engines/%s/servingConfigs/default_search" % (_env("SEARCH_PROJECT_ID"), _env("SEARCH_APP_ID"))
        filters = []
        if p.get("siteSearch") and p.get("siteSearchFilter") != "e":
            site = str(p["siteSearch"])
            filters.append('siteSearch:"%s"' % (site if re.match(r"^https?:", site) else "https://" + site))
        if p.get("fileType"):
            filters.append('fileType:".%s"' % str(p["fileType"]).lstrip("."))
        if p.get("lr"):
            filters.append('lr:"%s"' % p["lr"])
        if p.get("cr"):
            filters.append('cr:"%s"' % p["cr"])
        body = {"servingConfig": config, "query": q, "pageSize": num, "offset": start - 1, "contentSearchSpec": {"snippetSpec": {"returnSnippet": True}}}
        if filters:
            body["filter"] = " AND ".join(filters)
        if p.get("safe") == "active":
            body["safeSearch"] = True
        return "https://discoveryengine.googleapis.com/v1/%s:searchLite?key=%s" % (config, urllib.parse.quote(key, safe="")), {"content-type": "application/json"}, json.dumps(body).encode("utf-8")
    if provider == "brave":
        s = {"q": q, "count": num, "offset": min(9, (start - 1) // num), "result_filter": "web", "text_decorations": "false"}
        if p.get("gl"):
            s["country"] = str(p["gl"]).upper()
        if lang:
            s["search_lang"] = lang
        if p.get("safe"):
            s["safesearch"] = "strict" if p["safe"] == "active" else "off"
        if age:
            days = age[1] * {"d": 1, "w": 7, "m": 31, "y": 365}[age[0]]
            today = datetime.datetime.now(datetime.timezone.utc).date()
            s["freshness"] = {1: "pd", 7: "pw", 31: "pm", 365: "py"}.get(days) or "%sto%s" % (today - datetime.timedelta(days=days), today)
        return "https://api.search.brave.com/res/v1/web/search?" + urllib.parse.urlencode(s), {"accept": "application/json", "x-subscription-token": key}, None
    if provider == "serpapi":
        s = {"engine": "google", "q": q}
        if start > 1:
            s["start"] = start - 1
        for k in ("gl", "hl", "lr", "cr", "safe"):
            if p.get(k):
                s[k] = p[k]
        if age:
            s["tbs"] = "qdr:%s%d" % age
        s["api_key"] = key
        return "https://serpapi.com/search.json?" + urllib.parse.urlencode(s), {"accept": "application/json"}, None
    s = {"q": q, "format": "json", "pageno": (start - 1) // 10 + 1}
    if lang:
        s["language"] = lang
    if p.get("safe"):
        s["safesearch"] = 2 if p["safe"] == "active" else 0
    if age:
        s["time_range"] = {"d": "day", "w": "week", "m": "month", "y": "year"}[age[0]]
    return _env("SEARCH_BASE_URL").rstrip("/") + "/search?" + urllib.parse.urlencode(s), {"accept": "application/json"}, None


def _old_shape(provider, data, p, num, start):
    """The new answer in the old shape."""
    total = None
    if provider == "agent":
        rows = []
        for r in data.get("results") or []:
            d = (r.get("document") or {}).get("derivedStructData") or {}
            snippets = d.get("snippets") or [{}]
            rows.append((d.get("title"), d.get("link"), snippets[0].get("snippet")))
        total = int(data.get("totalSize") or 0)
        more = bool(data.get("nextPageToken"))
    elif provider == "brave":
        rows = [(r.get("title"), r.get("url"), r.get("description")) for r in (data.get("web") or {}).get("results") or []]
        more = bool((data.get("query") or {}).get("more_results_available"))
    elif provider == "serpapi":
        rows = [(r.get("title"), r.get("link"), r.get("snippet")) for r in data.get("organic_results") or []]
        total = int((data.get("search_information") or {}).get("total_results") or 0)
        more = bool((data.get("serpapi_pagination") or {}).get("next"))
    else:
        rows = [(r.get("title"), r.get("url"), r.get("content")) for r in data.get("results") or []]
        more = bool(rows)
    rows = [r for r in rows if r[1]][:num]
    if total is None:  # this service does not count all matches
        total = start - 1 + len(rows) + (1 if more else 0)
    items = [{
        "kind": "customsearch#result", "title": _plain(title), "htmlTitle": str(title or ""), "link": link,
        "displayLink": urllib.parse.urlsplit(link).hostname or "", "snippet": _plain(snippet), "htmlSnippet": str(snippet or ""), "formattedUrl": link,
    } for title, link, snippet in rows]

    def page(index, count):
        return {"totalResults": str(total), "searchTerms": str(p.get("q") or ""), "count": count, "startIndex": index, "inputEncoding": "utf8", "outputEncoding": "utf8", "safe": p.get("safe") or "off", "cx": p.get("cx") or ""}

    out = {"kind": "customsearch#search", "queries": {"request": [page(start, len(items))]}, "searchInformation": {"searchTime": 0, "formattedSearchTime": "0", "totalResults": str(total), "formattedTotalResults": format(total, ",")}}
    if more and items:
        out["queries"]["nextPage"] = [page(start + num, num)]
    if items:  # Google left "items" out when nothing was found
        out["items"] = items
    return out


def custom_search_json(params):
    """Runs one search with the old parameters (q, num, start, siteSearch, ...). -> (status, answer in the old shape)"""
    p = {k: v for k, v in dict(params or {}).items() if v is not None}
    provider = (_env("SEARCH_PROVIDER") or "__WAY__").lower()
    if provider not in _NEEDS:
        return _fail(500, 'SEARCH_PROVIDER is "%s". Use agent, brave, serpapi or searxng.' % provider)
    missing = [k for k in _NEEDS[provider] if not _env(k)]
    if missing:
        return _fail(500, 'Set %s for the search service "%s".' % (", ".join(missing), provider))
    if p.get("searchType"):
        return _fail(400, "Image search (searchType) is not covered by this stand-in.")
    if not p.get("q"):
        return _fail(400, "Request contains an invalid argument: q is missing.")
    num, start = min(10, _whole(p.get("num"), 10)), _whole(p.get("start"), 1)
    address, headers, body = _request(provider, p, num, start)
    try:
        with urllib.request.urlopen(urllib.request.Request(address, data=body, headers=headers), timeout=30) as r:
            data = json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        return _fail(e.code, 'The search service "%s" answered %d.' % (provider, e.code))
    except ValueError:
        return _fail(502, 'The search service "%s" did not answer with JSON.' % provider)
    except OSError:
        return _fail(503, 'The search service "%s" could not be reached.' % provider)
    return 200, _old_shape(provider, data, p, num, start)


class CustomSearchError(Exception):
    """A search that failed; .status_code and .response as requests and urllib have them."""

    def __init__(self, message, response=None):
        super().__init__(message)
        self.response = response
        self.status_code = self.code = response.status_code if response is not None else None


class _Answer:
    """Looks like the answer of requests, httpx and urllib.request.urlopen at once."""

    def __init__(self, status, data, url):
        self.status_code = self.status = self.code = status
        self.ok = self.is_success = status == 200
        self.reason = self.msg = "OK" if self.ok else "Error"
        self.url = url
        self.content = json.dumps(data).encode("utf-8")
        self.text = self.content.decode("utf-8")
        self.encoding = "utf-8"
        self.headers = {"content-type": "application/json; charset=utf-8"}
        self._at = 0

    def json(self, **_):
        return json.loads(self.text)

    def raise_for_status(self):
        if not self.ok:
            raise CustomSearchError("%d Error: %s" % (self.status_code, self.json()["error"]["message"]), self)
        return self

    def read(self, size=-1):
        end = len(self.content) if size is None or size < 0 else self._at + size
        part = self.content[self._at:end]
        self._at += len(part)
        return part

    def getcode(self):
        return self.status_code

    def close(self):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False


class _AsyncAnswer(_Answer):
    """The same for aiohttp, where reading the answer is awaited."""

    async def json(self, **_):
        return json.loads(self.content.decode("utf-8"))

    async def text(self, *_, **__):
        return self.content.decode("utf-8")

    async def read(self):
        return self.content

    def raise_for_status(self):
        if not self.ok:
            raise CustomSearchError("%d Error: %s" % (self.status_code, json.loads(self.content)["error"]["message"]), self)
        return self


class _Waiting:
    """What an asynchronous call gives back: "await" it or use it in "async with"."""

    def __init__(self, params, address, kind):
        self._job = (params, address, kind)

    async def _run(self):
        params, address, kind = self._job
        status, data = await asyncio.get_running_loop().run_in_executor(None, custom_search_json, params)
        answer = _Answer(status, data, address)
        if kind is _AsyncAnswer:
            answer = _AsyncAnswer.__new__(_AsyncAnswer)
            _Answer.__init__(answer, status, data, address)
            del answer.text
        return answer

    def __await__(self):
        return self._run().__await__()

    async def __aenter__(self):
        return await self._run()

    async def __aexit__(self, *_):
        return False


def _params(address, args, kwargs):
    params = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(address).query))
    extra = kwargs.get("params", args[0] if args else None)
    if isinstance(extra, str):
        params.update(urllib.parse.parse_qsl(extra))
    elif extra and not isinstance(extra, bytes):
        params.update(dict(extra))
    return params


def custom_search_async(original):
    """Around the get of an aiohttp session or an httpx.AsyncClient: async with custom_search_async(session.get)(url) as answer."""

    def call(url, *args, **kwargs):
        if not _OLD.match(str(url)):
            return original(url, *args, **kwargs)
        of_httpx = type(getattr(original, "__self__", None)).__module__.startswith("httpx")
        return _Waiting(_params(str(url), args, kwargs), str(url), _Answer if of_httpx else _AsyncAnswer)

    return call


def custom_search(original):
    """Around requests.get, session.get, httpx.get or urllib.request.urlopen: custom_search(requests.get)(url, params=...)."""

    def call(url, *args, **kwargs):
        address = getattr(url, "full_url", None) or str(url)
        if not _OLD.match(address):
            return original(url, *args, **kwargs)
        status, data = custom_search_json(_params(address, args, kwargs))
        answer = _Answer(status, data, address)
        if getattr(original, "__name__", "") == "urlopen":  # urlopen raises on an error answer
            answer.raise_for_status()
        return answer

    return call


class _Request:
    def __init__(self, params):
        self.params = params

    def execute(self, **_):
        status, data = custom_search_json(self.params)
        if status != 200:
            raise CustomSearchError(data["error"]["message"], _Answer(status, data, ""))
        return data


class _Cse:
    def list(self, **params):
        return _Request(params)

    def siterestrict(self):
        return self

    def list_next(self, request, answer):
        following = (answer.get("queries") or {}).get("nextPage")
        return _Request(dict(request.params, start=following[0]["startIndex"])) if following else None


class _Service:
    def cse(self):
        return _Cse()

    def close(self):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False


def custom_search_service(*_, **__):
    """In place of googleapiclient.discovery.build("customsearch", "v1", developerKey=...)."""
    return _Service()
