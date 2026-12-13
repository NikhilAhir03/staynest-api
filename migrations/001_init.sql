-- btree_gist lets an exclusion constraint combine "same room" (=) with "overlapping dates" (&&).
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE users (
  id            BIGSERIAL PRIMARY KEY,
  email         TEXT        NOT NULL UNIQUE,
  name          TEXT        NOT NULL,
  password_hash TEXT        NOT NULL,
  role          TEXT        NOT NULL DEFAULT 'guest' CHECK (role IN ('guest', 'admin')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE hotels (
  id          BIGSERIAL PRIMARY KEY,
  name        TEXT        NOT NULL,
  city        TEXT        NOT NULL,
  address     TEXT        NOT NULL DEFAULT '',
  description TEXT        NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX hotels_city_idx ON hotels (lower(city));

CREATE TABLE room_types (
  id              BIGSERIAL PRIMARY KEY,
  hotel_id        BIGINT  NOT NULL REFERENCES hotels (id) ON DELETE CASCADE,
  name            TEXT    NOT NULL,
  capacity        INTEGER NOT NULL CHECK (capacity BETWEEN 1 AND 10),
  -- Money is stored in minor units (paise / cents) to avoid floating-point errors.
  price_per_night INTEGER NOT NULL CHECK (price_per_night > 0),
  currency        TEXT    NOT NULL DEFAULT 'INR',
  amenities       TEXT[]  NOT NULL DEFAULT '{}',
  UNIQUE (hotel_id, name)
);

CREATE TABLE rooms (
  id           BIGSERIAL PRIMARY KEY,
  room_type_id BIGINT NOT NULL REFERENCES room_types (id) ON DELETE CASCADE,
  number       TEXT   NOT NULL,
  UNIQUE (room_type_id, number)
);

CREATE TABLE bookings (
  id              BIGSERIAL PRIMARY KEY,
  reference       TEXT        NOT NULL UNIQUE,
  user_id         BIGINT      NOT NULL REFERENCES users (id),
  room_id         BIGINT      NOT NULL REFERENCES rooms (id),
  room_type_id    BIGINT      NOT NULL REFERENCES room_types (id),
  check_in        DATE        NOT NULL,
  check_out       DATE        NOT NULL,
  guests          INTEGER     NOT NULL CHECK (guests > 0),
  nights          INTEGER     NOT NULL,
  total_amount    INTEGER     NOT NULL,
  currency        TEXT        NOT NULL,
  status          TEXT        NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'cancelled')),
  idempotency_key TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  cancelled_at    TIMESTAMPTZ,
  CHECK (check_out > check_in),
  -- The core guarantee: a room can never have two confirmed stays that overlap.
  -- '[)' means the check-out day is free, so back-to-back stays are allowed.
  CONSTRAINT no_double_booking EXCLUDE USING gist (
    room_id WITH =,
    daterange(check_in, check_out, '[)') WITH &&
  ) WHERE (status = 'confirmed'),
  -- Retrying a request with the same Idempotency-Key returns the same booking.
  UNIQUE (user_id, idempotency_key)
);
CREATE INDEX bookings_user_idx ON bookings (user_id, created_at DESC);
CREATE INDEX bookings_room_type_idx ON bookings (room_type_id, check_in);
