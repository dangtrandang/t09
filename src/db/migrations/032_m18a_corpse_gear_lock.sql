ALTER TABLE gear_items ADD COLUMN corpse_beacon_id TEXT DEFAULT NULL;

UPDATE gear_items
SET corpse_beacon_id = (
  SELECT cb.id
  FROM corpse_beacons cb
  WHERE cb.world_id = gear_items.world_id
    AND cb.active = 1
    AND cb.recovered = 0
    AND EXISTS (SELECT 1 FROM json_each(cb.gear_ids_json) je WHERE je.value = gear_items.id)
  LIMIT 1
)
WHERE is_equipped_by IS NULL AND corpse_beacon_id IS NULL;
