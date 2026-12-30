// Row 7310: what the page for the end of gpt-image-2 says and does; the page around it is shared (public/scan/fix).
import { guessLang, makePatch, nameFor, NEAR } from '/openai-gpt-image-2/patch.js';
import { byHand, END, endsLine, note, settings, steps, tests, wayName, wayOk } from '/openai-gpt-image-2/kit.js';

const EXAMPLE = `import base64
from openai import OpenAI

client = OpenAI()

def picture(prompt, file):
    answer = client.images.generate(model="gpt-image-2", prompt=prompt, size="1536x1024", quality="high")
    with open(file, "wb") as f:
        f.write(base64.b64decode(answer.data[0].b64_json))
`;

export const S = {
  path: '/openai-gpt-image-2', what: 'OpenAI\'s ending image models', near: NEAR,
  ids: ['openai-gpt-image-2', 'openai-gpt-image-1', 'openai-gpt-image-1-mini', 'openai-gpt-image-1-5', 'openai-chatgpt-image-latest'],
  makePatch, guessLang, nameFor, settings, steps, tests, note, wayName, wayOk, byHand,
  fileFor: () => null, helperText: () => '',
  more: /(^|\/)(\.env\.[\w.-]+|env\.(example|sample|template)|[\w.-]+\.env\.(example|sample)|(Dockerfile|Containerfile)(\.[\w-]+)?)$/i,
  start: () => 'flare',   // OpenAI's own advice for a gpt-image-2 program that was good enough
  special: () => null,
  example: { path: 'picture.py', text: EXAMPLE },
  nothing: 'Nothing in this code uses gpt-image-2. Paste the part that names the model, or give the whole repository.',
  inPage: 'This call runs in the visitor\'s browser, so its key is readable by everyone. Move the call to your server and paste that code here.',
  afterSite: () => [],
  ends: () => endsLine(),
  words: ($) => {
    if (Date.now() < END) return;
    $('top-h').textContent = 'gpt-image-2 has stopped. Here is the line and the change.';
    $('lede').textContent = 'OpenAI switched off gpt-image-2 on February 10, 2027. A new name is enough to go on, but the quality words cost something else now. Paste your code, a public repository or a website: you see the exact line, and a finished change to copy.';
  },
  questions: (way) => [{ name: 'model', legend: 'Which successor?', value: way, options: [['flare', 'Flare: the faster one. OpenAI says to try it first if gpt-image-2 was good enough'], ['sunburst', 'Sunburst: for fine detail, small text and exact edits']], pick: (v) => v }],
};
