import { UnprocessableEntityException } from '@nestjs/common';

export const MAX_NIGHTS = 30;
export const MAX_DAYS_AHEAD = 365;
const DAY_MS = 86_400_000;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Parses a 'YYYY-MM-DD' calendar date as UTC midnight; rejects impossible dates like 2026-02-30. */
export function parseDate(value: string, field: string): Date {
  if (!ISO_DATE.test(value)) throw new UnprocessableEntityException(`${field} must be a date like 2026-12-24`);
  const d = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) {
    throw new UnprocessableEntityException(`${field} is not a real date`);
  }
  return d;
}

export function todayUtc(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export function nightsBetween(checkIn: Date, checkOut: Date): number {
  return Math.round((checkOut.getTime() - checkIn.getTime()) / DAY_MS);
}

export interface Stay {
  checkIn: string;
  checkOut: string;
  nights: number;
}

/** Validates a requested stay: real dates, not in the past, check-out after check-in, within limits. */
export function validateStay(checkIn: string, checkOut: string, now = new Date()): Stay {
  const ci = parseDate(checkIn, 'checkIn');
  const co = parseDate(checkOut, 'checkOut');
  const today = todayUtc(now);

  if (ci < today) throw new UnprocessableEntityException('checkIn cannot be in the past');
  const nights = nightsBetween(ci, co);
  if (nights < 1) throw new UnprocessableEntityException('checkOut must be after checkIn');
  if (nights > MAX_NIGHTS) throw new UnprocessableEntityException(`Stays can be at most ${MAX_NIGHTS} nights`);
  if (nightsBetween(today, ci) > MAX_DAYS_AHEAD) {
    throw new UnprocessableEntityException(`Bookings open ${MAX_DAYS_AHEAD} days ahead`);
  }
  return { checkIn, checkOut, nights };
}

/** Booking references customers can read out on the phone: no 0/O or 1/I. */
export function bookingReference(random: () => number = Math.random): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let ref = 'SN-';
  for (let i = 0; i < 8; i++) ref += alphabet[Math.floor(random() * alphabet.length)];
  return ref;
}

/** Formats minor units for display, e.g. 350000 INR -> "₹3,500.00". */
export function formatMoney(minor: number, currency: string): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(minor / 100);
}
