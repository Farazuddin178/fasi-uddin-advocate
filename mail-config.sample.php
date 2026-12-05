<?php
/**
 * SMTP settings for send-mail.php (PHP / cPanel hosting).
 *
 * 1. Copy this file to mail-config.php.
 * 2. Upload it ONE LEVEL ABOVE public_html (e.g. /home/youruser/mail-config.php),
 *    so it can never be downloaded from the web. send-mail.php looks there first,
 *    then next to itself as a fallback.
 * 3. Never commit mail-config.php to Git.
 */
return [
    'smtp_host'         => 'mail.yourdomain.com',
    'smtp_port'         => 465,              // 465 = implicit TLS ('ssl'); 587 = STARTTLS ('tls')
    'smtp_secure'       => 'ssl',            // 'ssl', 'tls' or '' (auto from port)
    'smtp_user'         => 'chamber@yourdomain.com',
    'smtp_pass'         => 'change-me',
    'mail_to'           => 'chamber@yourdomain.com',   // inbox that receives submissions
    'mail_to_awards'    => 'advocateexcellenceawards@gmail.com', // awards guest registrations (optional)
    'mail_from'         => 'chamber@yourdomain.com',   // usually must equal smtp_user
    'mail_from_name'    => 'Chamber Website',

    // Only if the pages are served from a different origin than this script:
    'allowed_origins'   => ['https://fasiuddinadvocate.com', 'https://www.fasiuddinadvocate.com'],

    'rate_limit_max'    => 5,                // submissions per IP per window
    'rate_limit_window' => 15 * 60,          // seconds
    'min_fill_ms'       => 3000,             // faster submissions are treated as bots
    'rate_limit_dir'    => '',               // '' = system temp dir; or e.g. '/home/youruser/tmp/form-rl'

    // Leave true. Set false only if your host's mail certificate does not match smtp_host
    // (common on shared servers; better: use the server hostname shown in cPanel > Email Accounts > Connect Devices).
    'smtp_verify_peer'  => true,
];
