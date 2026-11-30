// A fake for the Amazon SES v2 HTTPS API. It records every request and answers from a script.
// script: undefined (always 200), a function (request, n) => answer, or an array of answers used in order
// (the last one repeats). An answer is { status, body, headers } or the string 'network' to throw.
export const answers = {
  ok: (id) => ({ status: 200, body: { MessageId: id || 'fake-message-id' } }),
  notVerified: () => ({ status: 400, body: { message: 'Email address is not verified. The following identities failed the check in region US-EAST-2: person@example.com' }, headers: { 'x-amzn-errortype': 'MessageRejected:' } }),
  rejected: () => ({ status: 400, body: { message: 'Illegal address' }, headers: { 'x-amzn-errortype': 'MessageRejected:' } }),
  throttled: () => ({ status: 429, body: { message: 'Maximum sending rate exceeded.' }, headers: { 'x-amzn-errortype': 'TooManyRequestsException:' } }),
  server: () => ({ status: 500, body: { message: 'Internal failure' }, headers: { 'x-amzn-errortype': 'InternalFailure:' } }),
  denied: () => ({ status: 403, body: { message: 'The security token included in the request is invalid.' }, headers: { 'x-amzn-errortype': 'UnrecognizedClientException:' } }),
  network: () => 'network',
};

export function createFakeSes(script) {
  const requests = [];
  async function fetch(url, init = {}) {
    const n = requests.length;
    const headers = {};
    for (const [k, v] of Object.entries(init.headers || {})) headers[k.toLowerCase()] = v;
    let body = null;
    try { body = init.body ? JSON.parse(init.body) : null; } catch { body = init.body; }
    const req = { url: String(url), method: init.method || 'GET', headers, body, raw: init.body };
    requests.push(req);
    let a;
    if (typeof script === 'function') a = script(req, n);
    else if (Array.isArray(script)) a = script[Math.min(n, script.length - 1)];
    else a = answers.ok(`fake-message-${n + 1}`);
    if (a === 'network') throw new TypeError('fetch failed');
    a = a || answers.ok(`fake-message-${n + 1}`);
    const text = typeof a.body === 'string' ? a.body : JSON.stringify(a.body ?? {});
    return new Response(text, { status: a.status ?? 200, headers: { 'content-type': 'application/json', ...(a.headers || {}) } });
  }
  return {
    fetch,
    requests,
    get count() { return requests.length; },
    last: () => requests[requests.length - 1],
    // the recipients of every request, in order
    recipients: () => requests.map((r) => r.body && r.body.Destination && r.body.Destination.ToAddresses[0]),
  };
}
