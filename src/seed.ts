/**
 * Creates an admin account and a few demo hotels:
 *   ADMIN_EMAIL=you@example.com ADMIN_PASSWORD=... npm run seed
 * Safe to run more than once.
 */
import bcrypt from 'bcryptjs';

import { DatabaseService } from './database/database.service.js';

const email = (process.env.ADMIN_EMAIL ?? 'admin@staynest.local').toLowerCase();
const password = process.env.ADMIN_PASSWORD ?? 'change-me-please';

const db = new DatabaseService();
await db.migrate();

await db.query(
  `INSERT INTO users (email, name, password_hash, role) VALUES ($1, 'Admin', $2, 'admin')
   ON CONFLICT (email) DO UPDATE SET role = 'admin'`,
  [email, await bcrypt.hash(password, 10)],
);

const hotels = [
  { name: 'Sea Breeze Residency', city: 'Goa', address: 'Calangute Beach Road', types: [['Standard', 2, 350000, ['101', '102', '103', '104']], ['Deluxe Sea View', 2, 550000, ['201', '202']], ['Family Suite', 4, 900000, ['301']]] },
  { name: 'Hill Crest Lodge', city: 'Manali', address: 'Old Manali Road', types: [['Cozy Double', 2, 280000, ['1', '2', '3']], ['Cottage', 5, 750000, ['C1']]] },
  { name: 'Lakeview Inn', city: 'Udaipur', address: 'Lake Pichola', types: [['Heritage Room', 2, 420000, ['11', '12', '13']]] },
] as const;

let created = 0;
for (const h of hotels) {
  const exists = await db.query('SELECT 1 FROM hotels WHERE name = $1', [h.name]);
  if (exists.rowCount) continue;
  const { rows } = await db.query<{ id: number }>('INSERT INTO hotels (name, city, address) VALUES ($1, $2, $3) RETURNING id', [h.name, h.city, h.address]);
  for (const [name, capacity, price, numbers] of h.types) {
    const t = await db.query<{ id: number }>(
      'INSERT INTO room_types (hotel_id, name, capacity, price_per_night) VALUES ($1, $2, $3, $4) RETURNING id',
      [rows[0].id, name, capacity, price],
    );
    await db.query('INSERT INTO rooms (room_type_id, number) SELECT $1, unnest($2::text[])', [t.rows[0].id, numbers]);
  }
  created++;
}

console.log(`Admin: ${email}. Demo hotels created: ${created}.`);
await db.onModuleDestroy();

