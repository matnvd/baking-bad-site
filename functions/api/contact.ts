// Cloudflare Pages Function: POST /api/contact
// Emails the Join page's two forms (feedback, and club collab requests) to
// the club inbox through Resend. Nothing is stored.
//
// Needs the secret RESEND_API_KEY (README → "Contact forms"). Without it, or
// if sending fails, the page offers a prefilled email instead.

import { site } from '../../src/data/site';

interface Env {
  RESEND_API_KEY?: string;
  /** Sender, once a domain is verified in Resend. The default can only email the Resend account's own address. */
  CONTACT_FROM?: string;
}

const MAX_BYTES = 20_000;
const PER_WINDOW = 5; // messages per visitor…
const WINDOW_S = 600; // …per 10 minutes
const EMAIL = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

type Field = { key: string; label: string; max: number; required?: boolean };
const FORMS: Record<string, Field[]> = {
  feedback: [
    { key: 'topic', label: 'About', max: 40, required: true },
    { key: 'name', label: 'Name', max: 100 },
    { key: 'email', label: 'Email', max: 200 },
    { key: 'message', label: 'Message', max: 4000, required: true },
  ],
  collab: [
    { key: 'club', label: 'Club', max: 120, required: true },
    { key: 'name', label: 'Contact', max: 100, required: true },
    { key: 'email', label: 'Email', max: 200, required: true },
    { key: 'bake', label: 'Dessert idea', max: 200 },
    { key: 'when', label: 'When', max: 200 },
    { key: 'message', label: 'Anything else', max: 4000 },
  ],
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const url = new URL(request.url);
  const wantsJson = request.headers.get('accept')?.includes('application/json') ?? false;
  const reply = (status: number, error?: string) => {
    if (wantsJson) return Response.json({ ok: !error, error }, { status, headers: { 'cache-control': 'no-store' } });
    // JavaScript off: back to the page, which shows the matching message.
    return new Response(null, { status: 303, headers: { location: error ? '/join/#not-sent' : '/join/#sent' } });
  };

  if (request.headers.get('origin') !== url.origin) return reply(403, 'origin');
  const body = await request.arrayBuffer();
  if (body.byteLength > MAX_BYTES) return reply(413, 'invalid');

  let data: FormData;
  try {
    data = await new Response(body, { headers: { 'content-type': request.headers.get('content-type') ?? '' } }).formData();
  } catch {
    return reply(400, 'invalid');
  }
  const get = (key: string) => {
    const v = data.get(key);
    return typeof v === 'string' ? v.trim() : '';
  };

  if (get('website')) return reply(200); // hidden field only bots fill in

  const kind = get('kind');
  const fields = Object.hasOwn(FORMS, kind) ? FORMS[kind] : undefined;
  if (!fields) return reply(400, 'invalid');
  for (const f of fields) {
    const v = get(f.key);
    if ((f.required && !v) || v.length > f.max) return reply(400, 'invalid');
  }
  const email = get('email');
  if (email && !EMAIL.test(email)) return reply(400, 'invalid');

  if (!env.RESEND_API_KEY) return reply(503, 'unavailable');

  // Light per-visitor limit (kept in Cloudflare's local cache, not a database).
  const ip = request.headers.get('cf-connecting-ip') ?? 'unknown';
  const limitKey = new Request(new URL(`/__contact-limit/${encodeURIComponent(ip)}`, url));
  const used = Number((await (await caches.default.match(limitKey))?.text()) ?? 0);
  if (used >= PER_WINDOW) return reply(429, 'limit');
  waitUntil(caches.default.put(limitKey, new Response(String(used + 1), { headers: { 'cache-control': `max-age=${WINDOW_S}` } })));

  const oneLine = (s: string) => s.replace(/\s+/g, ' ');
  const subject = kind === 'collab' ? `Collab request: ${oneLine(get('club'))}` : `Website feedback: ${oneLine(get('topic'))}`;
  const text = fields
    .filter((f) => get(f.key))
    .map((f) => (f.key === 'message' ? `\n${f.label}:\n${get(f.key)}` : `${f.label}: ${oneLine(get(f.key))}`))
    .join('\n');

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: env.CONTACT_FROM || 'Baking Bad website <onboarding@resend.dev>',
        to: [site.email],
        subject,
        text: `${text}\n\n— Sent from the form at ${url.origin}/join/`,
        ...(email && { reply_to: email }),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.error('Resend refused the email:', res.status, await res.text());
      return reply(502, 'unavailable');
    }
  } catch (err) {
    console.error('Could not reach Resend:', err);
    return reply(502, 'unavailable');
  }
  return reply(200);
};
