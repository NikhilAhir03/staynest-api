import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { validateStay } from '../common/dates.js';
import { DatabaseService } from '../database/database.service.js';
import type { AddRoomsDto, CreateHotelDto, CreateRoomTypeDto, SearchHotelsDto, StayQueryDto } from './hotels.dto.js';

/** SQL fragment: a confirmed booking for room r overlapping the stay [$check_in, $check_out). */
export const OVERLAPS = (ci: string, co: string) => `
  EXISTS (
    SELECT 1 FROM bookings b
    WHERE b.room_id = r.id AND b.status = 'confirmed'
      AND daterange(b.check_in, b.check_out, '[)') && daterange(${ci}::date, ${co}::date, '[)')
  )`;

@Injectable()
export class HotelsService {
  constructor(private readonly db: DatabaseService) {}

  async create(dto: CreateHotelDto) {
    const { rows } = await this.db.query(
      `INSERT INTO hotels (name, city, address, description) VALUES ($1, $2, $3, $4) RETURNING *`,
      [dto.name.trim(), dto.city.trim(), dto.address ?? '', dto.description ?? ''],
    );
    return rows[0];
  }

  async get(id: number) {
    const { rows } = await this.db.query(
      `SELECT h.*, COALESCE(json_agg(json_build_object(
          'id', rt.id, 'name', rt.name, 'capacity', rt.capacity, 'pricePerNight', rt.price_per_night,
          'currency', rt.currency, 'amenities', rt.amenities,
          'rooms', (SELECT count(*) FROM rooms r WHERE r.room_type_id = rt.id)
        ) ORDER BY rt.price_per_night) FILTER (WHERE rt.id IS NOT NULL), '[]') AS room_types
       FROM hotels h LEFT JOIN room_types rt ON rt.hotel_id = h.id
       WHERE h.id = $1 GROUP BY h.id`,
      [id],
    );
    if (!rows[0]) throw new NotFoundException('Hotel not found');
    return rows[0];
  }

  async addRoomType(hotelId: number, dto: CreateRoomTypeDto) {
    await this.get(hotelId);
    try {
      const { rows } = await this.db.query(
        `INSERT INTO room_types (hotel_id, name, capacity, price_per_night, currency, amenities)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, hotel_id, name, capacity, price_per_night AS "pricePerNight", currency, amenities`,
        [hotelId, dto.name.trim(), dto.capacity, dto.pricePerNight, dto.currency ?? 'INR', dto.amenities ?? []],
      );
      return rows[0];
    } catch (err) {
      if ((err as { code?: string }).code === '23505') throw new ConflictException('This hotel already has a room type with that name');
      throw err;
    }
  }

  async addRooms(roomTypeId: number, dto: AddRoomsDto) {
    const exists = await this.db.query('SELECT 1 FROM room_types WHERE id = $1', [roomTypeId]);
    if (!exists.rowCount) throw new NotFoundException('Room type not found');
    const { rows } = await this.db.query(
      `INSERT INTO rooms (room_type_id, number)
       SELECT $1, unnest($2::text[])
       ON CONFLICT (room_type_id, number) DO NOTHING
       RETURNING id, number`,
      [roomTypeId, [...new Set(dto.numbers)]],
    );
    return { added: rows.length, rooms: rows };
  }

  /** Room types of a hotel with how many rooms are free for the whole stay, and the stay price. */
  async availability(hotelId: number, q: StayQueryDto) {
    const stay = validateStay(q.checkIn, q.checkOut);
    await this.get(hotelId);
    const { rows } = await this.db.query(
      `SELECT rt.id, rt.name, rt.capacity, rt.price_per_night AS "pricePerNight", rt.currency, rt.amenities,
              count(r.id) FILTER (WHERE NOT ${OVERLAPS('$2', '$3')})::int AS available,
              count(r.id)::int AS total
       FROM room_types rt LEFT JOIN rooms r ON r.room_type_id = rt.id
       WHERE rt.hotel_id = $1 AND rt.capacity >= $4
       GROUP BY rt.id
       ORDER BY rt.price_per_night`,
      [hotelId, stay.checkIn, stay.checkOut, q.guests ?? 1],
    );
    return {
      ...stay,
      guests: q.guests ?? 1,
      roomTypes: rows.map((r) => ({ ...r, totalPrice: r.pricePerNight * stay.nights })),
    };
  }

  /** Hotels (optionally in a city) that have at least one suitable free room, with the cheapest price. */
  async search(q: SearchHotelsDto) {
    const stay = validateStay(q.checkIn, q.checkOut);
    const { rows } = await this.db.query(
      `SELECT h.id, h.name, h.city, h.address,
              min(rt.price_per_night)::int AS "fromPricePerNight", min(rt.currency) AS currency,
              count(r.id)::int AS "availableRooms"
       FROM hotels h
       JOIN room_types rt ON rt.hotel_id = h.id AND rt.capacity >= $4
       JOIN rooms r ON r.room_type_id = rt.id AND NOT ${OVERLAPS('$2', '$3')}
       WHERE ($1::text IS NULL OR lower(h.city) = lower($1))
       GROUP BY h.id
       ORDER BY "fromPricePerNight", h.name
       LIMIT 50`,
      [q.city?.trim() || null, stay.checkIn, stay.checkOut, q.guests ?? 1],
    );
    return { ...stay, guests: q.guests ?? 1, hotels: rows.map((h) => ({ ...h, fromTotalPrice: h.fromPricePerNight * stay.nights })) };
  }
}
