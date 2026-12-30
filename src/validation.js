'use strict';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ISO_WITH_TZ_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

class ValidationError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.name = 'ValidationError';
    this.statusCode = statusCode;
  }
}

function assertPlainObject(value, label = 'Payload') {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ValidationError(`${label} must be a JSON object`, 400);
  }
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new ValidationError(`Forbidden property name: ${key}`, 400);
    }
  }
}

function assertCleanString(value, fieldName, { min = 1, max = 200, required = true } = {}) {
  if (value === undefined || value === null) {
    if (required) {
      throw new ValidationError(`${fieldName} is required`, 400);
    }
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new ValidationError(`${fieldName} must be a string`, 400);
  }
  const trimmed = value.trim();
  if (required && trimmed.length < min) {
    throw new ValidationError(`${fieldName} must not be empty`, 400);
  }
  if (!required && trimmed.length > 0 && trimmed.length < min) {
    throw new ValidationError(`${fieldName} must be at least ${min} characters`, 400);
  }
  if (trimmed.length > max) {
    throw new ValidationError(`${fieldName} must be at most ${max} characters`, 400);
  }
  return trimmed;
}

function validateIsoUtcTimestamp(value, fieldName) {
  if (typeof value !== 'string') {
    throw new ValidationError(`${fieldName} must be an ISO-8601 string with timezone`, 400);
  }
  const trimmed = value.trim();
  const match = ISO_WITH_TZ_REGEX.exec(trimmed);
  if (!match) {
    throw new ValidationError(
      `${fieldName} must include explicit timezone offset (e.g. Z or +07:00)`,
      400
    );
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] ? Number(match[6]) : 0;

  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) {
    throw new ValidationError(`${fieldName} contains out-of-range time components`, 400);
  }

  const calendarCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarCheck.getUTCFullYear() !== year ||
    calendarCheck.getUTCMonth() !== month - 1 ||
    calendarCheck.getUTCDate() !== day
  ) {
    throw new ValidationError(`${fieldName} contains an invalid calendar date`, 400);
  }

  const tzPart = match[8];
  if (tzPart !== 'Z') {
    const [tzH, tzM] = tzPart.slice(1).split(':').map(Number);
    if (tzH > 23 || tzM > 59) {
      throw new ValidationError(`${fieldName} contains invalid timezone offset`, 400);
    }
  }

  const epochMs = Date.parse(trimmed);
  if (Number.isNaN(epochMs)) {
    throw new ValidationError(`${fieldName} could not be parsed as a valid timestamp`, 400);
  }

  return new Date(epochMs).toISOString();
}

function validateEmail(value) {
  const email = assertCleanString(value, 'userEmail', { min: 3, max: 120, required: true });
  if (!EMAIL_REGEX.test(email)) {
    throw new ValidationError('userEmail must be a valid email address', 400);
  }
  return email.toLowerCase();
}

function computeTimingMetadata(startIso, endIso) {
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  if (endMs <= startMs) {
    throw new ValidationError('endTime must be strictly after startTime', 400);
  }
  return {
    bookingDate: startIso.slice(0, 10),
    durationMinutes: Math.round((endMs - startMs) / 60000),
  };
}

function validateCreateBooking(payload) {
  assertPlainObject(payload, 'Booking payload');

  const room = assertCleanString(payload.room, 'room', { min: 1, max: 60, required: true });
  const title = assertCleanString(payload.title, 'title', { min: 1, max: 120, required: true });
  const userName = assertCleanString(payload.userName, 'userName', {
    min: 1,
    max: 80,
    required: true,
  });
  const userEmail = validateEmail(payload.userEmail);
  const startTime = validateIsoUtcTimestamp(payload.startTime, 'startTime');
  const endTime = validateIsoUtcTimestamp(payload.endTime, 'endTime');
  const notes =
    payload.notes === undefined
      ? ''
      : assertCleanString(payload.notes, 'notes', { min: 0, max: 500, required: false }) || '';

  const { bookingDate, durationMinutes } = computeTimingMetadata(startTime, endTime);

  return {
    room,
    title,
    userName,
    userEmail,
    startTime,
    endTime,
    bookingDate,
    durationMinutes,
    notes,
  };
}

const ALLOWED_UPDATE_FIELDS = new Set([
  'room',
  'title',
  'userName',
  'userEmail',
  'startTime',
  'endTime',
  'notes',
]);

function validateUpdateBooking(payload) {
  assertPlainObject(payload, 'Update payload');

  const keys = Object.keys(payload);
  if (keys.length === 0) {
    throw new ValidationError('At least one updatable field is required', 400);
  }

  for (const key of keys) {
    if (!ALLOWED_UPDATE_FIELDS.has(key)) {
      throw new ValidationError(`Field "${key}" cannot be updated`, 400);
    }
  }

  const patch = {};
  if ('room' in payload) {
    patch.room = assertCleanString(payload.room, 'room', { min: 1, max: 60, required: true });
  }
  if ('title' in payload) {
    patch.title = assertCleanString(payload.title, 'title', { min: 1, max: 120, required: true });
  }
  if ('userName' in payload) {
    patch.userName = assertCleanString(payload.userName, 'userName', {
      min: 1,
      max: 80,
      required: true,
    });
  }
  if ('userEmail' in payload) {
    patch.userEmail = validateEmail(payload.userEmail);
  }
  if ('startTime' in payload) {
    patch.startTime = validateIsoUtcTimestamp(payload.startTime, 'startTime');
  }
  if ('endTime' in payload) {
    patch.endTime = validateIsoUtcTimestamp(payload.endTime, 'endTime');
  }
  if ('notes' in payload) {
    if (typeof payload.notes !== 'string') {
      throw new ValidationError('notes must be a string', 400);
    }
    patch.notes = assertCleanString(payload.notes, 'notes', {
      min: 0,
      max: 500,
      required: false,
    }) || '';
  }

  return patch;
}

module.exports = {
  ValidationError,
  assertPlainObject,
  validateIsoUtcTimestamp,
  computeTimingMetadata,
  validateCreateBooking,
  validateUpdateBooking,
};