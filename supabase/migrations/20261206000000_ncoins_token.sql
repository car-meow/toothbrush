-- N-Token ownership is shared with group chat so the token badge appears on
-- the holder's name in every group. The client probes for this column and
-- falls back to a token-less experience until the migration is applied.
ALTER TABLE group_members
    ADD COLUMN IF NOT EXISTS ntoken_active boolean NOT NULL DEFAULT false;

ALTER TABLE group_requests
    ADD COLUMN IF NOT EXISTS ntoken_active boolean NOT NULL DEFAULT false;
