-- M14.8: Explicit gender on scavengers, recruit candidates, residents & wanderers + 72h deadline on crime_cases
ALTER TABLE scavengers ADD COLUMN gender TEXT NOT NULL DEFAULT 'male' CHECK(gender IN ('male','female'));
ALTER TABLE recruit_pool_candidates ADD COLUMN gender TEXT NOT NULL DEFAULT 'male' CHECK(gender IN ('male','female'));
ALTER TABLE residents ADD COLUMN gender TEXT NOT NULL DEFAULT 'male' CHECK(gender IN ('male','female'));
ALTER TABLE wanderer_arrivals ADD COLUMN gender TEXT NOT NULL DEFAULT 'male' CHECK(gender IN ('male','female'));
ALTER TABLE crime_cases ADD COLUMN deadline_utc_ms INTEGER;

-- Backfill 72h investigation deadlines on any existing crime cases
UPDATE crime_cases
SET deadline_utc_ms = created_at_utc_ms + 259200000
WHERE deadline_utc_ms IS NULL;

-- Set accurate genders for starter scavengers & portrait-matched recruits
UPDATE scavengers SET gender = 'female' WHERE id = 'scav-cautious' OR portrait_key IN ('scav-cautious','courier','electrician','diverse_01','diverse_03','diverse_05','diverse_07','diverse_09');
UPDATE scavengers SET gender = 'male' WHERE id IN ('scav-pragmatic','scav-reckless','scav-loyal') OR portrait_key IN ('scav-pragmatic','scav-reckless','scav-loyal','field_medic','mechanic','night_guard','diverse_02','diverse_04','diverse_06','diverse_08','diverse_10');

UPDATE recruit_pool_candidates SET gender = 'female' WHERE portrait_key IN ('courier','electrician','diverse_01','diverse_03','diverse_05','diverse_07','diverse_09');
UPDATE recruit_pool_candidates SET gender = 'male' WHERE portrait_key IN ('field_medic','mechanic','night_guard','diverse_02','diverse_04','diverse_06','diverse_08','diverse_10');

-- Auto-repair existing residents & wanderers whose portraits were mismatched before visual audit
UPDATE residents SET gender = 'female', portrait_key = 'diverse_03' WHERE id = 'res-lan-yta' OR name = 'Cô Lan Y Tá';
UPDATE residents SET gender = 'male', portrait_key = 'diverse_06' WHERE id = 'res-minh-khoi' OR name = 'Minh Khôi';
UPDATE residents SET gender = 'male', portrait_key = 'mechanic' WHERE id = 'res-tu-hien' OR name = 'Chú Tư Hiền';
UPDATE residents SET gender = 'male', portrait_key = 'night_guard' WHERE id = 'res-sau-tuong' OR name = 'Bác Sáu Tường';
UPDATE residents SET gender = 'female', portrait_key = 'diverse_01' WHERE name = 'Thảo Nhi';
UPDATE residents SET gender = 'male', portrait_key = 'diverse_02' WHERE name = 'Đức Anh';
UPDATE residents SET gender = 'female', portrait_key = 'diverse_05' WHERE name = 'Hải Yến';
UPDATE residents SET gender = 'male', portrait_key = 'diverse_04' WHERE name = 'Quốc Bảo';
UPDATE residents SET gender = 'male', portrait_key = 'diverse_08' WHERE name = 'Thanh Tùng';
UPDATE residents SET gender = 'female', portrait_key = 'courier' WHERE name = 'Mỹ Linh';
UPDATE residents SET gender = 'male', portrait_key = 'diverse_10' WHERE name = 'Vĩnh Khang';
UPDATE residents SET gender = 'female', portrait_key = 'diverse_09' WHERE name = 'Ngọc Trâm';

UPDATE wanderer_arrivals SET gender = 'female', portrait_key = 'diverse_01' WHERE name = 'Thảo Nhi';
UPDATE wanderer_arrivals SET gender = 'male', portrait_key = 'diverse_02' WHERE name = 'Đức Anh';
UPDATE wanderer_arrivals SET gender = 'female', portrait_key = 'diverse_05' WHERE name = 'Hải Yến';
UPDATE wanderer_arrivals SET gender = 'male', portrait_key = 'diverse_04' WHERE name = 'Quốc Bảo';
UPDATE wanderer_arrivals SET gender = 'male', portrait_key = 'diverse_08' WHERE name = 'Thanh Tùng';
UPDATE wanderer_arrivals SET gender = 'female', portrait_key = 'courier' WHERE name = 'Mỹ Linh';
UPDATE wanderer_arrivals SET gender = 'male', portrait_key = 'diverse_10' WHERE name = 'Vĩnh Khang';
UPDATE wanderer_arrivals SET gender = 'female', portrait_key = 'diverse_09' WHERE name = 'Ngọc Trâm';
