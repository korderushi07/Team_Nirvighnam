-- TicketNest schema. Runs once when the Postgres container is first created.

CREATE TABLE IF NOT EXISTS events (
    id    SERIAL PRIMARY KEY,
    name  TEXT NOT NULL,
    venue TEXT NOT NULL
);

INSERT INTO events (name, venue) VALUES
    ('Rock Night',            'Main Ground'),
    ('Robo Wars Finals',      'Hall A'),
    ('Closing Ceremony',      'Auditorium');

CREATE TABLE IF NOT EXISTS orders (
    id               SERIAL PRIMARY KEY,
    event_id         INT  NOT NULL REFERENCES events(id),
    seat             TEXT NOT NULL,
    email            TEXT NOT NULL,
    status           TEXT NOT NULL DEFAULT 'paid',
    ticket_status    TEXT NOT NULL DEFAULT 'pending',   -- pending | issued
    ticket_code      TEXT,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    ticket_issued_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS tickets (
    id        SERIAL PRIMARY KEY,
    order_id  INT  NOT NULL REFERENCES orders(id),
    code      TEXT NOT NULL,
    issued_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The healer agent connects with this READ-ONLY role.
-- Database writes are therefore impossible for it (enforced by Postgres, not by a prompt).
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'agent_ro') THEN
        CREATE ROLE agent_ro LOGIN PASSWORD 'agent_ro';
    END IF;
END
$$;

GRANT CONNECT ON DATABASE shop TO agent_ro;
GRANT USAGE ON SCHEMA public TO agent_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO agent_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO agent_ro;
