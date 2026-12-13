import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { DatabaseService } from '../src/database/database.service.js';
import { configureApp } from '../src/setup.js';

/**
 * Full API against a real Postgres (TEST_DATABASE_URL). Includes the property
 * that matters most: concurrent requests can never double-book a room.
 */
const DB = process.env.TEST_DATABASE_URL;

/** ISO date `n` days from today (UTC). */
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

describe.skipIf(!DB)('StayNest API (Postgres)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  let admin: string;
  let guest: string;
  let other: string;
  let hotelId: number;
  let deluxe: number; // 3 rooms, sleeps 2
  let suite: number; // 1 room, sleeps 4

  const http = () => request(app.getHttpServer());
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  async function signUp(email: string) {
    const res = await http().post('/api/auth/register').send({ email, name: email.split('@')[0], password: 'password123' }).expect(201);
    return res.body.token as string;
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = DB;
    process.env.MIGRATE_ON_START = 'false';
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = configureApp(moduleRef.createNestApplication());
    await app.init();
    db = app.get(DatabaseService);

    await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    expect(await db.migrate()).toEqual(['001_init.sql']);
    expect(await db.migrate()).toEqual([]); // idempotent

    await signUp('admin@staynest.test');
    await db.query(`UPDATE users SET role = 'admin' WHERE email = 'admin@staynest.test'`);
    admin = (await http().post('/api/auth/login').send({ email: 'ADMIN@staynest.test', password: 'password123' }).expect(200)).body.token;
    guest = await signUp('guest@staynest.test');
    other = await signUp('other@staynest.test');

    hotelId = (await http().post('/api/hotels').set(auth(admin)).send({ name: 'Sea Breeze', city: 'Goa' }).expect(201)).body.id;
    deluxe = (
      await http()
        .post(`/api/hotels/${hotelId}/room-types`)
        .set(auth(admin))
        .send({ name: 'Deluxe', capacity: 2, pricePerNight: 450000, amenities: ['wifi'] })
        .expect(201)
    ).body.id;
    suite = (
      await http().post(`/api/hotels/${hotelId}/room-types`).set(auth(admin)).send({ name: 'Family Suite', capacity: 4, pricePerNight: 900000 }).expect(201)
    ).body.id;
    await http().post(`/api/room-types/${deluxe}/rooms`).set(auth(admin)).send({ numbers: ['101', '102', '103'] }).expect(201);
    await http().post(`/api/room-types/${suite}/rooms`).set(auth(admin)).send({ numbers: ['301'] }).expect(201);
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(async () => {
    await db.query('DELETE FROM bookings');
  });

  const book = (token: string, body: object, key?: string) => {
    const req = http().post('/api/bookings').set(auth(token));
    return (key ? req.set('Idempotency-Key', key) : req).send(body);
  };

  describe('auth and roles', () => {
    it('rejects duplicate emails, wrong passwords and missing tokens', async () => {
      await http().post('/api/auth/register').send({ email: 'GUEST@staynest.test', name: 'x', password: 'password123' }).expect(409);
      await http().post('/api/auth/login').send({ email: 'guest@staynest.test', password: 'nope' }).expect(401);
      await http().get('/api/bookings').expect(401);
      const me = await http().get('/api/auth/me').set(auth(guest)).expect(200);
      expect(me.body.user).toMatchObject({ email: 'guest@staynest.test', role: 'guest' });
    });

    it('only admins can manage hotels', async () => {
      await http().post('/api/hotels').set(auth(guest)).send({ name: 'Nope', city: 'Goa' }).expect(403);
      await http().post('/api/hotels').send({ name: 'Nope', city: 'Goa' }).expect(401);
    });

    it('validates input', async () => {
      const res = await http().post('/api/hotels').set(auth(admin)).send({ name: 'X', city: 'Goa', extra: 1 }).expect(422);
      expect(JSON.stringify(res.body.message)).toMatch(/name|extra/);
      await http().post(`/api/hotels/${hotelId}/room-types`).set(auth(admin)).send({ name: 'Deluxe', capacity: 2, pricePerNight: 1 }).expect(409);
    });
  });

  describe('search and availability', () => {
    it('lists free rooms per type with the stay price, filtered by guests', async () => {
      const res = await http().get(`/api/hotels/${hotelId}/availability?checkIn=${day(10)}&checkOut=${day(13)}&guests=2`).expect(200);
      expect(res.body.nights).toBe(3);
      expect(res.body.roomTypes).toEqual([
        expect.objectContaining({ name: 'Deluxe', available: 3, total: 3, totalPrice: 1350000 }),
        expect.objectContaining({ name: 'Family Suite', available: 1, total: 1, totalPrice: 2700000 }),
      ]);
      const big = await http().get(`/api/hotels/${hotelId}/availability?checkIn=${day(10)}&checkOut=${day(13)}&guests=3`).expect(200);
      expect(big.body.roomTypes.map((t: { name: string }) => t.name)).toEqual(['Family Suite']);
    });

    it('finds hotels by city and hides ones that are full', async () => {
      const search = (city: string) => http().get(`/api/hotels?city=${city}&checkIn=${day(10)}&checkOut=${day(12)}&guests=3`);
      expect((await search('goa').expect(200)).body.hotels).toEqual([
        expect.objectContaining({ name: 'Sea Breeze', fromPricePerNight: 900000, fromTotalPrice: 1800000, availableRooms: 1 }),
      ]);
      await book(guest, { roomTypeId: suite, checkIn: day(9), checkOut: day(11), guests: 3 }).expect(201);
      expect((await search('Goa').expect(200)).body.hotels).toEqual([]);
      expect((await search('Pune').expect(200)).body.hotels).toEqual([]);
    });

    it('rejects bad dates', async () => {
      await http().get(`/api/hotels/${hotelId}/availability?checkIn=${day(-1)}&checkOut=${day(2)}`).expect(422);
      await http().get(`/api/hotels/${hotelId}/availability?checkIn=${day(5)}&checkOut=${day(5)}`).expect(422);
      await http().get(`/api/hotels/${hotelId}/availability?checkIn=${day(5)}&checkOut=${day(50)}`).expect(422);
      await http().get(`/api/hotels/999999/availability?checkIn=${day(5)}&checkOut=${day(6)}`).expect(404);
    });
  });

  describe('bookings', () => {
    it('books a room and prices the stay', async () => {
      const res = await book(guest, { roomTypeId: deluxe, checkIn: day(20), checkOut: day(22), guests: 2 }).expect(201);
      expect(res.body).toMatchObject({
        status: 'confirmed',
        nights: 2,
        totalAmount: 900000,
        currency: 'INR',
        checkIn: day(20),
        room: { number: '101' },
        hotel: { name: 'Sea Breeze' },
      });
      expect(res.body.reference).toMatch(/^SN-[A-Z2-9]{8}$/);
      expect(res.body.userId).toBeUndefined();
    });

    it('never double-books: the only suite can be taken once for overlapping dates', async () => {
      await book(guest, { roomTypeId: suite, checkIn: day(30), checkOut: day(33), guests: 2 }).expect(201);
      const clash = await book(other, { roomTypeId: suite, checkIn: day(32), checkOut: day(34), guests: 2 }).expect(409);
      expect(clash.body.message).toBe('No rooms of this type are free for those dates');
      // Back-to-back is fine: check-out day is free for the next guest.
      await book(other, { roomTypeId: suite, checkIn: day(33), checkOut: day(35), guests: 2 }).expect(201);
      await book(other, { roomTypeId: suite, checkIn: day(28), checkOut: day(30), guests: 2 }).expect(201);
    });

    it('under 20 concurrent requests for 3 rooms, exactly 3 succeed and no stays overlap', async () => {
      const results = await Promise.all(
        Array.from({ length: 20 }, (_, i) => book(i % 2 ? guest : other, { roomTypeId: deluxe, checkIn: day(40), checkOut: day(43), guests: 1 })),
      );
      const statuses = results.map((r) => r.status).sort();
      expect(statuses.filter((s) => s === 201)).toHaveLength(3);
      expect(statuses.filter((s) => s === 409)).toHaveLength(17);

      const rooms = results.filter((r) => r.status === 201).map((r) => r.body.room.number).sort();
      expect(rooms).toEqual(['101', '102', '103']);

      const { rows } = await db.query(`
        SELECT count(*)::int AS overlaps FROM bookings a JOIN bookings b
          ON a.room_id = b.room_id AND a.id < b.id AND a.status = 'confirmed' AND b.status = 'confirmed'
         AND daterange(a.check_in, a.check_out) && daterange(b.check_in, b.check_out)`);
      expect(rows[0].overlaps).toBe(0);
    });

    it('the database itself rejects an overlapping booking, even bypassing the API', async () => {
      const first = (await book(guest, { roomTypeId: suite, checkIn: day(50), checkOut: day(52), guests: 1 }).expect(201)).body;
      const { rows } = await db.query('SELECT * FROM bookings WHERE id = $1', [first.id]);
      const b = rows[0];
      await expect(
        db.query(
          `INSERT INTO bookings (reference, user_id, room_id, room_type_id, check_in, check_out, guests, nights, total_amount, currency)
           VALUES ('SN-MANUAL01', $1, $2, $3, $4, $5, 1, 1, 1, 'INR')`,
          [b.user_id, b.room_id, b.room_type_id, day(51), day(53)],
        ),
      ).rejects.toMatchObject({ code: '23P01' });
    });

    it('is idempotent with an Idempotency-Key, even when retried concurrently', async () => {
      const body = { roomTypeId: deluxe, checkIn: day(60), checkOut: day(61), guests: 1 };
      const [a, b, c] = await Promise.all([book(guest, body, 'key-1'), book(guest, body, 'key-1'), book(guest, body, 'key-1')]);
      expect([a.status, b.status, c.status].filter((s) => s === 201)).toHaveLength(1);
      expect(new Set([a.body.id, b.body.id, c.body.id]).size).toBe(1);
      expect((await http().get('/api/bookings').set(auth(guest))).body.data).toHaveLength(1);
      // The same key from another user is a different booking.
      await book(other, body, 'key-1').expect(201);
    });

    it('checks guest count against room capacity', async () => {
      const res = await book(guest, { roomTypeId: deluxe, checkIn: day(5), checkOut: day(6), guests: 3 }).expect(422);
      expect(res.body.message).toBe('This room type sleeps at most 2');
      await book(guest, { roomTypeId: 999999, checkIn: day(5), checkOut: day(6), guests: 1 }).expect(404);
    });

    it('cancelling frees the room; others cannot see or cancel your booking', async () => {
      const b = (await book(guest, { roomTypeId: suite, checkIn: day(70), checkOut: day(72), guests: 2 }).expect(201)).body;
      await http().get(`/api/bookings/${b.id}`).set(auth(other)).expect(404);
      await http().post(`/api/bookings/${b.id}/cancel`).set(auth(other)).expect(404);

      const cancelled = await http().post(`/api/bookings/${b.id}/cancel`).set(auth(guest)).expect(201);
      expect(cancelled.body.status).toBe('cancelled');
      await book(other, { roomTypeId: suite, checkIn: day(70), checkOut: day(72), guests: 2 }).expect(201);

      const mine = (await http().get('/api/bookings').set(auth(guest)).expect(200)).body.data;
      expect(mine.map((x: { status: string }) => x.status)).toEqual(['cancelled']);
    });

    it('admins see a hotel’s bookings for a given night', async () => {
      await book(guest, { roomTypeId: deluxe, checkIn: day(80), checkOut: day(83), guests: 1 }).expect(201);
      await book(other, { roomTypeId: deluxe, checkIn: day(83), checkOut: day(84), guests: 1 }).expect(201);
      const res = await http().get(`/api/hotels/${hotelId}/bookings?date=${day(82)}`).set(auth(admin)).expect(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].guest.email).toBe('guest@staynest.test');
      await http().get(`/api/hotels/${hotelId}/bookings`).set(auth(guest)).expect(403);
    });
  });

  it('serves health and API docs', async () => {
    await http().get('/health').expect(200, { status: 'ok', database: true });
    const docs = await http().get('/docs-json').expect(200);
    expect(Object.keys(docs.body.paths)).toEqual(expect.arrayContaining(['/api/bookings', '/api/hotels/{id}/availability']));
  });
});
