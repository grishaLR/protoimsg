-- What people have collected in the districts' shops: indexed from their
-- app.protoimsg.town.collection record (rkey 'self'), item ids only. The
-- record in the owner's repo is authoritative; layouts may place an item
-- only while its owner's collection has it.
CREATE TABLE IF NOT EXISTS town_collections (
  did         TEXT PRIMARY KEY,
  items       JSONB NOT NULL DEFAULT '[]',
  cid         TEXT,
  -- The record's own updatedAt (clamped): newer writes win, whatever order they arrive in.
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  indexed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE town_collections ENABLE ROW LEVEL SECURITY;
