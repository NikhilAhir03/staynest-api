import { bookingReference, formatMoney, nightsBetween, parseDate, validateStay } from './dates.js';

const now = new Date('2026-12-13T10:00:00Z');

describe('validateStay', () => {
  it('accepts a normal stay and counts nights', () => {
    expect(validateStay('2026-12-20', '2026-12-23', now)).toEqual({
      checkIn: '2026-12-20',
      checkOut: '2026-12-23',
      nights: 3,
    });
  });

  it('allows checking in today', () => {
    expect(validateStay('2026-12-13', '2026-12-14', now).nights).toBe(1);
  });

  it.each([
    ['2026-12-12', '2026-12-14', 'checkIn cannot be in the past'],
    ['2026-12-20', '2026-12-20', 'checkOut must be after checkIn'],
    ['2026-12-20', '2026-12-18', 'checkOut must be after checkIn'],
    ['2026-12-20', '2027-01-25', 'Stays can be at most 30 nights'],
    ['2028-01-10', '2028-01-12', 'Bookings open 365 days ahead'],
    ['2027-02-30', '2027-03-02', 'checkIn is not a real date'],
    ['20-12-2026', '2026-12-22', 'checkIn must be a date like 2026-12-24'],
  ])('rejects %s → %s', (ci, co, message) => {
    expect(() => validateStay(ci, co, now)).toThrow(message);
  });

  it('counts nights correctly across month and year ends', () => {
    expect(nightsBetween(parseDate('2026-12-30', 'a'), parseDate('2027-01-02', 'b'))).toBe(3);
  });
});

describe('bookingReference', () => {
  it('has a prefix and avoids ambiguous characters', () => {
    const ref = bookingReference();
    expect(ref).toMatch(/^SN-[A-HJ-NP-Z2-9]{8}$/);
  });
});

describe('formatMoney', () => {
  it('formats minor units', () => {
    expect(formatMoney(350000, 'INR')).toBe('₹3,500.00');
  });
});
