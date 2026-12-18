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

-- Added in v0.6: pending-pick lookup for automated settlement.
CREATE INDEX IF NOT EXISTS predictions_pending_idx
  ON predictions (kickoff) WHERE result = 'PENDING';

-- Added in v0.6: public archive of every live Daily Top-5 and Safe Weekly slip.
-- `slip` is the exact snapshot visitors saw (immutable); `leg_results` holds one
-- { result, finalScore } entry per leg, in the same order, filled in as fixtures finish.
CREATE TABLE IF NOT EXISTS slip_snapshots (
  id              SERIAL PRIMARY KEY,
  kind            TEXT        NOT NULL CHECK (kind IN ('daily', 'weekly')),
  period_key      TEXT        NOT NULL,
  slip            JSONB       NOT NULL,
  leg_results     JSONB       NOT NULL DEFAULT '[]'::jsonb,
  legs_total      INTEGER     NOT NULL DEFAULT 0,
  legs_won        INTEGER     NOT NULL DEFAULT 0,
  legs_lost       INTEGER     NOT NULL DEFAULT 0,
  legs_void       INTEGER     NOT NULL DEFAULT 0,
  status          TEXT        NOT NULL DEFAULT 'PENDING',
  generated_at    TIMESTAMPTZ NOT NULL,
  last_kickoff    TIMESTAMPTZ,
  graded_at       TIMESTAMPTZ,
  last_checked_at TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS slip_snapshots_kind_period_key
  ON slip_snapshots (kind, period_key);
CREATE INDEX IF NOT EXISTS slip_snapshots_generated_at_idx
  ON slip_snapshots (generated_at DESC);
CREATE INDEX IF NOT EXISTS slip_snapshots_pending_idx
  ON slip_snapshots (last_checked_at) WHERE status = 'PENDING';
