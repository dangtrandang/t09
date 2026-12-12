ALTER TABLE expeditions ADD COLUMN remaining_trip_ms INTEGER NOT NULL DEFAULT 0;
ALTER TABLE expeditions ADD COLUMN eta_return_utc_ms INTEGER NOT NULL DEFAULT 0;
UPDATE expeditions SET eta_return_utc_ms=started_at_utc_ms+total_duration_ms WHERE eta_return_utc_ms=0;
UPDATE expeditions SET remaining_trip_ms=MAX(0,eta_return_utc_ms-COALESCE(paused_at_utc_ms,started_at_utc_ms)) WHERE phase='WAITING_ORDER' AND remaining_trip_ms=0;
