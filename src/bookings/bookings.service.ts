import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthUser } from '../auth/auth.js';
import { bookingReference, todayUtc, validateStay } from '../common/dates.js';
import { DatabaseService } from '../database/database.service.js';
import { OVERLAPS } from '../hotels/hotels.service.js';

export interface CreateBooking {
  roomTypeId: number;
  checkIn: string;
  checkOut: string;
  guests: number;
}

const BOOKING_COLUMNS = `
  b.id, b.reference, b.status, b.check_in AS "checkIn", b.check_out AS "checkOut", b.guests, b.nights,
  b.total_amount AS "totalAmount", b.currency, b.created_at AS "createdAt", b.cancelled_at AS "cancelledAt",
  json_build_object('id', rt.id, 'name', rt.name) AS "roomType",
  json_build_object('id', r.id, 'number', r.number) AS room,
  json_build_object('id', h.id, 'name', h.name, 'city', h.city) AS hotel`;

const BOOKING_JOINS = `
  JOIN rooms r ON r.id = b.room_id
  JOIN room_types rt ON rt.id = b.room_type_id
  JOIN hotels h ON h.id = rt.hotel_id`;

const EXCLUSION_VIOLATION = '23P01';
const UNIQUE_VIOLATION = '23505';

@Injectable()
export class BookingsService {
  constructor(private readonly db: DatabaseService) {}

  private async find(id: number) {
    const { rows } = await this.db.query(`SELECT ${BOOKING_COLUMNS}, b.user_id AS "userId" FROM bookings b ${BOOKING_JOINS} WHERE b.id = $1`, [id]);
    return rows[0] as ({ userId: number; status: string; checkIn: string } & Record<string, unknown>) | undefined;
  }

  /**
   * Books one room of a room type for the stay.
   *
   * Free rooms are tried in order. The database's exclusion constraint is the
   * real guard against double booking: if a concurrent request grabbed the same
   * room first, our insert fails with 23P01 and we move on to the next room.
   * Returns { booking, created } where created=false means an idempotent replay.
   */
  async create(user: AuthUser, dto: CreateBooking, idempotencyKey?: string) {
    const stay = validateStay(dto.checkIn, dto.checkOut);

    if (idempotencyKey) {
      const { rows } = await this.db.query('SELECT id FROM bookings WHERE user_id = $1 AND idempotency_key = $2', [user.id, idempotencyKey]);
      if (rows[0]) return { booking: await this.find(rows[0].id), created: false };
    }

    const { rows: types } = await this.db.query<{ capacity: number; price_per_night: number; currency: string }>(
      'SELECT capacity, price_per_night, currency FROM room_types WHERE id = $1',
      [dto.roomTypeId],
    );
    const type = types[0];
    if (!type) throw new NotFoundException('Room type not found');
    if (dto.guests > type.capacity) {
      throw new UnprocessableEntityException(`This room type sleeps at most ${type.capacity}`);
    }

    try {
      const id = await this.db.transaction(async (c) => {
        const { rows: free } = await c.query<{ id: number }>(
          `SELECT r.id FROM rooms r WHERE r.room_type_id = $1 AND NOT ${OVERLAPS('$2', '$3')} ORDER BY r.number`,
          [dto.roomTypeId, stay.checkIn, stay.checkOut],
        );

        for (const room of free) {
          await c.query('SAVEPOINT try_room');
          try {
            const { rows } = await c.query<{ id: number }>(
              `INSERT INTO bookings (reference, user_id, room_id, room_type_id, check_in, check_out, guests, nights, total_amount, currency, idempotency_key)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
              [
                bookingReference(),
                user.id,
                room.id,
                dto.roomTypeId,
                stay.checkIn,
                stay.checkOut,
                dto.guests,
                stay.nights,
                type.price_per_night * stay.nights,
                type.currency,
                idempotencyKey ?? null,
              ],
            );
            await c.query('RELEASE SAVEPOINT try_room');
            return rows[0].id;
          } catch (err) {
            await c.query('ROLLBACK TO SAVEPOINT try_room');
            if ((err as { code?: string }).code !== EXCLUSION_VIOLATION) throw err;
            // Someone else just booked this room for overlapping dates: try the next one.
          }
        }
        return null;
      });

      if (id === null) throw new ConflictException('No rooms of this type are free for those dates');
      return { booking: await this.find(id), created: true };
    } catch (err) {
      // Two concurrent requests with the same Idempotency-Key: return the winner's booking.
      if ((err as { code?: string }).code === UNIQUE_VIOLATION && idempotencyKey) {
        const { rows } = await this.db.query('SELECT id FROM bookings WHERE user_id = $1 AND idempotency_key = $2', [user.id, idempotencyKey]);
        if (rows[0]) return { booking: await this.find(rows[0].id), created: false };
      }
      throw err;
    }
  }

  async mine(user: AuthUser) {
    const { rows } = await this.db.query(
      `SELECT ${BOOKING_COLUMNS} FROM bookings b ${BOOKING_JOINS} WHERE b.user_id = $1 ORDER BY b.check_in DESC, b.id DESC`,
      [user.id],
    );
    return { data: rows };
  }

  async get(user: AuthUser, id: number) {
    const booking = await this.find(id);
    // Hide other people's bookings entirely (404, not 403) so ids can't be probed.
    if (!booking || (booking.userId !== user.id && user.role !== 'admin')) throw new NotFoundException('Booking not found');
    const { userId: _, ...rest } = booking;
    return rest;
  }

  async cancel(user: AuthUser, id: number) {
    const booking = await this.get(user, id);
    if (booking.status === 'cancelled') return booking;
    if (user.role !== 'admin' && booking.checkIn <= todayUtc().toISOString().slice(0, 10)) {
      throw new ForbiddenException('Bookings can only be cancelled before the check-in date');
    }
    await this.db.query(`UPDATE bookings SET status = 'cancelled', cancelled_at = now() WHERE id = $1 AND status = 'confirmed'`, [id]);
    return this.get(user, id);
  }

  /** Admin: bookings for a hotel, optionally only those overlapping a date. */
  async forHotel(hotelId: number, date?: string) {
    const { rows } = await this.db.query(
      `SELECT ${BOOKING_COLUMNS}, json_build_object('id', u.id, 'name', u.name, 'email', u.email) AS guest
       FROM bookings b ${BOOKING_JOINS} JOIN users u ON u.id = b.user_id
       WHERE h.id = $1 AND ($2::date IS NULL OR daterange(b.check_in, b.check_out, '[)') @> $2::date)
       ORDER BY b.check_in, r.number`,
      [hotelId, date ?? null],
    );
    return { data: rows };
  }
}
