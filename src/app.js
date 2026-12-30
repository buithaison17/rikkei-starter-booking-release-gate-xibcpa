'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { BookingStore, StoreError } = require('./store');
const {
  ValidationError,
  assertPlainObject,
  validateCreateBooking,
  validateUpdateBooking,
} = require('./validation');

const DEFAULT_MAX_BODY_BYTES = 16 * 1024; // 16 KB

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

class PayloadTooLargeError extends Error {
  constructor(maxBytes) {
    super(`Request body exceeds maximum allowed size of ${maxBytes} bytes`);
    this.name = 'PayloadTooLargeError';
    this.statusCode = 413;
  }
}

class BadJsonError extends Error {
  constructor(message = 'Malformed JSON payload') {
    super(message);
    this.name = 'BadJsonError';
    this.statusCode = 400;
  }
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  if (res.writableEnded) return;
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function readJsonBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const rawContentLength = req.headers['content-length'];
    if (rawContentLength !== undefined) {
      const declared = Number(rawContentLength);
      if (Number.isFinite(declared) && declared > maxBytes) {
        req.pause();
        reject(new PayloadTooLargeError(maxBytes));
        return;
      }
    }

    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    req.on('data', (chunk) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        settled = true;
        req.pause();
        reject(new PayloadTooLargeError(maxBytes));
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(text);
        resolve(parsed);
      } catch (_err) {
        reject(new BadJsonError('Invalid JSON syntax in request body'));
      }
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(new BadJsonError(`Request stream error: ${err.message}`));
    });
  });
}

function serveStatic(res, publicDir, urlPathname) {
  const safeRelative = urlPathname === '/' ? 'index.html' : urlPathname.replace(/^\/+/, '');
  const resolved = path.resolve(publicDir, safeRelative);
  if (!resolved.startsWith(path.resolve(publicDir) + path.sep)) {
    sendJson(res, 403, { error: 'Forbidden path' });
    return;
  }
  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    sendJson(res, 404, { error: 'Not found' });
    return;
  }
  const ext = path.extname(resolved);
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const content = fs.readFileSync(resolved);
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': content.length,
  });
  res.end(content);
}

function createApp({
  dataFilePath = path.join(process.cwd(), 'data', 'bookings.json'),
  publicDir = path.join(__dirname, '..', 'public'),
  maxBodyBytes = DEFAULT_MAX_BODY_BYTES,
} = {}) {
  const store = new BookingStore(dataFilePath);

  const server = http.createServer(async (req, res) => {
    try {
      const parsedUrl = new URL(req.url || '/', 'http://localhost');
      const pathname = parsedUrl.pathname;
      const method = (req.method || 'GET').toUpperCase();

      if (method === 'GET' && pathname === '/health') {
        sendJson(res, 200, {
          status: 'ok',
          utcNow: new Date().toISOString(),
          maxBodyBytes,
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/bookings') {
        const statusFilter = parsedUrl.searchParams.get('status') || undefined;
        if (statusFilter && !['confirmed', 'cancelled'].includes(statusFilter)) {
          sendJson(res, 400, { error: 'status query must be "confirmed" or "cancelled"' });
          return;
        }
        const bookings = await store.list({ status: statusFilter });
        sendJson(res, 200, { bookings });
        return;
      }

      const bookingIdMatch = /^\/api\/bookings\/([^/]+)$/.exec(pathname);
      const cancelMatch = /^\/api\/bookings\/([^/]+)\/cancel$/.exec(pathname);

      if (method === 'GET' && bookingIdMatch) {
        const booking = await store.getById(decodeURIComponent(bookingIdMatch[1]));
        if (!booking) {
          sendJson(res, 404, { error: 'Booking not found' });
          return;
        }
        sendJson(res, 200, { booking });
        return;
      }

      if (method === 'POST' && pathname === '/api/bookings') {
        const rawBody = await readJsonBody(req, maxBodyBytes);
        const validated = validateCreateBooking(rawBody);
        const booking = await store.create(validated);
        sendJson(res, 201, { booking });
        return;
      }

      if ((method === 'PATCH' || method === 'PUT') && bookingIdMatch) {
        const id = decodeURIComponent(bookingIdMatch[1]);
        const rawBody = await readJsonBody(req, maxBodyBytes);
        const patch = validateUpdateBooking(rawBody);
        const booking = await store.update(id, patch);
        sendJson(res, 200, { booking });
        return;
      }

      if ((method === 'POST' && cancelMatch) || (method === 'DELETE' && bookingIdMatch)) {
        const id = decodeURIComponent((cancelMatch || bookingIdMatch)[1]);
        let reason = '';
        if (method === 'POST') {
          const rawBody = await readJsonBody(req, maxBodyBytes);
          assertPlainObject(rawBody, 'Cancel payload');
          if (rawBody.reason !== undefined && typeof rawBody.reason !== 'string') {
            throw new ValidationError('reason must be a string', 400);
          }
          reason = rawBody.reason || '';
        }
        const booking = await store.cancel(id, reason);
        sendJson(res, 200, { booking, dataPreserved: true });
        return;
      }

      if (method === 'GET' && !pathname.startsWith('/api/')) {
        serveStatic(res, publicDir, pathname);
        return;
      }

      sendJson(res, 404, { error: `Route not found: ${method} ${pathname}` });
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        sendJson(res, 413, { error: err.message }, { Connection: 'close' });
        req.destroy();
        return;
      }
      if (err instanceof BadJsonError || err instanceof ValidationError || err instanceof StoreError) {
        sendJson(res, err.statusCode, { error: err.message });
        return;
      }
      sendJson(res, 500, { error: 'Internal server error' });
    }
  });

  return { server, store };
}

module.exports = {
  createApp,
  DEFAULT_MAX_BODY_BYTES,
};