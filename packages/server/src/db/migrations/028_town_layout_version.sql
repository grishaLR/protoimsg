-- Which version of the layout rules a stored layout has been brought up to
-- (the record's `version`; 2 = open-plan homes, whose new rooms' starter
-- furniture is added once; 3 = a front-room bed moves to the bedroom).
-- NULL: stored before versions (treated as 1).
ALTER TABLE town_layouts ADD COLUMN IF NOT EXISTS version INTEGER;
