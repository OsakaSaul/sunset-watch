<?php
// Stand-in for Google's Custom Search JSON API, which ends on January 1, 2027. Made with scriptsold.com/google-custom-search
// It takes the call you already make, asks the search service you chose, and answers in the old shape (items, title,
// link, snippet, searchInformation, queries), so the rest of your code stays as it is. Any other address passes through.
//
// Settings (environment variables):
//   SEARCH_PROVIDER    agent (Google Agent Search, your own sites) | brave | serpapi | searxng   (now: __WAY__)
//   SEARCH_API_KEY     the key of that service (searxng needs none)
//   SEARCH_PROJECT_ID  agent only: the Google Cloud project
//   SEARCH_APP_ID      agent only: the id of the search app
//   SEARCH_BASE_URL    searxng only: the address of your own instance
//   SEARCH_SITES       optional, not for agent: only these sites, for example "example.com,docs.example.com"
// Not covered, and said out loud: image search (searchType=image). Fields only Google sent, such as pagemap, are missing.
// Needs PHP 7.4 or newer; curl is used when it is there.

if (!function_exists('custom_search_json')) {

function custom_search_env(string $name): string
{
    $v = getenv($name);
    if ($v === false || $v === '') { $v = $_ENV[$name] ?? $_SERVER[$name] ?? ''; }
    return (string) $v;
}

function custom_search_is_old(string $url): bool
{
    return (bool) preg_match('~^https?://(www|content|customsearch|content-customsearch)\.googleapis\.com/customsearch/v1(/siterestrict)?/?(\?|$)~i', $url);
}

function custom_search_plain($text): string
{
    return str_replace("\u{00A0}", ' ', html_entity_decode(strip_tags((string) $text), ENT_QUOTES | ENT_HTML5, 'UTF-8'));
}

function custom_search_fail(int $status, string $message): array
{
    return [$status, ['error' => ['code' => $status, 'message' => $message, 'errors' => [['message' => $message, 'domain' => 'search', 'reason' => 'searchFailed']], 'status' => 'SEARCH_FAILED']]];
}

/** The old options that belong in the words of the search. */
function custom_search_words(array $p, string $provider): string
{
    $q = (string) ($p['q'] ?? '');
    if (!empty($p['exactTerms'])) { $q .= ' "' . $p['exactTerms'] . '"'; }
    if (!empty($p['excludeTerms'])) { $q .= ' -' . $p['excludeTerms']; }
    if (!empty($p['orTerms'])) { $q .= ' (' . implode(' OR ', preg_split('/\s+/', trim((string) $p['orTerms']))) . ')'; }
    if ($provider === 'agent') { return trim($q); }
    if (!empty($p['fileType'])) { $q .= ' filetype:' . $p['fileType']; }
    $without = ($p['siteSearchFilter'] ?? '') === 'e';
    if (!empty($p['siteSearch'])) { $q .= ' ' . ($without ? '-' : '') . 'site:' . $p['siteSearch']; }
    $sites = array_values(array_filter(array_map('trim', explode(',', custom_search_env('SEARCH_SITES')))));
    if ($sites && ($without || empty($p['siteSearch']))) {
        $q .= count($sites) === 1 ? ' site:' . $sites[0] : ' (' . implode(' OR ', array_map(function ($s) { return 'site:' . $s; }, $sites)) . ')';
    }
    return trim($q);
}

/** -> [address, headers, body or null] */
function custom_search_request(string $provider, array $p, int $num, int $start): array
{
    $key = custom_search_env('SEARCH_API_KEY');
    $q = custom_search_words($p, $provider);
    $age = preg_match('/^([dwmy])(\d*)$/', (string) ($p['dateRestrict'] ?? ''), $m) ? [$m[1], (int) ($m[2] === '' ? 1 : $m[2])] : null;
    $lang = preg_match('/^lang_([a-z]{2})/i', (string) ($p['lr'] ?? ''), $m) ? strtolower($m[1]) : '';
    if ($provider === 'agent') {
        $config = 'projects/' . custom_search_env('SEARCH_PROJECT_ID') . '/locations/global/collections/default_collection/engines/' . custom_search_env('SEARCH_APP_ID') . '/servingConfigs/default_search';
        $filter = [];
        if (!empty($p['siteSearch']) && ($p['siteSearchFilter'] ?? '') !== 'e') { $filter[] = 'siteSearch:"' . (preg_match('/^https?:/', $p['siteSearch']) ? '' : 'https://') . $p['siteSearch'] . '"'; }
        if (!empty($p['fileType'])) { $filter[] = 'fileType:".' . ltrim((string) $p['fileType'], '.') . '"'; }
        if (!empty($p['lr'])) { $filter[] = 'lr:"' . $p['lr'] . '"'; }
        if (!empty($p['cr'])) { $filter[] = 'cr:"' . $p['cr'] . '"'; }
        $body = ['servingConfig' => $config, 'query' => $q, 'pageSize' => $num, 'offset' => $start - 1, 'contentSearchSpec' => ['snippetSpec' => ['returnSnippet' => true]]];
        if ($filter) { $body['filter'] = implode(' AND ', $filter); }
        if (($p['safe'] ?? '') === 'active') { $body['safeSearch'] = true; }
        return ["https://discoveryengine.googleapis.com/v1/$config:searchLite?key=" . rawurlencode($key), ['Content-Type: application/json'], json_encode($body)];
    }
    if ($provider === 'brave') {
        $s = ['q' => $q, 'count' => $num, 'offset' => min(9, intdiv($start - 1, $num)), 'result_filter' => 'web', 'text_decorations' => 'false'];
        if (!empty($p['gl'])) { $s['country'] = strtoupper((string) $p['gl']); }
        if ($lang !== '') { $s['search_lang'] = $lang; }
        if (!empty($p['safe'])) { $s['safesearch'] = $p['safe'] === 'active' ? 'strict' : 'off'; }
        if ($age) {
            $days = $age[1] * ['d' => 1, 'w' => 7, 'm' => 31, 'y' => 365][$age[0]];
            $s['freshness'] = [1 => 'pd', 7 => 'pw', 31 => 'pm', 365 => 'py'][$days] ?? gmdate('Y-m-d', time() - $days * 86400) . 'to' . gmdate('Y-m-d');
        }
        return ['https://api.search.brave.com/res/v1/web/search?' . http_build_query($s, '', '&'), ['Accept: application/json', 'X-Subscription-Token: ' . $key], null];
    }
    if ($provider === 'serpapi') {
        $s = ['engine' => 'google', 'q' => $q];
        if ($start > 1) { $s['start'] = $start - 1; }
        foreach (['gl', 'hl', 'lr', 'cr', 'safe'] as $k) { if (!empty($p[$k])) { $s[$k] = $p[$k]; } }
        if ($age) { $s['tbs'] = 'qdr:' . $age[0] . $age[1]; }
        $s['api_key'] = $key;
        return ['https://serpapi.com/search.json?' . http_build_query($s, '', '&'), ['Accept: application/json'], null];
    }
    $s = ['q' => $q, 'format' => 'json', 'pageno' => intdiv($start - 1, 10) + 1];
    if ($lang !== '') { $s['language'] = $lang; }
    if (!empty($p['safe'])) { $s['safesearch'] = $p['safe'] === 'active' ? 2 : 0; }
    if ($age) { $s['time_range'] = ['d' => 'day', 'w' => 'week', 'm' => 'month', 'y' => 'year'][$age[0]]; }
    return [rtrim(custom_search_env('SEARCH_BASE_URL'), '/') . '/search?' . http_build_query($s, '', '&'), ['Accept: application/json'], null];
}

/** The new answer in the old shape. */
function custom_search_old_shape(string $provider, array $data, array $p, int $num, int $start): array
{
    $total = null;
    $rows = [];
    if ($provider === 'agent') {
        foreach ($data['results'] ?? [] as $r) { $d = $r['document']['derivedStructData'] ?? []; $rows[] = [$d['title'] ?? '', $d['link'] ?? '', $d['snippets'][0]['snippet'] ?? '']; }
        $total = (int) ($data['totalSize'] ?? 0);
        $more = !empty($data['nextPageToken']);
    } elseif ($provider === 'brave') {
        foreach ($data['web']['results'] ?? [] as $r) { $rows[] = [$r['title'] ?? '', $r['url'] ?? '', $r['description'] ?? '']; }
        $more = !empty($data['query']['more_results_available']);
    } elseif ($provider === 'serpapi') {
        foreach ($data['organic_results'] ?? [] as $r) { $rows[] = [$r['title'] ?? '', $r['link'] ?? '', $r['snippet'] ?? '']; }
        $total = (int) ($data['search_information']['total_results'] ?? 0);
        $more = !empty($data['serpapi_pagination']['next']);
    } else {
        foreach ($data['results'] ?? [] as $r) { $rows[] = [$r['title'] ?? '', $r['url'] ?? '', $r['content'] ?? '']; }
        $more = count($rows) > 0;
    }
    $rows = array_slice(array_values(array_filter($rows, function ($r) { return $r[1] !== ''; })), 0, $num);
    if ($total === null) { $total = $start - 1 + count($rows) + ($more ? 1 : 0); }   // this service does not count all matches
    $items = [];
    foreach ($rows as [$title, $link, $snippet]) {
        $items[] = ['kind' => 'customsearch#result', 'title' => custom_search_plain($title), 'htmlTitle' => (string) $title, 'link' => $link, 'displayLink' => (string) parse_url($link, PHP_URL_HOST), 'snippet' => custom_search_plain($snippet), 'htmlSnippet' => (string) $snippet, 'formattedUrl' => $link];
    }
    $page = function (int $index, int $count) use ($total, $p): array {
        return ['totalResults' => (string) $total, 'searchTerms' => (string) ($p['q'] ?? ''), 'count' => $count, 'startIndex' => $index, 'inputEncoding' => 'utf8', 'outputEncoding' => 'utf8', 'safe' => $p['safe'] ?? 'off', 'cx' => $p['cx'] ?? ''];
    };
    $out = ['kind' => 'customsearch#search', 'queries' => ['request' => [$page($start, count($items))]], 'searchInformation' => ['searchTime' => 0, 'formattedSearchTime' => '0', 'totalResults' => (string) $total, 'formattedTotalResults' => number_format($total)]];
    if ($more && $items) { $out['queries']['nextPage'] = [$page($start + $num, $num)]; }
    if ($items) { $out['items'] = $items; }   // Google left "items" out when nothing was found
    return $out;
}

/** Runs one search with the old parameters (q, num, start, siteSearch, ...). -> [status, answer in the old shape]. A given curl handle is used for the call. */
function custom_search_json(array $p, $handle = null): array
{
    $provider = strtolower(custom_search_env('SEARCH_PROVIDER') ?: '__WAY__');
    $needs = ['agent' => ['SEARCH_API_KEY', 'SEARCH_PROJECT_ID', 'SEARCH_APP_ID'], 'brave' => ['SEARCH_API_KEY'], 'serpapi' => ['SEARCH_API_KEY'], 'searxng' => ['SEARCH_BASE_URL']];
    if (!isset($needs[$provider])) { return custom_search_fail(500, "SEARCH_PROVIDER is \"$provider\". Use agent, brave, serpapi or searxng."); }
    $missing = array_filter($needs[$provider], function ($k) { return custom_search_env($k) === ''; });
    if ($missing) { return custom_search_fail(500, 'Set ' . implode(', ', $missing) . " for the search service \"$provider\"."); }
    if (!empty($p['searchType'])) { return custom_search_fail(400, 'Image search (searchType) is not covered by this stand-in.'); }
    if (!isset($p['q']) || $p['q'] === '') { return custom_search_fail(400, 'Request contains an invalid argument: q is missing.'); }
    $num = (int) ($p['num'] ?? 10);
    $num = $num > 0 ? min(10, $num) : 10;
    $start = max(1, (int) ($p['start'] ?? 1));
    [$url, $headers, $body] = custom_search_request($provider, $p, $num, $start);
    if ($handle || function_exists('curl_init')) {
        $ch = $handle ?: curl_init();
        curl_setopt_array($ch, [CURLOPT_URL => $url, CURLOPT_HTTPHEADER => $headers, CURLOPT_RETURNTRANSFER => true, CURLOPT_HEADER => false]);
        if (!$handle) { curl_setopt($ch, CURLOPT_TIMEOUT, 30); }
        if ($body !== null) { curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_POSTFIELDS => $body]); } else { curl_setopt($ch, CURLOPT_HTTPGET, true); }
        $text = curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    } else {
        $text = @file_get_contents($url, false, stream_context_create(['http' => ['method' => $body === null ? 'GET' : 'POST', 'header' => implode("\r\n", $headers), 'content' => (string) $body, 'ignore_errors' => true, 'timeout' => 30]]));
        $sent = function_exists('http_get_last_response_headers') ? http_get_last_response_headers() : ($http_response_header ?? []);
        $status = 0;
        foreach ($sent ?: [] as $line) { if (preg_match('~^HTTP/\S+ (\d{3})~', $line, $m)) { $status = (int) $m[1]; } }
    }
    if ($text === false) { return custom_search_fail(503, "The search service \"$provider\" could not be reached."); }
    $data = json_decode($text, true);
    if ($status !== 200) { return custom_search_fail($status, "The search service \"$provider\" answered $status."); }
    if (!is_array($data)) { return custom_search_fail(502, "The search service \"$provider\" did not answer with JSON."); }
    return [200, custom_search_old_shape($provider, $data, $p, $num, $start)];
}

function custom_search_params(string $url): array
{
    parse_str((string) parse_url($url, PHP_URL_QUERY), $p);
    return $p;
}

/** In place of file_get_contents($url): the old JSON as text, or false on a failure. */
function custom_search_get_contents(string $url, ...$more)
{
    if (!custom_search_is_old($url)) { return file_get_contents($url, ...$more); }
    [$status, $data] = custom_search_json(custom_search_params($url));
    if ($status !== 200) { trigger_error('Search failed: ' . $data['error']['message'], E_USER_WARNING); return false; }
    return json_encode($data);
}

/** In place of curl_exec($ch): curl_getinfo($ch) and curl_error($ch) keep working. */
function custom_search_curl_exec($ch)
{
    $url = (string) curl_getinfo($ch, CURLINFO_EFFECTIVE_URL);
    if (!custom_search_is_old($url)) { return curl_exec($ch); }
    return json_encode(custom_search_json(custom_search_params($url), $ch)[1]);
}

/** One result, read as an object, as an array or through getTitle(), getLink(), getSnippet(). */
class CustomSearchItem extends ArrayObject
{
    public function __construct(array $row) { parent::__construct($row, ArrayObject::ARRAY_AS_PROPS); }
    #[\ReturnTypeWillChange]
    public function __call($name, $arguments)
    {
        $key = lcfirst(substr($name, 3));
        return strncmp($name, 'get', 3) === 0 ? ($this[$key] ?? null) : null;
    }
}

/** In place of Google's PHP library: $service->cse->listCse(['q' => ...]) or listCse('words', [...]). */
class CustomSearchService
{
    public $cse;
    public function __construct(...$ignored) { $this->cse = $this; }
    public function listCse($first = [], array $options = [])
    {
        [$status, $data] = custom_search_json(is_array($first) ? $first : ['q' => $first] + $options);
        if ($status !== 200) { throw new RuntimeException($data['error']['message'], $status); }
        $data['items'] = array_map(function ($i) { return new CustomSearchItem($i); }, $data['items'] ?? []);
        $data['searchInformation'] = new CustomSearchItem($data['searchInformation']);
        return new CustomSearchItem($data);
    }
}

}
