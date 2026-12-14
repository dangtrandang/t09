-- M17.2: Remove Pregnancy / Childbirth / F2 Infant mechanics — focus on realistic adult bonds, illness & aging
UPDATE residents
SET is_pregnant = 0,
    pregnancy_partner_id = NULL,
    pregnancy_due_day = NULL,
    child_matures_at_day = NULL,
    birth_traits_json = '[]'
WHERE is_pregnant = 1 OR pregnancy_partner_id IS NOT NULL OR child_matures_at_day IS NOT NULL;

UPDATE residents
SET age = 18,
    life_stage = 'ADULT',
    portrait_key = CASE WHEN gender = 'female' THEN 'diverse_01' ELSE 'diverse_02' END
WHERE age < 18 OR life_stage IN ('INFANT', 'CHILD');

UPDATE resident_relationships
SET relation_label = 'ALLY'
WHERE relation_label IN ('PARENT', 'CHILD');
