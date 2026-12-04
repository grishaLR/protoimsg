-- How a home looks (its house in the yard, its rooms inside), from the
-- layout record's `style`. NULL: the record has none (the default style).
ALTER TABLE town_layouts ADD COLUMN IF NOT EXISTS style TEXT;
