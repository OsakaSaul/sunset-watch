<?php
// Row 7306: runs openai_audio_adapter.php for tests/openai-audio-helpers.test.js. Reads one JSON job, prints one JSON answer.
$job = json_decode(stream_get_contents(STDIN), true);
if (!extension_loaded('curl')) {
    echo json_encode(['no_curl' => true]);
    exit;
}
require $job['adapter'];
$U = 'https://api.openai.com/v1/audio';
$headers = ['Authorization: Bearer h-key', 'Content-Type: application/json'];
$body = json_encode(['model' => 'tts-1', 'voice' => 'alloy', 'input' => $job['text']]);
$out = [];

$ch = curl_init("$U/speech");
openai_audio_setopt($ch, CURLOPT_RETURNTRANSFER, true);
openai_audio_setopt($ch, CURLOPT_HTTPHEADER, $headers);
openai_audio_setopt($ch, CURLOPT_POSTFIELDS, $body);
$out['string'] = openai_audio_curl_exec($ch);
$out['code'] = curl_getinfo($ch, CURLINFO_HTTP_CODE);

$speech = function (array $more) use ($U, $headers, $body) {
    $ch = curl_init();
    openai_audio_setopt_array($ch, $more + [CURLOPT_URL => "$U/speech", CURLOPT_HTTPHEADER => $headers, CURLOPT_POSTFIELDS => $body]);
    return openai_audio_curl_exec($ch);
};
$out['array'] = $speech([CURLOPT_RETURNTRANSFER => true]);
$name = $job['file'] . '.out';
$f = fopen($name, 'wb');
$speech([CURLOPT_FILE => $f]);
fclose($f);
$out['file'] = file_get_contents($name);
$got = '';
$speech([CURLOPT_WRITEFUNCTION => function ($ch, $part) use (&$got) { $got .= $part; return strlen($part); }]);
$out['func'] = $got;
ob_start();
$speech([]);
$out['echoed'] = ob_get_clean();
$fails = function (callable $f) { try { $f(); return ''; } catch (RuntimeException $e) { return $e->getMessage(); } };
putenv('SPEECH_WAY=elevenlabs');
$out['eleven'] = $speech([CURLOPT_RETURNTRANSFER => true]);
putenv('SPEECH_WAY=own');
putenv("OWN_AUDIO_URL={$job['at']}/v1");
$out['own'] = $speech([CURLOPT_RETURNTRANSFER => true]);
putenv('SPEECH_WAY=realtime');
$out['realtime'] = $fails(fn () => $speech([CURLOPT_RETURNTRANSFER => true]));

$hear = function (array $more) use ($U, $job) {
    $ch = curl_init();
    openai_audio_setopt_array($ch, [CURLOPT_URL => "$U/transcriptions", CURLOPT_RETURNTRANSFER => true, CURLOPT_HTTPHEADER => ['Authorization: Bearer h-key', 'Content-Type: multipart/form-data'],
        CURLOPT_POSTFIELDS => ['file' => new CURLFile($job['file'], 'audio/mpeg', 'a.mp3'), 'model' => 'whisper-1', 'language' => 'de'] + $more]);
    return openai_audio_curl_exec($ch);
};
$out['heard'] = json_decode($hear([]), true)['text'];
$out['times'] = $fails(fn () => $hear(['response_format' => 'srt']));
putenv('TRANSCRIBE_WAY=groq');
$out['srt'] = $hear(['response_format' => 'srt']);
$ch = curl_init("{$job['at']}/other");
openai_audio_setopt($ch, CURLOPT_RETURNTRANSFER, true);
$out['other'] = openai_audio_curl_exec($ch);
echo json_encode($out);
