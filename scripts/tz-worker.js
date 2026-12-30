'use strict';

const http = require('http');
const { createApp } = require('../src/app');

function requestJson(port, method, reqPath, bodyObj) {
  return new Promise((resolve, reject) => {
    const body = bodyObj !== undefined ? JSON.stringify(bodyObj) : null;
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
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({ status: res.statusCode, body: JSON.parse(text) });
        });
      }
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function main() {
  const dataFilePath = process.env.TZ_TEST_DATA_FILE;
  if (!dataFilePath) {
    throw new Error('TZ_TEST_DATA_FILE is required');
  }

  const { server } = createApp({ dataFilePath });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    // Crossing UTC midnight when expressed in -04:00:
    // 2026-06-15T22:00:00-04:00 === 2026-06-16T02:00:00.000Z
    const createRes = await requestJson(port, 'POST', '/api/bookings', {
      room: 'Room-TZ',
      title: 'Cross-TZ Sync',
      userName: 'Linh Tran',
      userEmail: 'linh@company.vn',
      startTime: '2026-06-15T22:00:00-04:00',
      endTime: '2026-06-16T06:30:00+07:00',
      notes: 'Timezone invariance check',
    });

    // Overlapping booking expressed in +09:00 (2026-06-16T11:15:00+09:00 === 02:15Z)
    const overlapRes = await requestJson(port, 'POST', '/api/bookings', {
      room: 'Room-TZ',
      title: 'Overlap Attempt',
      userName: 'Other User',
      userEmail: 'other@company.vn',
      startTime: '2026-06-16T11:15:00+09:00',
      endTime: '2026-06-16T12:00:00+09:00',
    });

    // Ambiguous timestamp without offset must be rejected regardless of TZ
    const naiveRes = await requestJson(port, 'POST', '/api/bookings', {
      room: 'Room-TZ',
      title: 'Naive Local Time',
      userName: 'Linh Tran',
      userEmail: 'linh@company.vn',
      startTime: '2026-06-16T04:00:00',
      endTime: '2026-06-16T05:00:00',
    });

    const summary = {
      tzEnv: process.env.TZ || '(system)',
      createStatus: createRes.status,
      startTime: createRes.body.booking.startTime,
      endTime: createRes.body.booking.endTime,
      bookingDate: createRes.body.booking.bookingDate,
      durationMinutes: createRes.body.booking.durationMinutes,
      overlapStatus: overlapRes.status,
      naiveRejectedStatus: naiveRes.status,
    };

    process.stdout.write(JSON.stringify(summary));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});