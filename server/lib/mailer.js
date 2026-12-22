const DEFAULT_APP_URL = 'http://localhost:3001';
const RESEND_API_URL = 'https://api.resend.com/emails';

function publicAppUrl(path = '/') {
  const base = process.env.PUBLIC_APP_URL || DEFAULT_APP_URL;
  return new URL(path, base.endsWith('/') ? base : `${base}/`).toString();
}

function isEmailConfigured() {
  return Boolean(process.env.RESEND_API_KEY);
}

function fromAddress() {
  return process.env.RESEND_FROM || 'Pickleball Manager <onboarding@resend.dev>';
}

async function sendEmail({ to, subject, html, text }) {
  if (!isEmailConfigured()) {
    console.log('[email disabled] RESEND_API_KEY is not set; email was not sent.');
    console.log(`[email disabled] To: ${to}`);
    console.log(`[email disabled] Subject: ${subject}`);
    if (text) console.log('[email disabled] Body omitted to avoid logging reset or verification links.');
    return { skipped: true };
  }

  const response = await fetch(RESEND_API_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: fromAddress(),
      to: [to],
      subject,
      html,
      text,
    }),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = payload?.message || payload?.error || 'Resend email request failed.';
    throw new Error(message);
  }
  return payload;
}

module.exports = { publicAppUrl, sendEmail, isEmailConfigured };
