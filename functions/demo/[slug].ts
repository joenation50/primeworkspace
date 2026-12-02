interface KVNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

interface Env {
  DEMOS?: KVNamespace;
}

interface EventContext {
  env: Env;
  params: { slug?: string };
}

function expiredHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow" />
  <title>Preview Expired — PrimeWeb Designs</title>
  <style>
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 1.5rem;
      background: #0F172A;
      color: #F8FAFC;
      font-family: system-ui, -apple-system, sans-serif;
    }
    .card {
      max-width: 440px;
      width: 100%;
      padding: 2rem;
      border-radius: 20px;
      background: #1E293B;
      border: 1px solid rgba(255,255,255,0.1);
      text-align: center;
    }
    h1 { font-size: 1.5rem; margin: 0 0 0.75rem; }
    p { color: #94A3B8; line-height: 1.6; margin: 0; }
  </style>
</head>
<body>
  <div class="card">
    <h1>This preview has expired.</h1>
    <p>Demo previews from PrimeWeb Designs stay live for 14 days. Ask Joseph for a fresh preview link.</p>
  </div>
</body>
</html>`;
}

export async function onRequestGet(context: EventContext): Promise<Response> {
  const slug = context.params.slug;
  if (!slug || !context.env.DEMOS) {
    return new Response(expiredHtml(), {
      status: 404,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'X-Robots-Tag': 'noindex, nofollow',
      },
    });
  }

  const raw = await context.env.DEMOS.get(`demo:${slug}`);
  if (!raw) {
    return new Response(expiredHtml(), {
      status: 404,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'X-Robots-Tag': 'noindex, nofollow',
      },
    });
  }

  try {
    const payload = JSON.parse(raw) as { html?: string };
    return new Response(payload.html || expiredHtml(), {
      status: payload.html ? 200 : 404,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'X-Robots-Tag': 'noindex, nofollow',
        'Cache-Control': 'public, max-age=300',
      },
    });
  } catch {
    return new Response(expiredHtml(), {
      status: 404,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'X-Robots-Tag': 'noindex, nofollow',
      },
    });
  }
}
