-- 008_event_rich_metadata.sql
-- Add display/editorial columns to events so the frontend can be driven
-- entirely from the backend without bundling static concert data.

ALTER TABLE events
  ADD COLUMN IF NOT EXISTS artist               text        NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS artist_image         text        NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS image                text        NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS image_alt            text        NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS category             text        NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS tagline              text        NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS short_description    text        NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS description          jsonb       NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS venue_city           text        NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS venue_country        text        NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS venue_country_code   char(2)     NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS venue_address        text        NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS venue_capacity       integer,
  ADD COLUMN IF NOT EXISTS doors_open           timestamptz,
  ADD COLUMN IF NOT EXISTS runtime_minutes      integer,
  ADD COLUMN IF NOT EXISTS age_recommendation   text        NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS highlights           jsonb       NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS featured             boolean     NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS featured_line1       text        NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS featured_line2       text        NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS updated_at           timestamptz NOT NULL DEFAULT now();

DROP TRIGGER IF EXISTS events_set_updated_at ON events;
CREATE TRIGGER events_set_updated_at
  BEFORE UPDATE ON events
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
