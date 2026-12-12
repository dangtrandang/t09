ALTER TABLE corpse_beacons ADD COLUMN recovered INTEGER NOT NULL DEFAULT 0 CHECK(recovered IN (0,1));
