# Row 7292: runs custom_search_adapter.py for tests/custom-search-helpers.test.js. Reads one JSON job, prints one JSON answer.
import io
import json
import os
import sys
import urllib.error
import urllib.request

job = json.load(sys.stdin)
sys.path.insert(0, job["dir"])
import custom_search_adapter as cs  # noqa: E402

seen = []


def fake(request, timeout=None):
    seen.append({"url": request.full_url, "headers": dict(request.header_items()), "body": request.data.decode("utf-8") if request.data else None})
    if job_now["status"] != 200:
        raise urllib.error.HTTPError(request.full_url, job_now["status"], "no", {}, io.BytesIO(b"{}"))
    return io.BytesIO(json.dumps(job_now["answer"]).encode("utf-8"))


urllib.request.urlopen = fake
out = []
for job_now in job["runs"]:
    os.environ.update(job_now["env"])
    del seen[:]
    status, body = cs.custom_search_json(job_now["params"])
    out.append({"status": status, "body": body, "request": seen[0] if seen else None})

# The ways a program calls it: around requests.get (parameters apart or in the address), urlopen, and Google's library.
job_now = job["runs"][0]
os.environ.update(job_now["env"])
URL = "https://www.googleapis.com/customsearch/v1"


def get(url, **kw):
    return ("passed through", url, kw)


answer = cs.custom_search(get)(URL, params={"q": "refund policy", "key": "k"})
answer.raise_for_status()
same = cs.custom_search(get)(URL + "?q=refund+policy&key=k")
opener = cs.custom_search(fake)
with opener(URL + "?q=refund%20policy") as r:
    opened = json.loads(r.read().decode("utf-8"))
service = cs.custom_search_service("customsearch", "v1", developerKey="k")
request = service.cse().list(q="refund policy", cx="c", num=2)
first = request.execute()
following = service.cse().list_next(request, first)
job_now = dict(job_now, status=429)
refused = cs.custom_search(get)(URL, params={"q": "x"})
try:
    service.cse().list(q="x").execute()
    raised = None
except cs.CustomSearchError as e:
    raised = e.status_code
print(json.dumps({"runs": out, "json": answer.json(), "same": same.json() == answer.json(), "opened": opened == answer.json(), "library": first["items"][0]["title"], "next": following.params["start"], "other": cs.custom_search(get)("https://example.com/a", timeout=3), "refused": [refused.status_code, refused.ok], "raised": raised}))
