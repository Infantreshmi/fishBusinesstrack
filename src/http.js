export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store',
  });
  res.end(data);
}

/** Maps any thrown error to a JSON response. SQLite constraint errors become friendly messages. */
export function sendError(res, err) {
  if (res.headersSent) {
    res.end();
    return;
  }
  let status = err.status ?? 500;
  let message = err.status ? err.message : 'Something went wrong. Please try again.';
  const text = String(err.message ?? '');
  if (!err.status) {
    if (text.includes('UNIQUE constraint failed')) {
      status = 409;
      message = 'This record already exists.';
    } else if (text.includes('FOREIGN KEY constraint failed')) {
      status = 409;
      message = 'A linked record is missing, or this record is still in use by other records.';
    } else if (text.includes('CHECK constraint failed')) {
      status = 400;
      message = 'One of the values is outside the allowed range.';
    } else {
      console.error(err);
    }
  }
  sendJson(res, status, { error: message });
}

export function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'] ?? 0);
    if (declared > maxBytes) {
      reject(new HttpError(413, 'File or request is too large'));
      req.resume();
      return;
    }
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new HttpError(413, 'File or request is too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export async function readJson(req, maxBytes = 1024 * 1024) {
  const buf = await readBody(req, maxBytes);
  if (buf.length === 0) return {};
  let parsed;
  try {
    parsed = JSON.parse(buf.toString('utf8'));
  } catch {
    throw new HttpError(400, 'Request body must be valid JSON');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpError(400, 'Request body must be a JSON object');
  }
  return parsed;
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    if (key) out[key] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}
