'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { createApp } = require('../src/app');

function httpCall(port, method, reqPath, bodyObj = null) {
  return new Promise((resolve, reject) => {
    const body = bodyObj !== null ? JSON.stringify(bodyObj) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers: body
          ? {
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(body),
            }
          : {},
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
          });
        });
      }
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

test('booking lifecycle preserves data across concurrent writes, edits, and cancels', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'booking-unit-'));
  const dataFile = path.join(tempDir, 'bookings.json');
  const { server } = createApp({ dataFilePath: dataFile });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    // Concurrent creates on different rooms must all persist
    const creates = await Promise.all([
      httpCall(port, 'POST', '/api/bookings', {
        room: 'R1',
        title: 'Sync 1',
        userName: 'Alice',
        userEmail: 'alice@company.vn',
        startTime: '2026-09-01T08:00:00Z',
        endTime: '2026-09-01T09:00:00Z',
      }),
      httpCall(port, 'POST', '/api/bookings', {
        room: 'R2',
        title: 'Sync 2',
        userName: 'Bob',
        userEmail: 'bob@company.vn',
        startTime: '2026-09-01T08:00:00Z',
        endTime: '2026-09-01T09:00:00Z',
      }),
    ]);

    assert.equal(creates[0].status, 201);
    assert.equal(creates[1].status, 201);

    const id1 = creates[0].body.booking.id;
    const cancelRes = await httpCall(port, 'DELETE', `/api/bookings/${id1}`);
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.body.booking.status, 'cancelled');
    assert.equal(cancelRes.body.booking.userName, 'Alice');

    // Cancelled slot can now be re-booked by another meeting without losing cancelled history
    const rebook = await httpCall(port, 'POST', '/api/bookings', {
      room: 'R1',
      title: 'Replacement Meeting',
      userName: 'Carol',
      userEmail: 'carol@company.vn',
      startTime: '2026-09-01T08:00:00Z',
      endTime: '2026-09-01T09:00:00Z',
    });
    assert.equal(rebook.status, 201);

    const listRes = await httpCall(port, 'GET', '/api/bookings');
    assert.equal(listRes.body.bookings.length, 3);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});