<?php
// Row 7292: runs custom_search.php for tests/custom-search-helpers.test.js. Reads one JSON job, prints one JSON answer.
$job = json_decode(stream_get_contents(STDIN), true);
require $job['file'];
$out = ['runs' => []];
foreach ($job['runs'] as $r) {
    foreach ($r['env'] as $k => $v) { putenv("$k=$v"); }
    $num = isset($r['params']['num']) ? (int) $r['params']['num'] : 10;
    $start = isset($r['params']['start']) ? (int) $r['params']['start'] : 1;
    [$url, $headers, $body] = custom_search_request($r['way'], $r['params'], $num, $start);
    $out['runs'][] = ['request' => ['url' => $url, 'headers' => $headers, 'body' => $body], 'body' => custom_search_old_shape($r['way'], $r['answer'], $r['params'], $num, $start)];
}
// The ways a program calls it, against a small local server that answers as SearXNG does.
putenv('SEARCH_PROVIDER=searxng');
putenv('SEARCH_BASE_URL=' . $job['server']);
$old = 'https://www.googleapis.com/customsearch/v1?key=k&cx=c&q=refund+policy';
$out['contents'] = json_decode(custom_search_get_contents($old), true);
$out['has_curl'] = function_exists('curl_init');
if ($out['has_curl']) {
$ch = curl_init();
curl_setopt($ch, CURLOPT_URL, $old);
curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
$out['curl'] = json_decode(custom_search_curl_exec($ch), true);
$out['curl_code'] = curl_getinfo($ch, CURLINFO_HTTP_CODE);
$ch = curl_init($job['server'] . '/other');
curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
$out['other'] = custom_search_curl_exec($ch);
}
$out['other_contents'] = custom_search_get_contents($job['server'] . '/other');
$service = new CustomSearchService(null);
$answer = $service->cse->listCse(['q' => 'refund policy', 'cx' => 'c']);
$out['library'] = [$answer->getItems()[0]->getTitle(), $answer->items[0]->link, $answer['items'][0]['snippet'], $answer->getSearchInformation()->getTotalResults()];
$out['library_old'] = $service->cse->listCse('refund policy', ['cx' => 'c'])->getItems()[0]->getLink();
putenv('SEARCH_BASE_URL=' . $job['server'] . '/broken');
[$out['refused'], ] = custom_search_json(['q' => 'x']);
echo json_encode($out);
