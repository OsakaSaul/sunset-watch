# Row 7306: runs openai_audio_adapter.py for tests/openai-audio-helpers.test.js. Reads one JSON job, prints one JSON answer.
import asyncio
import base64
import io
import json
import os
import sys
import tempfile
import types
import urllib.request

job = json.load(sys.stdin)
sys.path.insert(0, job["dir"])
import openai_audio_adapter as oa  # noqa: E402

TEXT, SOUND = job["text"], base64.b64decode(job["sound"])
asked, answers, out = [], [], {}


def fake(request, timeout=None):
    asked.append((request.full_url, dict(request.header_items()), json.loads(request.data)))
    a = answers[0] if answers else job["chat"]
    return io.BytesIO(a if isinstance(a, bytes) else json.dumps(a).encode())


urllib.request.urlopen = fake


class Client:
    api_key = "c-key"
    base_url = "https://api.openai.com/v1/"

    def __init__(self, asynchronous=False, **more):
        self.seen = more.pop("seen", [])
        self.__dict__.update(more)
        self.asynchronous = asynchronous

        def create(**p):
            self.seen.append((str(self.base_url), p))
            answer = types.SimpleNamespace(text="Hello. Bye.", segments=[types.SimpleNamespace(**s) for s in job["segments"]])

            async def later():
                return answer
            return later() if asynchronous else answer
        part = types.SimpleNamespace(create=create, with_streaming_response=types.SimpleNamespace(create=create))
        self.audio = types.SimpleNamespace(transcriptions=part, translations=part, speech=types.SimpleNamespace(create=lambda **p: "the library itself"))

    def with_options(self, **more):
        return Client(self.asynchronous, seen=self.seen, **more)


c = Client()
p = dict(model="tts-1", voice="nova", input=TEXT, instructions="Calm.", speed=1.25)
out["sync"] = oa.audio_speech(c)(**p).content.decode()
out["chat_request"], out["chat_key"] = asked[0][2], asked[0][1]["Authorization"]
out["passed"] = oa.audio_speech(c)(model="other", input="x")
folder = tempfile.mkdtemp()
file = os.path.join(folder, "a.mp3")
with oa.audio_speech_stream(c)(**p) as r:
    r.stream_to_file(file)
with open(file, "rb") as f:
    out["stream"] = f.read().decode()


async def later():
    out["async"] = (await oa.audio_speech_async(c)(**p)).read().decode()
    async with oa.audio_speech_stream_async(c)(**p) as r:
        await r.stream_to_file(file)
        out["stream_async"] = (await r.read()).decode()
        out["stream_async_iter"] = b"".join([x async for x in r.iter_bytes(4)]).decode()
    a = Client(True)
    out["heard_async"] = (await oa.audio_transcribe_async(a)(model="whisper-1", file="f")).text
asyncio.run(later())

wrong = json.loads(json.dumps(job["chat"]))
wrong["choices"][0]["message"]["audio"]["transcript"] = "Sure, here is what I think about all of your many plans."
answers.append(wrong)
try:
    oa.audio_speech(c)(**p)
except Exception as e:
    out["wrong"] = f"{e.status_code} {e}"
answers.clear()

URL = "https://api.openai.com/v1/audio"
posts = []


class Answer:
    status_code = 200

    def json(self):
        return {"text": "Hello. Bye.", "segments": job["segments"]}


def post(url, **k):
    posts.append((url, k))
    return Answer()


out["posted"] = oa.audio_post(post)(URL + "/speech", headers={"Authorization": "Bearer h"}, json=dict(model="tts-1", voice="alloy", input=TEXT), stream=True).content.decode()
r = oa.audio_post(post)(URL + "/transcriptions", headers={"Authorization": "Bearer h"}, files={"file": ("a.mp3", b"abc")}, data={"model": "whisper-1", "response_format": "text", "language": "de"})
out["form"] = {"url": posts[0][0], "data": posts[0][1]["data"], "files": [n for n, _ in posts[0][1]["files"]], "text": r.text}
oa.audio_post(post)("https://example.com", "x", json={"a": 1})
out["other"] = posts[-1]

heard = oa.audio_transcribe(c)(model="whisper-1", file="f", language="de")
out["heard"], out["heard_text"] = {k: v for k, v in c.seen[-1][1].items() if k != "file"}, oa.audio_transcribe(c)(model="whisper-1", file="f", response_format="text")
try:
    oa.audio_transcribe(c)(model="whisper-1", file="f", response_format="srt")
except ValueError as e:
    out["no_times"] = str(e)
seen_old = []
oa.audio_transcribe_v0(lambda model, file, **k: seen_old.append((model, k)))("whisper-1", "f", language="de")
out["old_package"] = seen_old[0]
os.environ["TRANSCRIBE_WAY"] = "groq"
out["srt"] = oa.audio_transcribe(c)(model="whisper-1", file="f", response_format="srt")
out["groq_base"] = c.seen[-1][0]

events = []


class Socket:
    def __init__(self):
        self.left = [{"type": "response.output_audio.delta", "delta": job["sound"]}, {"type": "response.output_audio_transcript.delta", "delta": TEXT}, {"type": "response.done", "response": {"status": "completed"}}]

    def send(self, text):
        events.append(json.loads(text))

    def recv(self):
        return json.dumps(self.left.pop(0))

    def close(self):
        pass


sys.modules["websocket"] = types.SimpleNamespace(create_connection=lambda url, **k: Socket())
os.environ["SPEECH_WAY"] = "realtime"
q = dict(p, voice="onyx")
out["realtime_pcm"] = oa.audio_speech(c)(**q, response_format="pcm").content.decode()
out["wav_head"] = oa.audio_speech(c)(**q, response_format="wav").content[:4].decode()
out["realtime_events"] = events
os.environ["SPEECH_WAY"] = "elevenlabs"
answers.append(SOUND)
oa.audio_speech(c)(model="tts-1", voice="alloy", input=TEXT)
out["eleven"] = [asked[-1][0], asked[-1][2]]
print(json.dumps(out))
