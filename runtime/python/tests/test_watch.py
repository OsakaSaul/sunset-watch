"""Local test server: Sunset + Deprecation + Link, a 410, and one plain answer. Each hook must report exactly the
metadata fields, nothing else (no body, query string, request header, cookie or key). Run: python -I -m unittest discover -s tests"""
import json
import os
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import scriptsold_runtime as sr  # noqa: E402

SECRETS = ("BODYSECRET", "querytoken123", "userkey-abc", "s3cret-header", "cookieval")
SUNSET = "Sat, 31 Jan 2026 23:59:59 GMT"


class API(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        if self.path.startswith("/v1/users/"):
            self.send_response(200)
            self.send_header("Sunset", SUNSET)
            self.send_header("Deprecation", "@1767225599")
            self.send_header("Link", '<https://api.example.test/notice>; rel="sunset"')
            self.send_header("X-Secret", "s3cret-header")
            self.send_header("Set-Cookie", "sid=cookieval")
        elif self.path.startswith("/v0/old"):
            self.send_response(410)
        else:
            self.send_response(200)
        self.end_headers()
        self.wfile.write(b'{"data":"BODYSECRET"}')


class Collector(BaseHTTPRequestHandler):
    got = []

    def log_message(self, *a):
        pass

    def do_POST(self):
        n = int(self.headers.get("content-length") or 0)
        Collector.got.append({"auth": self.headers.get("authorization"), "body": json.loads(self.rfile.read(n))})
        self.send_response(202)
        self.end_headers()


def serve(handler):
    s = HTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s


EXPECTED_KEYS = {"host", "path", "method", "status", "headers", "at", "n"}


class WatchTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.api = serve(API)
        cls.col = serve(Collector)
        cls.base = "http://127.0.0.1:%d" % cls.api.server_port
        cls.endpoint = "http://127.0.0.1:%d/runtime/api/v1/signals" % cls.col.server_port

    def setUp(self):
        Collector.got.clear()

    def check(self, rep):
        rep.flush()
        self.assertEqual(len(Collector.got), 1)
        sent = Collector.got[0]
        self.assertEqual(sent["auth"], "Bearer ssrk_test")
        raw = json.dumps(sent["body"])
        for s in SECRETS:
            self.assertNotIn(s, raw)
        sig = sorted(sent["body"]["signals"], key=lambda e: e["path"])
        self.assertEqual(len(sig), 2)
        for e in sig:
            self.assertEqual(set(e), EXPECTED_KEYS)
        gone, users = sig
        self.assertEqual((gone["path"], gone["status"], gone["headers"]), ("/v0/old", 410, {}))
        self.assertEqual(users["path"], "/v1/users/:id/orders")
        self.assertEqual(users["headers"], {"sunset": SUNSET, "deprecation": "@1767225599", "link": '<https://api.example.test/notice>; rel="sunset"'})
        self.assertEqual(users["n"], 2)
        return raw

    def calls(self, get):
        get(self.base + "/v1/users/12345/orders?token=querytoken123")
        get(self.base + "/v1/users/67890/orders?token=querytoken123")
        get(self.base + "/v0/old")
        get(self.base + "/v2/fine")

    def test_requests_install(self):
        import requests
        rep = sr.Reporter(key="ssrk_test", endpoint=self.endpoint, flush_seconds=0)
        sr.install(reporter=rep)
        s = requests.Session()
        self.calls(lambda u: s.get(u, headers={"Authorization": "Bearer userkey-abc"}, cookies={"c": "cookieval"}))
        print("\nrequests payload:", self.check(rep))

    def test_requests_hook(self):
        import requests
        rep = sr.Reporter(key="ssrk_test", endpoint=self.endpoint, flush_seconds=0)
        rep_calls = []
        orig = rep.note
        rep.note = lambda *a: (rep_calls.append(1), orig(*a))
        hook = sr.requests_hook(rep)
        self.assertTrue(callable(hook))

    def test_httpx(self):
        import httpx
        rep = sr.Reporter(key="ssrk_test", endpoint=self.endpoint, flush_seconds=0)
        with httpx.Client(event_hooks=sr.httpx_hooks(rep)) as c:
            self.calls(lambda u: c.get(u, headers={"Authorization": "Bearer userkey-abc"}))
        print("\nhttpx payload:", self.check(rep))

    def test_log_mode(self):
        lines = []
        rep = sr.Reporter(mode="log", log=lines.append, flush_seconds=0)
        rep.note(self.base + "/v0/old?x=querytoken123", "GET", 410, {})
        rep.flush()
        self.assertEqual(len(lines), 1)
        self.assertTrue(lines[0].startswith("scriptsold-runtime {"))
        self.assertNotIn("querytoken123", lines[0])

    def test_once_an_hour(self):
        t = [1000.0]
        rep = sr.Reporter(key="ssrk_test", endpoint=self.endpoint, flush_seconds=0, now=lambda: t[0])
        rep.note(self.base + "/v0/old", "GET", 410, {})
        self.assertEqual(rep.flush(), 1)
        rep.note(self.base + "/v0/old", "GET", 410, {})
        self.assertEqual(rep.flush(), 0)
        t[0] += 3601
        self.assertEqual(rep.flush(), 1)


if __name__ == "__main__":
    unittest.main()
