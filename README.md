# StayNest API

[![CI](https://github.com/NikhilAhir03/staynest-api/actions/workflows/ci.yml/badge.svg)](https://github.com/NikhilAhir03/staynest-api/actions/workflows/ci.yml)

A hotel search and booking API in **NestJS** and **PostgreSQL** that can never double-book a room,
even when many people try to book the last room at the same moment.

## What it does

- **Search** hotels by city for your dates and party size, cheapest first, showing only hotels with a free room
- **Availability** per room type: how many rooms are free for the whole stay, and the total price
- **Book** a room type: the API assigns a specific free room and returns a reference like `SN-K7QX2M9P`
- **Cancel** before check-in; cancelled stays free the room immediately
- **Idempotent bookings:** retrying with the same `Idempotency-Key` returns the original booking, even if the retries arrive concurrently
- **Roles:** guests book; admins create hotels, room types and rooms, and see a hotel's bookings for any night
- **OpenAPI docs** at `/docs`

## How double booking is prevented

Checking availability and then inserting is a race: two requests can both see the last room free.
StayNest puts the rule in the database instead:

```sql
CONSTRAINT no_double_booking EXCLUDE USING gist (
  room_id WITH =,
  daterange(check_in, check_out, '[)') WITH &&
) WHERE (status = 'confirmed')
```

Postgres then refuses any confirmed booking whose dates overlap another one for the same room, no
matter how many app servers are running. The `'[)'` range leaves the check-out day free, so
back-to-back stays work.

The booking service tries the free rooms of the requested type one by one, each inside a
`SAVEPOINT`. If a concurrent request took that room first, the insert fails with `23P01`
(exclusion violation) and the next room is tried. If none is left, the API returns `409`.

The test suite proves it: **20 simultaneous requests for a room type with 3 rooms produce exactly 3
bookings (rooms 101, 102, 103) and 17 clean `409`s**, and a SQL check confirms no overlapping stays.

Other details:
- Money is stored in minor units (paise) as integers, never floats
- Dates are calendar dates (`YYYY-MM-DD`), validated as real dates (no `2027-02-30`), not in the past, at most 30 nights and 365 days ahead
- Other people's bookings return `404`, not `403`, so booking ids can't be probed
- SQL migrations run on startup under an advisory lock, so several instances can start at once

## Run it

```bash
docker compose up --build -d
docker compose exec api node dist/seed.js     # admin + 3 demo hotels
open http://localhost:3000/docs
```

The seed's admin login is `admin@staynest.local` / `change-me-please` (set `ADMIN_EMAIL` and
`ADMIN_PASSWORD` to choose your own).

### Example

```bash
API=http://localhost:3000/api
TOKEN=$(curl -s $API/auth/register -H 'Content-Type: application/json' \
  -d '{"email":"asha@example.com","name":"Asha","password":"correct-horse"}' | jq -r .token)

curl -s "$API/hotels?city=Goa&checkIn=2027-01-10&checkOut=2027-01-13&guests=2" | jq
curl -s "$API/hotels/1/availability?checkIn=2027-01-10&checkOut=2027-01-13&guests=2" | jq

curl -s $API/bookings -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: 6f1c2b' \
  -d '{"roomTypeId":1,"checkIn":"2027-01-10","checkOut":"2027-01-13","guests":2}' | jq
```

## Tests

```bash
npm test                                                   # unit: date rules, references, money
TEST_DATABASE_URL=postgres://... npm run test:e2e          # full API on real Postgres
```

The 15 end-to-end tests cover auth and roles, input validation, search and availability, pricing,
overlap rejection and back-to-back stays, the **20-request concurrency test**, the database
rejecting overlaps even when the API is bypassed, concurrent idempotent retries, capacity checks,
cancellation and privacy, admin reports, health and the OpenAPI document.

CI runs them against Postgres 17, then builds the Docker image, seeds it and queries it.

## API

| Method | Path | Auth | |
|---|---|---|---|
| POST | `/api/auth/register`, `/api/auth/login` | – | Returns a JWT |
| GET | `/api/auth/me` | user | |
| GET | `/api/hotels?city&checkIn&checkOut&guests` | – | Hotels with free rooms, cheapest first |
| GET | `/api/hotels/:id` | – | Hotel with room types |
| GET | `/api/hotels/:id/availability?checkIn&checkOut&guests` | – | Free rooms and price per room type |
| POST | `/api/bookings` | user | Optional `Idempotency-Key` header |
| GET | `/api/bookings`, `/api/bookings/:id` | user | Your bookings |
| POST | `/api/bookings/:id/cancel` | user | Before check-in |
| POST | `/api/hotels` | admin | |
| POST | `/api/hotels/:id/room-types` | admin | |
| POST | `/api/room-types/:id/rooms` | admin | `{ "numbers": ["101", "102"] }` |
| GET | `/api/hotels/:id/bookings?date=` | admin | Who is staying on a night |

## Possible extensions

Seasonal and weekend pricing, holds that expire after a few minutes during payment, payments, and
time-zone-aware "today" per hotel.

## License

MIT
