const GEMINI_ORIGIN = 'https://generativelanguage.googleapis.com';
const ALLOWED_PATH_RE = /^(?:v1(?:beta)?\/models(?:\/[a-zA-Z0-9._:-]+)?|v1beta\/openai\/models)$/;

/**
 * Vercel Serverless Proxy (US region iad1) for Google Gemini REST API.
 * Forwards /v1beta/* and /v1/* requests to generativelanguage.googleapis.com
 * so Singapore/EU Render containers avoid geo-location HTTP 400 blocks.
 */
module.exports = async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  const rawPath = String(url.searchParams.get('__path') || '').replace(/^\/+/, '');

  if (rawPath === '') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(
      JSON.stringify({
        ok: true,
        service: 'gemini-us-proxy',
        region: process.env.VERCEL_REGION || 'unknown',
      })
    );
    return;
  }

  if (!ALLOWED_PATH_RE.test(rawPath)) {
    res.statusCode = 403;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: { message: 'Blocked proxy path.' } }));
    return;
  }

  const expectedSecret = String(process.env.PROXY_SECRET || '').trim();
  if (expectedSecret !== '') {
    const provided = String(req.headers['x-proxy-secret'] || '').trim();
    if (provided !== expectedSecret) {
      res.statusCode = 401;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: { message: 'Unauthorized proxy request.' } }));
      return;
    }
  }

  const upstreamUrl = new URL(`${GEMINI_ORIGIN}/${rawPath}`);
  url.searchParams.forEach((value, key) => {
    if (key !== '__path') {
      upstreamUrl.searchParams.append(key, value);
    }
  });

  const forwardHeaders = {};
  if (req.headers['content-type']) {
    forwardHeaders['content-type'] = req.headers['content-type'];
  }
  if (req.headers['x-goog-api-key']) {
    forwardHeaders['x-goog-api-key'] = req.headers['x-goog-api-key'];
  }
  if (req.headers['authorization']) {
    forwardHeaders['authorization'] = req.headers['authorization'];
  }

  let body;
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    if (typeof req.body === 'string' || Buffer.isBuffer(req.body)) {
      body = req.body;
    } else if (req.body && typeof req.body === 'object') {
      body = JSON.stringify(req.body);
      if (!forwardHeaders['content-type']) {
        forwardHeaders['content-type'] = 'application/json';
      }
    } else {
      const chunks = [];
      for await (const chunk of req) {
        chunks.push(chunk);
      }
      if (chunks.length > 0) {
        body = Buffer.concat(chunks);
      }
    }
  }

  try {
    const upstreamRes = await fetch(upstreamUrl.toString(), {
      method,
      headers: forwardHeaders,
      body,
    });
    const text = await upstreamRes.text();
    const contentType = upstreamRes.headers.get('content-type');

    res.statusCode = upstreamRes.status;
    if (contentType) {
      res.setHeader('Content-Type', contentType);
    }
    res.end(text);
  } catch (err) {
    res.statusCode = 502;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(
      JSON.stringify({
        error: {
          message: 'Upstream Gemini request failed: ' + (err && err.message ? err.message : 'Unknown error'),
        },
      })
    );
  }
};
