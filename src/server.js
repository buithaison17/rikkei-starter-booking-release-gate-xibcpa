'use strict';

const path = require('path');
const { createApp } = require('./app');

const PORT = Number(process.env.PORT || 3000);
const DATA_FILE = process.env.BOOKING_DATA_FILE || path.join(__dirname, '..', 'data', 'bookings.json');

const { server } = createApp({ dataFilePath: DATA_FILE });

server.listen(PORT, () => {
  console.log(`[booking-app] Listening on http://localhost:${PORT}`);
  console.log(`[booking-app] Data store: ${DATA_FILE}`);
});