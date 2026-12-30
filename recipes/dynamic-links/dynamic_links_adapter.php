<?php
// Stand-in for Firebase Dynamic Links' short link interface (POST .../v1/shortLinks), which ends on 11 January 2027.
// It takes the old request and answers in the old shape, without asking anybody: the new link is the deep link itself, on a
// domain of yours. It is not short. If it must be short, give it to a link service where dynamic_links_new returns.
// By hand:  [$status, $data] = dynamic_links_answer(['dynamicLinkInfo' => ['link' => 'https://example.com/invite?code=1']]);  $data['shortLink']

if (!function_exists('dynamic_links_answer')) {

// Your own domain for links, the one that carries assetlinks.json and apple-app-site-association. Empty: the domain stays as it was.
if (!defined('DYNAMIC_LINKS_DOMAIN')) { define('DYNAMIC_LINKS_DOMAIN', '__LINK_DOMAIN__'); }

function dynamic_links_is_old(string $url): bool
{
    return (bool) preg_match('~^https?://firebasedynamiclinks\.googleapis\.com/v1/shortLinks(?:[?#]|$)~i', $url);
}

/** The new address for an old deep link, or null when it is no web address. */
function dynamic_links_new(string $link, array $utm = []): ?string
{
    if (!preg_match('~^(https?)://([^/?#]+)([^?#]*)(?:\?([^#]*))?(#.*)?$~i', $link, $m)) { return null; }
    parse_str($m[4] ?? '', $have);
    $more = http_build_query(array_filter(array_diff_key($utm, $have)));
    $query = implode('&', array_filter([$m[4] ?? '', $more], 'strlen'));
    $start = DYNAMIC_LINKS_DOMAIN !== '' ? 'https://' . DYNAMIC_LINKS_DOMAIN : strtolower($m[1]) . '://' . $m[2];
    return $start . ($m[3] !== '' ? $m[3] : '/') . ($query !== '' ? "?$query" : '') . ($m[5] ?? '');
}

/** One old request body (array or JSON text). -> [status, answer in the old shape] */
function dynamic_links_answer($request): array
{
    $fail = function (string $message): array { return [400, ['error' => ['code' => 400, 'message' => $message, 'status' => 'INVALID_ARGUMENT']]]; };
    if (is_string($request)) { $request = json_decode($request, true); }
    if (!is_array($request)) { return $fail('Invalid JSON payload received.'); }
    $info = $request['dynamicLinkInfo'] ?? [];
    $play = $info['analyticsInfo']['googlePlayAnalytics'] ?? [];
    $link = $info['link'] ?? '';
    $utm = [];
    foreach (['source', 'medium', 'campaign', 'term', 'content'] as $k) { $utm["utm_$k"] = $play['utm' . ucfirst($k)] ?? ''; }
    if (!empty($request['longDynamicLink'])) {
        parse_str((string) parse_url($request['longDynamicLink'], PHP_URL_QUERY), $q);
        $link = $q['link'] ?? '';
        $utm = array_filter($q, function ($k) { return strncmp((string) $k, 'utm_', 4) === 0; }, ARRAY_FILTER_USE_KEY);
    }
    if ($link === '') { return $fail('Link parameter is empty'); }
    $made = dynamic_links_new($link, $utm);
    return $made === null ? $fail('Link is not an absolute URL') : [200, ['shortLink' => $made, 'previewLink' => $made, 'warning' => []]];
}

/** In place of file_get_contents($url, false, $context): the old JSON as text, or false on a failure. */
function dynamic_links_get_contents(string $url, ...$more)
{
    if (!dynamic_links_is_old($url)) { return file_get_contents($url, ...$more); }
    $options = isset($more[1]) ? stream_context_get_options($more[1]) : [];
    [$status, $data] = dynamic_links_answer($options['http']['content'] ?? $options['https']['content'] ?? '');
    if ($status !== 200) { trigger_error('Dynamic link failed: ' . $data['error']['message'], E_USER_WARNING); return false; }
    return json_encode($data);
}

/** In place of wp_remote_post($url, $args): wp_remote_retrieve_body() and the others keep working. */
function dynamic_links_remote_post(string $url, array $args = [])
{
    if (!dynamic_links_is_old($url)) { return wp_remote_post($url, $args); }
    [$status, $data] = dynamic_links_answer($args['body'] ?? '');
    return ['headers' => ['content-type' => 'application/json; charset=utf-8'], 'body' => json_encode($data), 'response' => ['code' => $status, 'message' => $status === 200 ? 'OK' : 'Bad Request'], 'cookies' => [], 'filename' => null];
}

}
