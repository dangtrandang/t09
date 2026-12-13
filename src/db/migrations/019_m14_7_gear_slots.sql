-- Normalize legacy gear slot names to canonical 5 lowercase slots: weapon, helmet, armor, boots, accessory
UPDATE gear_items
SET slot = CASE LOWER(slot)
  WHEN 'utility' THEN 'accessory'
  WHEN 'weapon' THEN 'weapon'
  WHEN 'helmet' THEN 'helmet'
  WHEN 'armor' THEN 'armor'
  WHEN 'boots' THEN 'boots'
  WHEN 'accessory' THEN 'accessory'
  ELSE 'accessory'
END;

-- Unequip duplicate items in the same slot on the same Scavenger (keep the highest-durability one)
UPDATE gear_items
SET is_equipped_by = NULL
WHERE is_equipped_by IS NOT NULL
  AND id NOT IN (
    SELECT keep_id FROM (
      SELECT id AS keep_id,
             ROW_NUMBER() OVER (PARTITION BY world_id, is_equipped_by, slot ORDER BY durability DESC, max_durability DESC, id ASC) AS rn
      FROM gear_items
      WHERE is_equipped_by IS NOT NULL
    )
    WHERE rn = 1
  );
