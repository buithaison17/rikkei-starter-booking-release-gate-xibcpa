'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { computeTimingMetadata, ValidationError } = require('./validation');

class StoreError extends Error {
  constructor(message, statusCode = 500) {
    super(message);
    this.name = 'StoreError';
    this.statusCode = statusCode;
  }
}

class BookingStore {
  constructor(filePath) {
    this.filePath = path.resolve(filePath);
    this._lock = Promise.resolve();
    this._corruptRecoveryCount = 0;
  }

  _enqueue(task) {
    const run = this._lock.then(task, task);
    this._lock = run.catch(() => {});
    return run;
  }

  _ensureDirectory() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
  }

  _readDatabase() {
    this._ensureDirectory();
    if (!fs.existsSync(this.filePath)) {
      return { bookings: [] };
    }
    const raw = fs.readFileSync(this.filePath, 'utf8');
    if (raw.trim() === '') {
      return { bookings: [] };
    }
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.bookings)) {
        throw new Error('Invalid store structure');
      }
      return { bookings: parsed.bookings };
    } catch (_err) {
      const backupPath = `${this.filePath}.corrupt-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
      try {
        fs.copyFileSync(this.filePath, backupPath);
      } catch (_copyErr) {
        // Best-effort backup; never crash server
      }
      this._corruptRecoveryCount += 1;
      const clean = { bookings: [] };
      this._writeAtomic(clean);
      return clean;
    }
  }

  _writeAtomic(data) {
    this._ensureDirectory();
    const tmpPath = `${this.filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
  }

  _hasOverlap(bookings, candidateRoom, candidateStartIso, candidateEndIso, excludeId = null) {
    const candStart = Date.parse(candidateStartIso);
    const candEnd = Date.parse(candidateEndIso);

    return bookings.some((b) => {
      if (b.id === excludeId) return false;
      if (b.status !== 'confirmed') return false;
      if (b.room.toLowerCase() !== candidateRoom.toLowerCase()) return false;
      const bStart = Date.parse(b.startTime);
      const bEnd = Date.parse(b.endTime);
      return candStart < bEnd && candEnd > bStart;
    });
  }

  async list({ status } = {}) {
    return this._enqueue(() => {
      const db = this._readDatabase();
      const filtered = status
        ? db.bookings.filter((b) => b.status === status)
        : db.bookings;
      return filtered
        .map((b) => ({ ...b }))
        .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));
    });
  }

  async getById(id) {
    return this._enqueue(() => {
      const db = this._readDatabase();
      const found = db.bookings.find((b) => b.id === id);
      return found ? { ...found } : null;
    });
  }

  async create(validated) {
    return this._enqueue(() => {
      const db = this._readDatabase();
      if (this._hasOverlap(db.bookings, validated.room, validated.startTime, validated.endTime)) {
        throw new StoreError(
          `Room "${validated.room}" is already booked for that time slot`,
          409
        );
      }

      const nowIso = new Date().toISOString();
      const record = {
        id: crypto.randomUUID(),
        ...validated,
        status: 'confirmed',
        cancelReason: '',
        createdAt: nowIso,
        updatedAt: nowIso,
        cancelledAt: null,
      };

      db.bookings.push(record);
      this._writeAtomic(db);
      return { ...record };
    });
  }

  async update(id, patch) {
    return this._enqueue(() => {
      const db = this._readDatabase();
      const index = db.bookings.findIndex((b) => b.id === id);
      if (index === -1) {
        throw new StoreError(`Booking "${id}" not found`, 404);
      }

      const existing = db.bookings[index];
      if (existing.status === 'cancelled') {
        throw new StoreError('Cannot edit a cancelled booking', 409);
      }

      const merged = {
        ...existing,
        ...patch,
      };

      let timing;
      try {
        timing = computeTimingMetadata(merged.startTime, merged.endTime);
      } catch (err) {
        throw new ValidationError(err.message, 400);
      }

      if (this._hasOverlap(db.bookings, merged.room, merged.startTime, merged.endTime, id)) {
        throw new StoreError(
          `Room "${merged.room}" is already booked for that time slot`,
          409
        );
      }

      const updated = {
        ...merged,
        bookingDate: timing.bookingDate,
        durationMinutes: timing.durationMinutes,
        updatedAt: new Date().toISOString(),
      };

      db.bookings[index] = updated;
      this._writeAtomic(db);
      return { ...updated };
    });
  }

  async cancel(id, reason = '') {
    return this._enqueue(() => {
      const db = this._readDatabase();
      const index = db.bookings.findIndex((b) => b.id === id);
      if (index === -1) {
        throw new StoreError(`Booking "${id}" not found`, 404);
      }

      const existing = db.bookings[index];
      if (existing.status === 'cancelled') {
        return { ...existing };
      }

      const nowIso = new Date().toISOString();
      const cancelled = {
        ...existing,
        status: 'cancelled',
        cancelReason: typeof reason === 'string' ? reason.trim().slice(0, 300) : '',
        cancelledAt: nowIso,
        updatedAt: nowIso,
      };

      db.bookings[index] = cancelled;
      this._writeAtomic(db);
      return { ...cancelled };
    });
  }
}

module.exports = {
  BookingStore,
  StoreError,
};