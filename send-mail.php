<?php
/**
 * send-mail.php: drop-in mail handler for shared cPanel hosting (PHP 7.4+).
 *
 *   POST send-mail.php?form=contact   inquiry form
 *   POST send-mail.php?form=award     awards nomination / registration form
 *
 * Same request and response format as the Node backend (server/server.js), so
 * the front end works with either. Set "api": { "backend": "php" } in
 * site.config.json and rebuild.
 *
 * SMTP credentials are NOT stored in this file. They are read from:
 *   1. mail-config.php one level ABOVE the web root (recommended), or
 *   2. environment variables SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, ...
 * See mail-config.sample.php.
 *
 * Includes: input validation, honeypot + timing + link checks, per-IP rate
 * limiting, CORS allow-list, and a dependency-free SMTP client (implicit TLS
 * on 465 or STARTTLS on 587, AUTH LOGIN).
 */

declare(strict_types=1);

/* ------------------------------------------------------------------ config */

$config = [
    'smtp_host'         => getenv('SMTP_HOST') ?: '',
    'smtp_port'         => (int) (getenv('SMTP_PORT') ?: 587),
    'smtp_secure'       => getenv('SMTP_SECURE') ?: '',          // 'ssl' (465), 'tls' (587 STARTTLS) or '' = auto
    'smtp_user'         => getenv('SMTP_USER') ?: '',
    'smtp_pass'         => getenv('SMTP_PASS') ?: '',
    'mail_to'           => getenv('MAIL_TO') ?: '',
    'mail_to_awards'    => getenv('MAIL_TO_AWARDS') ?: '',               // optional separate inbox for awards forms
    'mail_from'         => getenv('MAIL_FROM') ?: '',
    'mail_from_name'    => getenv('MAIL_FROM_NAME') ?: 'Chamber Website',
    'allowed_origins'   => array_filter(array_map('trim', explode(',', (string) getenv('ALLOWED_ORIGINS')))),
    'rate_limit_max'    => (int) (getenv('RATE_LIMIT_MAX') ?: 5),
    'rate_limit_window' => (int) (getenv('RATE_LIMIT_WINDOW_MINUTES') ?: 15) * 60,
    'min_fill_ms'       => (int) (getenv('MIN_FILL_MS') ?: 3000),
    'rate_limit_dir'    => '',
    'smtp_verify_peer'  => getenv('SMTP_VERIFY_PEER') !== 'false',
];
foreach ([dirname(__DIR__) . '/mail-config.php', __DIR__ . '/mail-config.php'] as $file) {
    if (is_file($file)) {
        $override = require $file;
        if (is_array($override)) $config = array_merge($config, $override);
        break;
    }
}
$config['mail_from'] = $config['mail_from'] ?: $config['smtp_user'];
$config['mail_to'] = $config['mail_to'] ?: $config['smtp_user'];

/* Keep these lists in sync with site.config.json (practiceAreas, awards.categories). */
const PRACTICE_AREAS = [
    'civil-litigation'     => 'Civil Litigation',
    'criminal-law'         => 'Criminal Law',
    'constitutional-writs' => 'Constitutional & Writ Petitions',
    'family-law'           => 'Family Law',
    'property-revenue'     => 'Property & Revenue Disputes',
    'corporate-advisory'   => 'Corporate Advisory',
    'other'                => 'Other / general inquiry',
];
const AWARD_CATEGORIES = [
    'criminal-law' => 'Criminal Law',
    'civil-litigation' => 'Civil Litigation',
    'family-and-matrimonial-law' => 'Family & Matrimonial Law',
    'property-revenue-and-land-law' => 'Property, Revenue & Land Law',
    'corporate-and-commercial-law' => 'Corporate & Commercial Law',
    'constitutional-and-writ-law' => 'Constitutional & Writ Law',
    'cyber-and-technology-law' => 'Cyber & Technology Law',
    'young-advocate-of-the-year-under-35' => 'Young Advocate of the Year (under 35)',
    'woman-advocate-of-the-year' => 'Woman Advocate of the Year',
    'senior-counsel-recognition' => 'Senior Counsel Recognition',
    'lifetime-achievement-award' => 'Lifetime Achievement Award',
    'pro-bono-and-legal-aid-champion' => 'Pro Bono & Legal Aid Champion',
    'nri-and-cross-border-legal-services-excellence' => 'NRI & Cross-border Legal Services Excellence',
    'emerging-law-chamber-award' => 'Emerging Law Chamber Award',
    'selection-committee-s-special-award' => 'Selection Committee’s Special Award',
];
const REGISTRATION_TYPES = ['nomination' => 'Nomination', 'attendance' => 'Guest registration'];

/* ------------------------------------------------------------- response */

header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: strict-origin-when-cross-origin');
header('Cache-Control: no-store');

function wants_json(): bool
{
    $type = $_SERVER['CONTENT_TYPE'] ?? '';
    $accept = $_SERVER['HTTP_ACCEPT'] ?? '';
    return stripos($type, 'application/json') !== false || stripos($accept, 'application/json') !== false;
}

function h(string $s): string
{
    return htmlspecialchars($s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function respond(int $status, array $payload): void
{
    http_response_code($status);
    if (wants_json()) {
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        exit;
    }
    // Plain HTML page for no-JavaScript form posts.
    header('Content-Type: text/html; charset=utf-8');
    $ok = !empty($payload['ok']);
    $list = '';
    if (!empty($payload['errors'])) {
        $list = '<ul>' . implode('', array_map(function ($e) { return '<li>' . h((string) $e) . '</li>'; }, $payload['errors'])) . '</ul>';
    }
    $back = '/';
    $ref = $_SERVER['HTTP_REFERER'] ?? '';
    $host = $_SERVER['HTTP_HOST'] ?? '';
    if ($ref && $host && parse_url($ref, PHP_URL_HOST) === parse_url('//' . $host, PHP_URL_HOST)) $back = $ref;
    echo '<!DOCTYPE html><html lang="en-IN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>'
        . ($ok ? 'Sent' : 'Not sent') . '</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#FAF8F5;color:#23272E;font:16px/1.6 system-ui,sans-serif}main{max-width:560px;margin:2rem;padding:2.5rem;background:#fff;border-top:4px solid #B49248;box-shadow:0 8px 24px rgba(15,30,54,.08)}h1{margin:0 0 .75rem;font-family:Georgia,serif;color:#0F1E36}a{color:#0F1E36}</style></head><body><main><h1>'
        . ($ok ? 'Thank you' : 'Your submission was not sent') . '</h1><p>' . h((string) ($payload['message'] ?? $payload['error'] ?? '')) . '</p>' . $list
        . '<p><a href="' . h($back) . '">Return to the website</a></p></main></body></html>';
    exit;
}

/* ------------------------------------------------------------------ CORS */

$origin = rtrim($_SERVER['HTTP_ORIGIN'] ?? '', '/');
if ($origin !== '' && in_array($origin, $config['allowed_origins'], true)) {
    header('Access-Control-Allow-Origin: ' . $origin);
    header('Vary: Origin');
    header('Access-Control-Allow-Methods: POST, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type, Accept');
    header('Access-Control-Max-Age: 600');
}
if (($_SERVER['REQUEST_METHOD'] ?? '') === 'OPTIONS') {
    http_response_code(204);
    exit;
}
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    header('Allow: POST, OPTIONS');
    respond(405, ['ok' => false, 'error' => 'Method not allowed.']);
}

/* ------------------------------------------------------------ read input */

$raw = file_get_contents('php://input', false, null, 0, 20481);
if ($raw !== false && strlen($raw) > 20480) respond(413, ['ok' => false, 'error' => 'The submission is too large.']);
if (stripos($_SERVER['CONTENT_TYPE'] ?? '', 'application/json') !== false) {
    $body = json_decode((string) $raw, true);
    if (!is_array($body)) respond(400, ['ok' => false, 'error' => 'The request could not be read.']);
} else {
    $body = $_POST;
}

$form = $_GET['form'] ?? '';
if (!in_array($form, ['contact', 'award'], true)) respond(404, ['ok' => false, 'error' => 'Unknown form.']);

/* -------------------------------------------------------- rate limiting */

function client_ip(): string
{
    // REMOTE_ADDR is the only value a client cannot forge on shared hosting.
    return $_SERVER['REMOTE_ADDR'] ?? '0.0.0.0';
}

function rate_limited(array $config): bool
{
    $dir = $config['rate_limit_dir'] ?: sys_get_temp_dir() . '/chamber-form-rl';
    if (!is_dir($dir) && !@mkdir($dir, 0700, true)) return false; // fail open rather than block genuine users
    $file = $dir . '/' . hash('sha256', client_ip() . '|chamber-form') . '.json';
    $now = time();
    $fp = @fopen($file, 'c+');
    if (!$fp) return false;
    flock($fp, LOCK_EX);
    $hits = json_decode((string) stream_get_contents($fp), true);
    $hits = array_values(array_filter(is_array($hits) ? $hits : [], function ($t) use ($now, $config) {
        return is_int($t) && $t > $now - $config['rate_limit_window'];
    }));
    $limited = count($hits) >= $config['rate_limit_max'];
    if (!$limited) $hits[] = $now;
    ftruncate($fp, 0);
    rewind($fp);
    fwrite($fp, json_encode($hits));
    flock($fp, LOCK_UN);
    fclose($fp);
    // Occasionally clean out stale files.
    if (mt_rand(1, 50) === 1) {
        foreach (glob($dir . '/*.json') ?: [] as $f) {
            if (@filemtime($f) < $now - $config['rate_limit_window']) @unlink($f);
        }
    }
    return $limited;
}

if (rate_limited($config)) {
    $mins = (int) round($config['rate_limit_window'] / 60);
    header('Retry-After: ' . $config['rate_limit_window']);
    respond(429, ['ok' => false, 'error' => "Too many submissions. Please wait {$mins} minutes and try again."]);
}

/* ------------------------------------------------------------ validation */

function clean($value, bool $multiline = false): string
{
    if (!is_string($value)) return '';
    $s = str_replace(["\r\n", "\r"], "\n", $value);
    $s = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', $s) ?? '';
    $s = trim($s);
    if (!$multiline) $s = preg_replace('/\s+/u', ' ', $s) ?? '';
    return $s;
}

function truthy($v): bool
{
    return $v === true || in_array($v, ['true', 'on', 'yes', '1'], true);
}

function len(string $s): int
{
    return function_exists('mb_strlen') ? mb_strlen($s, 'UTF-8') : strlen($s);
}

function check_text(array &$errors, string $name, string $value, string $label, bool $required, int $min, int $max): void
{
    if ($value === '') { if ($required) $errors[$name] = "Please enter {$label}."; return; }
    if (len($value) < $min) $errors[$name] = "Please enter at least {$min} characters.";
    elseif (len($value) > $max) $errors[$name] = "Please keep this under {$max} characters.";
}

function check_email(array &$errors, string $value): void
{
    if ($value === '') $errors['email'] = 'Please enter your email address.';
    elseif (strlen($value) > 254 || !filter_var($value, FILTER_VALIDATE_EMAIL)) $errors['email'] = 'Please enter a valid email address.';
}

function check_phone(array &$errors, string $value, bool $required): void
{
    if ($value === '') { if ($required) $errors['phone'] = 'Please enter your phone number.'; return; }
    if (!preg_match('/^[0-9+()\-\s]{7,20}$/', $value) || strlen(preg_replace('/\D/', '', $value) ?? '') < 7) {
        $errors['phone'] = 'Please enter a valid phone number.';
    }
}

function spam_reason(array $body, int $minFillMs): string
{
    if (is_string($body['website'] ?? null) && trim($body['website']) !== '') return 'honeypot';
    $started = $body['startedAt'] ?? '';
    if (is_numeric($started) && (float) $started > 0) {
        $elapsed = microtime(true) * 1000 - (float) $started;
        if ($elapsed >= 0 && $elapsed < $minFillMs) return 'too-fast';
    }
    $text = implode(' ', array_filter([$body['message'] ?? '', $body['statement'] ?? ''], 'is_string'));
    if (preg_match_all('~https?://~i', $text) > 3) return 'links';
    return '';
}

$spam = spam_reason($body, $config['min_fill_ms']);
if ($spam !== '') {
    error_log("[chamber-form] spam rejected ({$spam}) from " . client_ip());
    respond(200, ['ok' => true, 'message' => 'Thank you. Your submission has been received.']);
}

$errors = [];
if ($form === 'contact') {
    $d = [
        'name'            => clean($body['name'] ?? ''),
        'email'           => strtolower(clean($body['email'] ?? '')),
        'phone'           => clean($body['phone'] ?? ''),
        'practiceArea'    => clean($body['practiceArea'] ?? ''),
        'message'         => clean($body['message'] ?? '', true),
        'acknowledgement' => truthy($body['acknowledgement'] ?? false),
    ];
    check_text($errors, 'name', $d['name'], 'your name', true, 2, 100);
    check_email($errors, $d['email']);
    check_phone($errors, $d['phone'], false);
    if (!isset(PRACTICE_AREAS[$d['practiceArea']])) $errors['practiceArea'] = 'Please choose a subject.';
    check_text($errors, 'message', $d['message'], 'a message', true, 10, 5000);
    if (!$d['acknowledgement']) $errors['acknowledgement'] = 'Please confirm that you understand no advocate-client relationship is created.';
} else {
    $d = [
        'registrationType' => clean($body['registrationType'] ?? ''),
        'fullName'         => clean($body['fullName'] ?? ''),
        'email'            => strtolower(clean($body['email'] ?? '')),
        'phone'            => clean($body['phone'] ?? ''),
        'organisation'     => clean($body['organisation'] ?? ''),
        'nomineeName'      => clean($body['nomineeName'] ?? ''),
        'enrolmentNo'      => strtoupper(clean($body['enrolmentNo'] ?? '')),
        'category'         => clean($body['category'] ?? ''),
        'statement'        => clean($body['statement'] ?? '', true),
        'consent'          => truthy($body['consent'] ?? false),
    ];
    if (!isset(REGISTRATION_TYPES[$d['registrationType']])) $errors['registrationType'] = 'Please choose nomination or attendance.';
    check_text($errors, 'fullName', $d['fullName'], 'your full name', true, 2, 100);
    check_email($errors, $d['email']);
    check_phone($errors, $d['phone'], true);
    check_text($errors, 'organisation', $d['organisation'], 'your organisation', false, 0, 150);
    if ($d['registrationType'] === 'nomination') {
        check_text($errors, 'nomineeName', $d['nomineeName'], "the nominee's name", false, 0, 100);
        if ($d['enrolmentNo'] === '') $errors['enrolmentNo'] = "Please enter the nominee's enrolment number.";
        elseif (strlen($d['enrolmentNo']) > 40 || !preg_match('~^[A-Z0-9/.\- ]+$~', $d['enrolmentNo'])) $errors['enrolmentNo'] = 'Please enter the enrolment number as issued, e.g. TS/1234/2015.';
        if (!isset(AWARD_CATEGORIES[$d['category']])) $errors['category'] = 'Please choose an award category.';
        check_text($errors, 'statement', $d['statement'], 'a statement in support', true, 30, 3000);
    } else {
        // Guest registration: enrolment number optional.
        if ($d['enrolmentNo'] !== '' && (strlen($d['enrolmentNo']) > 40 || !preg_match('~^[A-Z0-9/.\- ]+$~', $d['enrolmentNo']))) {
            $errors['enrolmentNo'] = 'Please enter the enrolment number as issued, e.g. TS/1234/2015.';
        }
        $d['nomineeName'] = $d['category'] = $d['statement'] = '';
    }
    if (!$d['consent']) $errors['consent'] = 'Please confirm the information and your consent.';
}

if ($errors) respond(422, ['ok' => false, 'error' => 'Some fields need your attention.', 'errors' => $errors]);

/* -------------------------------------------------------- compose email */

if ($form === 'contact') {
    $subject = 'Website inquiry: ' . PRACTICE_AREAS[$d['practiceArea']] . ' (' . $d['name'] . ')';
    $title = 'New inquiry from the website';
    $replyTo = [$d['email'], $d['name']];
    $rows = [
        ['Name', $d['name']],
        ['Email', $d['email']],
        ['Phone', $d['phone']],
        ['Subject', PRACTICE_AREAS[$d['practiceArea']]],
        ['Message', $d['message']],
        ['Acknowledgement', 'Confirmed that no advocate-client relationship is created by submitting the form.'],
    ];
    $success = 'Thank you. Your inquiry has been sent to the chamber. Please note that this does not create an advocate-client relationship.';
} else {
    $nomination = $d['registrationType'] === 'nomination';
    $subject = $nomination
        ? 'Awards nomination: ' . AWARD_CATEGORIES[$d['category']] . ' (' . ($d['nomineeName'] ?: $d['fullName']) . ')'
        : 'Awards guest registration (' . $d['fullName'] . ')';
    $title = $nomination ? 'New award nomination' : 'New guest registration';
    $replyTo = [$d['email'], $d['fullName']];
    $rows = [
        ['Type', REGISTRATION_TYPES[$d['registrationType']]],
        ['Submitted by', $d['fullName']],
        ['Email', $d['email']],
        ['Phone', $d['phone']],
        ['Chamber / organisation', $d['organisation']],
    ];
    if ($nomination) {
        $rows[] = ['Nominee', $d['nomineeName'] ?: $d['fullName'] . ' (self-nomination)'];
        $rows[] = ['Enrolment No.', $d['enrolmentNo']];
        $rows[] = ['Category', AWARD_CATEGORIES[$d['category']]];
        $rows[] = ['Statement', $d['statement']];
    } else {
        $rows[] = ['Enrolment No.', $d['enrolmentNo']];
    }
    $rows[] = ['Consent', 'Confirmed accuracy and consent to processing.'];
    $success = $nomination
        ? 'Thank you. Your nomination has been received. The organising committee will contact you by email.'
        : 'Thank you. Your registration has been received. A confirmation will follow by email.';
}

$rows = array_values(array_filter($rows, function ($r) { return $r[1] !== ''; }));
$when = (new DateTime('now', new DateTimeZone('Asia/Kolkata')))->format('j M Y, g:i A');
$meta = "Submitted {$when} IST via the website form. Reply to this email to respond to the sender. Submitting the form does not create an advocate-client relationship.";

$text = $title . "\n" . str_repeat('=', strlen($title)) . "\n\n";
foreach ($rows as [$k, $v]) $text .= "{$k}:\n{$v}\n\n";
$text .= "--\n{$meta}\n";

$html = '<!DOCTYPE html><html><body style="margin:0;padding:24px;background:#FAF8F5"><div style="max-width:640px;margin:0 auto;background:#fff;border-top:4px solid #B49248;padding:28px">'
    . '<h1 style="margin:0 0 20px;font:600 22px/1.3 Georgia,serif;color:#0F1E36">' . h($title) . '</h1>'
    . '<table role="presentation" cellspacing="0" cellpadding="0" style="border-collapse:collapse;width:100%">';
foreach ($rows as [$k, $v]) {
    $html .= '<tr><th style="text-align:left;vertical-align:top;padding:8px 16px 8px 0;color:#7D6227;font:600 12px/1.4 Arial,sans-serif;letter-spacing:.08em;text-transform:uppercase;white-space:nowrap">' . h($k)
        . '</th><td style="padding:8px 0;font:15px/1.6 Arial,sans-serif;color:#23272E">' . nl2br(h($v)) . '</td></tr>';
}
$html .= '</table><p style="margin:24px 0 0;padding-top:16px;border-top:1px solid #eee;font:12px/1.5 Arial,sans-serif;color:#777">' . h($meta) . '</p></div></body></html>';

/* ------------------------------------------------------------ SMTP client */

final class SmtpMailer
{
    /** @var resource|null */
    private $sock = null;
    private array $cfg;

    public function __construct(array $cfg) { $this->cfg = $cfg; }

    public function send(string $to, string $subject, string $text, string $html, array $replyTo): void
    {
        $c = $this->cfg;
        if ($c['smtp_host'] === '' || $c['smtp_user'] === '' || $c['smtp_pass'] === '' || $c['mail_to'] === '') {
            throw new RuntimeException('SMTP is not configured (see mail-config.sample.php).');
        }
        $port = (int) $c['smtp_port'];
        $secure = $c['smtp_secure'] ?: ($port === 465 ? 'ssl' : 'tls');
        $ctx = stream_context_create(['ssl' => [
            'verify_peer' => (bool) $c['smtp_verify_peer'], 'verify_peer_name' => (bool) $c['smtp_verify_peer'],
            'peer_name' => $c['smtp_host'], 'SNI_enabled' => true, 'allow_self_signed' => !$c['smtp_verify_peer'],
        ]]);
        $remote = ($secure === 'ssl' ? 'ssl://' : 'tcp://') . $c['smtp_host'] . ':' . $port;
        $this->sock = @stream_socket_client($remote, $errno, $errstr, 15, STREAM_CLIENT_CONNECT, $ctx);
        if (!$this->sock) throw new RuntimeException("Could not connect to {$remote}: {$errstr} ({$errno})");
        stream_set_timeout($this->sock, 20);

        try {
            $this->expect([220]);
            $ehloHost = preg_replace('/[^A-Za-z0-9.\-]/', '', $_SERVER['SERVER_NAME'] ?? 'localhost') ?: 'localhost';
            $caps = $this->cmd("EHLO {$ehloHost}", [250]);
            if ($secure === 'tls') {
                if (stripos($caps, 'STARTTLS') === false) throw new RuntimeException('Server does not offer STARTTLS.');
                $this->cmd('STARTTLS', [220]);
                $method = STREAM_CRYPTO_METHOD_TLS_CLIENT;
                if (defined('STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT')) $method = STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT;
                if (defined('STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT')) $method |= STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT;
                if (!stream_socket_enable_crypto($this->sock, true, $method)) throw new RuntimeException('STARTTLS negotiation failed.');
                $this->cmd("EHLO {$ehloHost}", [250]);
            }
            $this->cmd('AUTH LOGIN', [334]);
            $this->cmd(base64_encode($c['smtp_user']), [334], true);
            $this->cmd(base64_encode($c['smtp_pass']), [235], true);
            $this->cmd('MAIL FROM:<' . self::addr($c['mail_from']) . '>', [250]);
            $this->cmd('RCPT TO:<' . self::addr($to) . '>', [250, 251]);
            $this->cmd('DATA', [354]);
            $message = $this->build($to, $subject, $text, $html, $replyTo);
            // Dot-stuffing: lines beginning with "." get an extra "."
            $message = preg_replace('/^\./m', '..', $message);
            fwrite($this->sock, $message . "\r\n.\r\n");
            $this->expect([250]);
            $this->cmd('QUIT', [221]);
        } finally {
            if (is_resource($this->sock)) fclose($this->sock);
        }
    }

    private static function addr(string $email): string
    {
        $email = trim(str_replace(["\r", "\n", '<', '>'], '', $email));
        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) throw new RuntimeException('Invalid email address in configuration.');
        return $email;
    }

    private static function encodeHeader(string $s): string
    {
        $s = str_replace(["\r", "\n"], ' ', $s);
        return preg_match('/[^\x20-\x7E]/', $s) ? '=?UTF-8?B?' . base64_encode($s) . '?=' : $s;
    }

    private static function mailbox(string $email, string $name): string
    {
        $name = trim(str_replace(["\r", "\n", '"'], ' ', $name));
        if ($name === '') return '<' . self::addr($email) . '>';
        $encoded = preg_match('/[^\x20-\x7E]/', $name) ? '=?UTF-8?B?' . base64_encode($name) . '?=' : '"' . $name . '"';
        return $encoded . ' <' . self::addr($email) . '>';
    }

    private function build(string $to, string $subject, string $text, string $html, array $replyTo): string
    {
        $c = $this->cfg;
        $boundary = 'b' . bin2hex(random_bytes(12));
        $domain = substr(strrchr(self::addr($c['mail_from']), '@'), 1);
        $headers = [
            'Date: ' . date('r'),
            'From: ' . self::mailbox($c['mail_from'], $c['mail_from_name']),
            'To: <' . self::addr($to) . '>',
            'Reply-To: ' . self::mailbox($replyTo[0], $replyTo[1]),
            'Subject: ' . self::encodeHeader(mb_substr_safe($subject, 150)),
            'Message-ID: <' . bin2hex(random_bytes(16)) . '@' . $domain . '>',
            'MIME-Version: 1.0',
            'X-Form-Source: chamber-website',
            'Content-Type: multipart/alternative; boundary="' . $boundary . '"',
        ];
        $part = function (string $type, string $body) use ($boundary): string {
            return "--{$boundary}\r\nContent-Type: {$type}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n"
                . rtrim(chunk_split(base64_encode($body), 76, "\r\n")) . "\r\n";
        };
        return implode("\r\n", $headers) . "\r\n\r\n"
            . $part('text/plain', str_replace("\n", "\r\n", $text))
            . $part('text/html', $html)
            . "--{$boundary}--";
    }

    private function cmd(string $line, array $codes, bool $secret = false): string
    {
        fwrite($this->sock, $line . "\r\n");
        return $this->expect($codes, $secret ? '[credentials]' : $line);
    }

    private function expect(array $codes, string $after = 'connect'): string
    {
        $data = '';
        while (($line = fgets($this->sock, 1024)) !== false) {
            $data .= $line;
            if (strlen($line) < 4 || $line[3] === ' ') break; // last line of a (multi-line) reply
        }
        $code = (int) substr($data, 0, 3);
        if (!in_array($code, $codes, true)) {
            throw new RuntimeException("SMTP error after {$after}: " . trim($data ?: 'no response (timeout)'));
        }
        return $data;
    }
}

function mb_substr_safe(string $s, int $n): string
{
    return function_exists('mb_substr') ? mb_substr($s, 0, $n, 'UTF-8') : substr($s, 0, $n);
}

/* ------------------------------------------------------------------- send */

try {
    $recipient = ($form === 'award' && !empty($config['mail_to_awards'])) ? $config['mail_to_awards'] : $config['mail_to'];
    (new SmtpMailer($config))->send($recipient, $subject, $text, $html, $replyTo);
    respond(200, ['ok' => true, 'message' => $success]);
} catch (Throwable $e) {
    error_log('[chamber-form] mail failed: ' . $e->getMessage());
    respond(502, ['ok' => false, 'error' => 'The message could not be sent right now. Please try again later.']);
}
