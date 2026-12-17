-- PitchEdge AI — prediction track record.
-- Safe to run repeatedly: it creates the table if missing and adds any newer columns.

CREATE TABLE IF NOT EXISTS predictions (
  id            SERIAL PRIMARY KEY,
  match_label   TEXT        NOT NULL,
  league        TEXT        NOT NULL,
  tier          TEXT        NOT NULL,
  ai_assessment TEXT        NOT NULL,
  odds          NUMERIC(6, 2) NOT NULL,
  stake_units   INTEGER     NOT NULL DEFAULT 0,
  confidence    INTEGER     NOT NULL,
  result        TEXT        NOT NULL DEFAULT 'PENDING',
  net_units     NUMERIC(8, 2) NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Added in v0.2: link a saved pick to its fixture to prevent duplicates.
ALTER TABLE predictions ADD COLUMN IF NOT EXISTS match_id   TEXT;
ALTER TABLE predictions ADD COLUMN IF NOT EXISTS kickoff    TIMESTAMPTZ;
ALTER TABLE predictions ADD COLUMN IF NOT EXISTS settled_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS predictions_match_id_key
  ON predictions (match_id) WHERE match_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS predictions_created_at_idx ON predictions (created_at DESC);
