'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');
const { createApp } = require('../src/app');

function sendRawHttp(port, { method, reqPath, headers = {}, body = null, chunked = false }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed = null;
          try {
            parsed = JSON.parse(text);
          } catch (_e) {
            parsed = text;
          }
          resolve({ status: res.statusCode, body: parsed });
        });
      }
    );

    req.on('error', (err) => {
      // If server closed socket cleanly after sending 413, do not hide genuine connection errors
      reject(err);
    });

    if (body !== null) {
      if (chunked) {
        const buf = Buffer.from(body);
        const step = 4096;
        for (let i = 0; i < buf.length; i += step) {
          req.write(buf.subarray(i, i + step));
        }
        req.end();
      } else {
        req.end(body);
      }
    } else {
      req.end();
    }
  });
}

async function runGate1MalformedAndCorrupt(tempDir) {
  const dataFile = path.join(tempDir, 'gate1-bookings.json');
  fs.writeFileSync(dataFile, '{corrupt-json-on-disk!!!', 'utf8');

  const { server } = createApp({ dataFilePath: dataFile, maxBodyBytes: 16 * 1024 });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    // 1a. Server still boots & lists empty cleanly even when initial disk file was corrupt
    const listRes = await sendRawHttp(port, { method: 'GET', reqPath: '/api/bookings' });
    assert.strictEqual(listRes.status, 200);
    assert.deepStrictEqual(listRes.body.bookings, []);

    // 1b. Broken JSON body
    const badJson = await sendRawHttp(port, {
      method: 'POST',
      reqPath: '/api/bookings',
      headers: { 'Content-Type': 'application/json' },
      body: '{"room": "A1", "title": ',
    });
    assert.strictEqual(badJson.status, 400);

    // 1c. Wrong payload type (array instead of object) & prototype pollution attempt
    const arrayPayload = await sendRawHttp(port, {
      method: 'POST',
      reqPath: '/api/bookings',
      headers: { 'Content-Type': 'application/json' },
      body: '[1, 2, 3]',
    });
    assert.strictEqual(arrayPayload.status, 400);

    const protoPayload = await sendRawHttp(port, {
      method: 'POST',
      reqPath: '/api/bookings',
      headers: { 'Content-Type': 'application/json' },
      body: '{"__proto__":{"polluted":true},"room":"A1"}',
    });
    assert.strictEqual(protoPayload.status, 400);
    assert.strictEqual(({}).polluted, undefined);

    // 1d. Server remains alive and serves healthy requests after malformed hits
    const health = await sendRawHttp(port, { method: 'GET', reqPath: '/health' });
    assert.strictEqual(health.status, 200);
    assert.strictEqual(health.body.status, 'ok');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function runGate2OversizedPayload(tempDir) {
  const dataFile = path.join(tempDir, 'gate2-bookings.json');
  const maxBodyBytes = 8 * 1024;
  const { server } = createApp({ dataFilePath: dataFile, maxBodyBytes });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const hugeNotes = 'X'.repeat(maxBodyBytes + 4096);
    const oversizedJson = JSON.stringify({
      room: 'Room A',
      title: 'Oversized test',
      userName: 'Tester',
      userEmail: 'tester@company.vn',
      startTime: '2026-07-01T09:00:00Z',
      endTime: '2026-07-01T10:00:00Z',
      notes: hugeNotes,
    });

    // 2a. With Content-Length header
    const resWithLength = await sendRawHttp(port, {
      method: 'POST',
      reqPath: '/api/bookings',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(oversizedJson),
      },
      body: oversizedJson,
    });
    assert.strictEqual(resWithLength.status, 413);

    // 2b. Streamed chunked payload without Content-Length
    const resChunked = await sendRawHttp(port, {
      method: 'POST',
      reqPath: '/api/bookings',
      headers: {
        'Content-Type': 'application/json',
        'Transfer-Encoding': 'chunked',
      },
      body: oversizedJson,
      chunked: true,
    });
    assert.strictEqual(resChunked.status, 413);

    // 2c. Confirm server still accepts valid payload after rejections
    const validRes = await sendRawHttp(port, {
      method: 'POST',
      reqPath: '/api/bookings',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        room: 'Room A',
        title: 'Normal size',
        userName: 'Tester',
        userEmail: 'tester@company.vn',
        startTime: '2026-07-01T09:00:00Z',
        endTime: '2026-07-01T10:00:00Z',
      }),
    });
    assert.strictEqual(validRes.status, 201);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function runGate3TimezoneIndependence(tempDir) {
  const workerPath = path.join(__dirname, 'tz-worker.js');
  const timezones = ['UTC', 'Asia/Ho_Chi_Minh', 'America/New_York'];
  const results = [];

  for (let i = 0; i < timezones.length; i += 1) {
    const tz = timezones[i];
    const dataFile = path.join(tempDir, `gate3-tz-${i}.json`);
    const stdout = execFileSync(process.execPath, [workerPath], {
      env: {
        ...process.env,
        TZ: tz,
        TZ_TEST_DATA_FILE: dataFile,
      },
      encoding: 'utf8',
    });
    const parsed = JSON.parse(stdout);
    assert.strictEqual(parsed.createStatus, 201, `Create failed in TZ=${tz}`);
    assert.strictEqual(parsed.overlapStatus, 409, `Overlap not detected in TZ=${tz}`);
    assert.strictEqual(parsed.naiveRejectedStatus, 400, `Naive timestamp not rejected in TZ=${tz}`);
    assert.strictEqual(parsed.bookingDate, '2026-06-16', `Wrong UTC bookingDate in TZ=${tz}`);
    assert.strictEqual(parsed.durationMinutes, 210, `Wrong duration in TZ=${tz}`);

    const { tzEnv: _ignored, ...comparable } = parsed;
    results.push(comparable);
  }

  for (let i = 1; i < results.length; i += 1) {
    assert.deepStrictEqual(
      results[i],
      results[0],
      `Timezone output mismatch between ${timezones[0]} and ${timezones[i]}`
    );
  }
}

async function runGate4NoDataLossOnCancelOrEdit(tempDir) {
  const dataFile = path.join(tempDir, 'gate4-bookings.json');
  const { server } = createApp({ dataFilePath: dataFile });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    // Create two bookings
    const b1Res = await sendRawHttp(port, {
      method: 'POST',
      reqPath: '/api/bookings',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        room: 'Phòng A1',
        title: 'Họp đầu tuần',
        userName: 'An',
        userEmail: 'an@company.vn',
        startTime: '2026-08-10T02:00:00Z',
        endTime: '2026-08-10T03:00:00Z',
        notes: 'Cần máy chiếu',
      }),
    });
    assert.strictEqual(b1Res.status, 201);
    const b1 = b1Res.body.booking;

    const b2Res = await sendRawHttp(port, {
      method: 'POST',
      reqPath: '/api/bookings',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        room: 'Phòng B2',
        title: 'Họp thiết kế',
        userName: 'Bình',
        userEmail: 'binh@company.vn',
        startTime: '2026-08-10T04:00:00Z',
        endTime: '2026-08-10T05:00:00Z',
        notes: 'Bảng trắng',
      }),
    });
    assert.strictEqual(b2Res.status, 201);
    const b2 = b2Res.body.booking;

    // 4a. Partial edit on b1 must keep untouched fields (notes, userName, userEmail, createdAt) and b2
    const editRes = await sendRawHttp(port, {
      method: 'PATCH',
      reqPath: `/api/bookings/${b1.id}`,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Họp đầu tuần (Đã cập nhật)' }),
    });
    assert.strictEqual(editRes.status, 200);
    assert.strictEqual(editRes.body.booking.title, 'Họp đầu tuần (Đã cập nhật)');
    assert.strictEqual(editRes.body.booking.notes, 'Cần máy chiếu');
    assert.strictEqual(editRes.body.booking.userEmail, 'an@company.vn');
    assert.strictEqual(editRes.body.booking.createdAt, b1.createdAt);

    // 4b. Invalid edit (endTime before startTime) must fail with 400 and leave b1 untouched
    const badEditRes = await sendRawHttp(port, {
      method: 'PATCH',
      reqPath: `/api/bookings/${b1.id}`,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endTime: '2026-08-10T01:00:00Z' }),
    });
    assert.strictEqual(badEditRes.status, 400);

    const verifyAfterBadEdit = await sendRawHttp(port, {
      method: 'GET',
      reqPath: `/api/bookings/${b1.id}`,
    });
    assert.strictEqual(verifyAfterBadEdit.body.booking.endTime, b1.endTime);

    // 4c. Cancel b2 must NOT delete user data — must retain record & fields with status='cancelled'
    const cancelRes = await sendRawHttp(port, {
      method: 'POST',
      reqPath: `/api/bookings/${b2.id}/cancel`,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Dời sang tuần sau' }),
    });
    assert.strictEqual(cancelRes.status, 200);
    assert.strictEqual(cancelRes.body.booking.status, 'cancelled');
    assert.strictEqual(cancelRes.body.booking.notes, 'Bảng trắng');
    assert.strictEqual(cancelRes.body.booking.userEmail, 'binh@company.vn');
    assert.ok(cancelRes.body.booking.cancelledAt);

    // 4d. List all bookings must still contain both b1 and b2
    const allRes = await sendRawHttp(port, { method: 'GET', reqPath: '/api/bookings' });
    assert.strictEqual(allRes.status, 200);
    assert.strictEqual(allRes.body.bookings.length, 2);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function main() {
  const realDataFile = path.resolve(__dirname, '..', 'data', 'bookings.json');
  const hadRealDataBefore = fs.existsSync(realDataFile);
  const realDataSnapshot = hadRealDataBefore ? fs.readFileSync(realDataFile, 'utf8') : null;

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'booking-release-gate-'));

  const checks = [
    {
      id: 'GATE-01',
      name: 'Server survives malformed JSON, wrong types, and corrupt storage',
      fn: () => runGate1MalformedAndCorrupt(tempDir),
    },
    {
      id: 'GATE-02',
      name: 'Oversized payloads are rejected (413) for both Content-Length and chunked',
      fn: () => runGate2OversizedPayload(tempDir),
    },
    {
      id: 'GATE-03',
      name: 'Results & date calculations are independent of server TZ',
      fn: () => runGate3TimezoneIndependence(tempDir),
    },
    {
      id: 'GATE-04',
      name: 'User data is preserved across edits, failed edits, and cancellations',
      fn: () => runGate4NoDataLossOnCancelOrEdit(tempDir),
    },
  ];

  console.log('============================================================');
  console.log('RELEASE GATE RUNNER (Isolated temp workspace — no real data)');
  console.log(`Temp dir: ${tempDir}`);
  console.log('============================================================');

  let passed = 0;
  for (const check of checks) {
    try {
      await check.fn();
      passed += 1;
      console.log(`[PASS] ${check.id}: ${check.name}`);
    } catch (err) {
      console.error(`[FAIL] ${check.id}: ${check.name}`);
      console.error(`       Reason: ${err.message}`);
    }
  }

  // Verify real data untouched
  const hasRealDataAfter = fs.existsSync(realDataFile);
  const realDataAfter = hasRealDataAfter ? fs.readFileSync(realDataFile, 'utf8') : null;
  let isolationOk = true;
  if (hadRealDataBefore !== hasRealDataAfter || realDataSnapshot !== realDataAfter) {
    isolationOk = false;
    console.error('[FAIL] ISOLATION: Real data file was modified during release gate!');
  } else {
    console.log('[PASS] ISOLATION: Real data directory untouched');
  }

  fs.rmSync(tempDir, { recursive: true, force: true });

  console.log('------------------------------------------------------------');
  const allPassed = passed === checks.length && isolationOk;
  console.log(
    `RELEASE GATE DECISION: ${allPassed ? 'PASS' : 'BLOCKED'} (${passed}/${checks.length} checks passed)`
  );
  console.log('============================================================');

  if (!allPassed) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('Fatal gate error:', err);
  process.exit(1);
});