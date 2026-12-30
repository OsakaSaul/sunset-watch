// Row 7310: the words that go with a patch for the end of gpt-image-2: steps, test list, note, and the request for the lines a
// person changes. Pure (tested). A way is flare or sunburst.
import { MODELS } from './patch.js';

export const END = Date.UTC(2027, 1, 10, 8);   // midnight in California
export const DAY = 'February 10, 2027';
export const WAY_NAMES = { flare: 'GPT Image 2.6 Flare', sunburst: 'GPT Image 2.6 Sunburst' };
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export const wayOk = (way) => (Object.hasOwn(MODELS, way) ? way : 'flare');
export const wayName = (way) => WAY_NAMES[way];
/** Nothing new to set: the key and the address stay. */
export const settings = () => [];

export function steps(way, r) {
  return [
    'Save the patch as fix.patch in the top folder of the project.',
    'Run: git apply fix.patch',
    `If the name also stands in a settings file that only your server has (such as .env), or in your database, write ${MODELS[way]} there too.`,
    `Make the same picture with the old and the new name${r.edits ? ', and one edit of an existing picture' : ''}, and compare them. That works until ${DAY}.`,
  ];
}

export function tests(result, way) {
  const list = [
    ['Your five usual prompts', 'Make them with the old and the new model, with the same size and quality. Look at both side by side.'],
    ['A picture with writing in it', 'Read every word in the new picture.'],
    ['How long it takes', 'Measure one picture. The new model plans before it draws and does so thoroughly unless you say otherwise: the field complexity takes low, medium or high.'],
    ['What it costs', 'Compare the number of output tokens in the answer, under usage. The word for the quality no longer means the same number.'],
  ];
  if (result.edits) list.push(['An edit of an existing picture', 'Change one thing and check that everything else stayed, above all faces, logos and small text.']);
  if (way === 'flare') list.push(['Your hardest picture', 'If Flare does not get it right, try the same prompt with Sunburst.']);
  list.push(['A forbidden prompt', 'The program shows its own message when a picture is refused, and does not stop.'],
    ['Your own checks', 'If your code has a list of allowed names or sizes, choose the new model there once.']);
  const files = result.changed.map((c) => c.path);
  if (files.length > 1) list.push(['Every changed file', `Run each part once: ${files.join(', ')}.`]);
  for (const n of result.notes) list.push([`${n.path}, line ${n.line}`, n.note]);
  return list;
}

export const endsLine = (now = Date.now()) => (now >= END
  ? `gpt-image-2 stopped answering at OpenAI on ${DAY}.`
  : `gpt-image-2 stops answering at OpenAI on ${DAY}.`);

export function note(result, way, { what = '', now = Date.now() } = {}) {
  const patched = result.places.filter((p) => p.state !== 'hand').length;
  const hand = result.places.length - patched;
  const files = new Set(result.places.map((p) => p.path)).size;
  const over = now >= END;
  return [
    `OpenAI ${over ? 'has switched off' : 'switches off'} the model that makes pictures in ${what || 'our program'}`,
    '',
    `${what || 'Our program'} makes pictures with OpenAI's model gpt-image-2. ${endsLine(now)} Without a change this part ${over ? 'does not work' : 'stops working on that day'}. OpenAI's notice: https://developers.openai.com/api/docs/deprecations`,
    '',
    `We found ${many(result.places.length, 'place')} in ${many(files, 'file')} that name it. ${patched ? `A change is written for ${patched} of them.` : ''}${hand ? ` ${many(hand, 'place needs', 'places need')} a person.` : ''}`.trim(),
    '',
    `The pictures come from ${WAY_NAMES[way]} from now on, one of the two successors OpenAI names. The price for a token stays the same, but a picture takes another number of tokens than before, so the bill can go up or down. The pictures will not look exactly the same.`,
    '',
    over ? 'We test it before it goes live.' : `We test it before it goes live, and the old model can be put back until ${DAY}.`,
  ].join('\n');
}

/** What a person needs for the lines no patch can change. */
export function byHand(way) {
  return [{
    name: `OpenAI (${WAY_NAMES[way]})`,
    request: `POST https://api.openai.com/v1/images/generations\nauthorization: Bearer OPENAI_API_KEY\ncontent-type: application/json\n\n{"model": "${MODELS[way]}", "prompt": "your text", "size": "1024x1024", "quality": "medium"}`,
    params: [['model', MODELS[way]], ['prompt, n, size, background, output_format, output_compression, moderation, stream, partial_images', 'the same'], ['quality', 'low, medium, high and auto as before, and also xhigh and max; the words mean other numbers of tokens'], ['input_fidelity', 'leave it out'], ['complexity', 'new: low, medium or high; high when you leave it out']],
    answer: [['data[0].b64_json', 'the same'], ['usage', 'the same']],
  }];
}
