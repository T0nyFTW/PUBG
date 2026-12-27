/**
 * Vercel Function: forwards user suggestions from the Matches tab
 * to the Google Apps Script Web App backing the Suggestions Google Sheet.
 */
export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: false, error: 'Invalid JSON body.' }, { status: 400 });
  }

  const name = String(body?.name ?? '').trim().slice(0, 80);
  const message = String(body?.message ?? '').trim().slice(0, 1500);

  if (!name) {
    return Response.json({ ok: false, error: 'Please enter your name.' }, { status: 400 });
  }
  if (message.length < 3) {
    return Response.json({ ok: false, error: 'Please enter a suggestion message (at least 3 characters).' }, { status: 400 });
  }

  const scriptUrl = String(process.env.GOOGLE_APPS_SCRIPT_URL || '').trim();
  if (!scriptUrl) {
    console.error('suggestions: GOOGLE_APPS_SCRIPT_URL env var is not configured.');
    return Response.json(
      { ok: false, error: 'Suggestions sheet endpoint is not configured on the server yet.' },
      { status: 503 }
    );
  }

  try {
    const upstream = await fetch(scriptUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        message,
        timestamp: new Date().toISOString(),
        source: 'pubg-zone-studio'
      }),
      redirect: 'follow'
    });

    const rawText = await upstream.text();
    let parsed = null;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = null;
    }

    if (!upstream.ok || (parsed && parsed.ok === false)) {
      console.error('suggestions: upstream Apps Script error', upstream.status, rawText.slice(0, 300));
      return Response.json(
        { ok: false, error: parsed?.error || `Sheet service returned HTTP ${upstream.status}.` },
        { status: 502 }
      );
    }

    return Response.json({ ok: true }, { status: 200 });
  } catch (err) {
    console.error('suggestions: failed to forward request', err);
    return Response.json(
      { ok: false, error: 'Unable to reach the Google Sheet service right now.' },
      { status: 502 }
    );
  }
}

export async function GET() {
  return Response.json({ ok: false, error: 'Method Not Allowed' }, { status: 405 });
}
