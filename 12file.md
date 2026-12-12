DÆ°á»›i Ä‘Ã¢y lÃ  trá»n bá»™ **12 file cáº¥u hÃ¬nh `content/world/*.yaml`** Ä‘Ã£ Ä‘Æ°á»£c Ä‘á»“ng bá»™ chÃ©o 100% (`item_id`, `zone_id`, `building_id`, giá»›i háº¡n kÃ½ tá»± ESP32, cÃ´ng thá»©c chá»‘ng soft-lock tá»« `01` vÃ  `03`). Báº¡n chá»‰ cáº§n lÆ°u Ä‘Ãºng tÃªn vÃ o thÆ° má»¥c `content/world/` rá»“i Ä‘Æ°a cÃ¹ng `GAME_BUILD_SPEC.md` cho Antigravity.

---

### 1. `content/world/resources.yaml`
```yaml
time:
  game_day_real_hours: 24
  heartbeat_hour_gmt7: 6
  field_timeout_hours: 12
  strategic_timeout_hours: 24

starting_resources:
  water: 50
  food: 50
  power: 55
  defense: 25

caps:
  water_max: 100
  food_max: 100
  power_max: 100
  base_defense_max: 40 # Cá»™ng thÃªm defense_max_bonus tá»« solar_grid (Lv1 +15 => 55)

daily_base_drain:
  water: 10
  food: 10
  power: 8
  defense: 0 # defense khÃ´ng tá»± tá»¥t/há»“i thá»¥ Ä‘á»™ng

hibernation:
  floor: 10
  wake_threshold: 20
  flags: [water_stasis, power_stasis, food_stasis]
  aggregate_flag: is_hibernating # derived any(stasis flags)
  hysteresis:
    water_stasis: { on_at_or_below: 10, off_at_or_above: 20, lock: [water_consuming_production, water_consuming_recovery] }
    power_stasis: { on_at_or_below: 10, off_at_or_above: 20, lock: [power_consuming_buildings, building_upgrade, building_expansion] }
    food_stasis: { on_at_or_below: 10, off_at_or_above: 20, stamina_cap: 60, lock: [dispatch_tier_3, dispatch_tier_4] }

fortify_base:
  cost:
    items:
      scrap_metal: 3
    power: 4
  defense_gain: 8

starter_inventory:
  clean_water: 2
  canned_food: 2
  herbal_medkit: 1
  scrap_metal: 6
  cloth: 4
  repair_kit: 1

starter_scavenger:
  hp: 100
  stamina: 100
  radiation: 0
  morale: 75
```

---

### 2. `content/world/buildings.yaml`
```yaml
buildings:
  radio_station:
    name: "Tráº¡m Radio"
    levels:
      1: { unlock_tier: 1, hidden_signal_bonus_pct: 0 }
      2: { unlock_tier: 2, hidden_signal_bonus_pct: 5, upgrade_cost: { items: { scrap_metal: 8, cloth: 4 }, power: 10 } }
      3: { unlock_tier: 3, hidden_signal_bonus_pct: 10, upgrade_cost: { items: { scrap_metal: 12, electronic_parts: 5, battery_cell: 2 }, power: 16 } }
      4: { unlock_tier: 4, hidden_signal_bonus_pct: 15, upgrade_cost: { items: { alloy_plate: 6, electronic_parts: 8, battery_cell: 4 }, power: 24 } }

  water_purifier:
    name: "MÃ¡y Lá»c NÆ°á»›c"
    levels:
      1: { water_per_day: 4, rad_clean_per_hour: 0 }
      2: { water_per_day: 8, rad_clean_per_hour: 0, upgrade_cost: { items: { scrap_metal: 7, cloth: 5 }, power: 8 } }
      3: { water_per_day: 13, rad_clean_per_hour: 5, upgrade_cost: { items: { scrap_metal: 10, electronic_parts: 4, alloy_plate: 2 }, power: 14 } }
      4: { water_per_day: 18, rad_clean_per_hour: 8, upgrade_cost: { items: { alloy_plate: 6, electronic_parts: 6, energy_core: 1 }, power: 20 } }

  hydroponic_garden:
    name: "VÆ°á»n Thá»§y Canh"
    levels:
      1: { food_per_day: 4 }
      2: { food_per_day: 8, upgrade_cost: { items: { scrap_metal: 6, cloth: 6 }, power: 8 } }
      3: { food_per_day: 12, upgrade_cost: { items: { scrap_metal: 10, electronic_parts: 4, clean_water: 3 }, power: 14 } }
      4: { food_per_day: 17, upgrade_cost: { items: { alloy_plate: 5, electronic_parts: 5, energy_core: 1 }, power: 20 } }

  workbench:
    name: "BÃ n Cháº¿ Táº¡o"
    levels:
      1: { max_recipe_tier: 1, repair_discount_pct: 0 }
      2: { max_recipe_tier: 2, repair_discount_pct: 0, upgrade_cost: { items: { scrap_metal: 8, cloth: 4 }, power: 8 } }
      3: { max_recipe_tier: 3, repair_discount_pct: 20, upgrade_cost: { items: { alloy_plate: 4, electronic_parts: 5, scrap_metal: 8 }, power: 14 } }
      4: { max_recipe_tier: 4, repair_discount_pct: 35, upgrade_cost: { items: { alloy_plate: 8, electronic_parts: 7, energy_core: 1 }, power: 22 } }

  solar_grid:
    name: "LÆ°á»›i Pin & PhÃ²ng Thá»§"
    levels:
      1: { power_per_day: 6, defense_max_bonus: 15 }
      2: { power_per_day: 11, defense_max_bonus: 30, upgrade_cost: { items: { scrap_metal: 8, battery_cell: 2, electronic_parts: 3 }, power: 6 } }
      3: { power_per_day: 16, defense_max_bonus: 45, upgrade_cost: { items: { alloy_plate: 5, battery_cell: 4, electronic_parts: 6 }, power: 10 } }
      4: { power_per_day: 22, defense_max_bonus: 60, upgrade_cost: { items: { alloy_plate: 8, battery_cell: 6, energy_core: 1 }, power: 14 } }

condition_rules:
  damaged_output_multiplier: 0.5
  contaminated_output_multiplier: 0.5
  repair_costs:
    DAMAGED:
      1: { items: { scrap_metal: 3 }, power: 3 }
      2: { items: { scrap_metal: 4 }, power: 4 }
      3: { items: { scrap_metal: 5 }, power: 5 }
      4: { items: { scrap_metal: 6 }, power: 6 }
    CONTAMINATED:
      1: { items: { clean_water: 1, cloth: 2 }, power: 2 }
      2: { items: { clean_water: 2, cloth: 3 }, power: 2 }
      3: { items: { clean_water: 2, cloth: 4 }, power: 2 }
      4: { items: { clean_water: 3, cloth: 5 }, power: 2 }
```

---

### 3. `content/world/items.yaml`
```yaml
items:
  # Nhu yáº¿u pháº©m & Há»“i phá»¥c
  clean_water:
    name: "NÆ°á»›c sáº¡ch Ä‘Ã³ng chai"
    category: "consumable"
    effects: { base_water: 12, stamina: 10 }
  canned_food:
    name: "Äá»“ há»™p dá»± trá»¯"
    category: "consumable"
    effects: { base_food: 12, stamina: 12, morale: 5 }
  herbal_medkit:
    name: "Bá»™ sÆ¡ cá»©u tháº£o dÆ°á»£c"
    category: "consumable"
    effects: { hp: 30 }
  rad_away:
    name: "Thuá»‘c giáº£i xáº¡"
    category: "consumable"
    effects: { radiation: -35, hp: 5 }
  stim_coffee:
    name: "CÃ  phÃª Ä‘áº·c dÃ£ chiáº¿n"
    category: "consumable"
    effects: { stamina: 25, morale: 10 }

  # NguyÃªn liá»‡u cháº¿ táº¡o
  scrap_metal:
    name: "Pháº¿ liá»‡u kim loáº¡i"
    category: "material"
  cloth:
    name: "Váº£i báº¡t & BÄƒng gáº¡c"
    category: "material"
  electronic_parts:
    name: "Linh kiá»‡n Ä‘iá»‡n tá»­"
    category: "material"
  battery_cell:
    name: "Cell pin lÆ°u trá»¯"
    category: "material"
    effects: { base_power: 15 }
  alloy_plate:
    name: "ThÃ©p há»£p kim"
    category: "material"
  energy_core:
    name: "LÃµi nÄƒng lÆ°á»£ng"
    category: "material"
    effects: { base_power: 40 }

  # Má»Ÿ khÃ³a & Sá»­a chá»¯a
  filter_mask:
    name: "Máº·t náº¡ lá»c khÃ­ Ä‘á»™c"
    category: "unlock_gear"
  rad_suit:
    name: "Äá»“ báº£o há»™ chá»‘ng xáº¡"
    category: "unlock_gear"
  repair_kit:
    name: "Bá»™ Ä‘á»“ nghá» sá»­a trang bá»‹"
    category: "tool"
    effects: { repair_gear_durability: 12 }

  # Máº£nh Ä‘áº·c biá»‡t & Cá»‘t truyá»‡n
  map_fragment:
    name: "Máº£nh báº£n Ä‘á»“ khu vá»±c"
    category: "special"
  story_tape:
    name: "BÄƒng ghi Ã¢m NgÃ y Táº¯t LÆ°á»›i"
    category: "special"

  # NguyÃªn liá»‡u sinh há»c Phase 2 (rá»›t tá»« 2 há»‡ Ä‘e dá»a mÃ´i trÆ°á»ng)
  mutant_tissue:
    name: "MÃ´ sinh há»c biáº¿n dá»‹"
    category: "bio_material"
  mutant_herb:
    name: "Tháº£o dÆ°á»£c Ä‘á»™t biáº¿n"
    category: "bio_material"
```

---

### 4. `content/world/recipes.yaml`
```yaml
recipes:
  craft_herbal_medkit:
    workbench_tier: 1
    output_item: "herbal_medkit"
    output_qty: 1
    ingredients: { cloth: 3, scrap_metal: 1 }
    power_cost: 0 # Báº¯t buá»™c 0 power Ä‘á»ƒ chá»‘ng soft-lock há»“i HP khi háº¿t Ä‘iá»‡n

  craft_repair_kit:
    workbench_tier: 1
    output_item: "repair_kit"
    output_qty: 1
    ingredients: { scrap_metal: 3, cloth: 2 }
    power_cost: 2

  craft_stim_coffee:
    workbench_tier: 1
    output_item: "stim_coffee"
    output_qty: 1
    ingredients: { canned_food: 1, clean_water: 1 }
    power_cost: 1

  craft_bio_medkit:
    workbench_tier: 1
    output_item: "herbal_medkit"
    output_qty: 2
    ingredients: { mutant_tissue: 1, cloth: 2 }
    power_cost: 1

  craft_rad_away_bio:
    workbench_tier: 2
    output_item: "rad_away"
    output_qty: 1
    ingredients: { mutant_herb: 2, clean_water: 1 }
    power_cost: 2

  craft_filter_mask:
    workbench_tier: 2
    output_item: "filter_mask"
    output_qty: 1
    ingredients: { scrap_metal: 4, cloth: 4, electronic_parts: 2 }
    power_cost: 5

  craft_rad_suit:
    workbench_tier: 3
    output_item: "rad_suit"
    output_qty: 1
    ingredients: { alloy_plate: 4, cloth: 4, electronic_parts: 3, filter_mask: 1 }
    power_cost: 10
```

---

### 5. `content/world/zones.yaml`
```yaml
zones:
  old_tenement:
    name: "Khu Táº­p Thá»ƒ CÅ©"
    tier: 1
    duration_min: 15
    stamina_cost: 15
    radiation_gain: 2
    encounter_chance: 0.40
    needs_climbing: false
    unlock_requires: { radio_station_level: 1 }
    threat_exposure: { mutant_beast: 10, mutant_flora: 4, roaming_raiders: 0 }
    loot_table:
      - { item_id: "scrap_metal", min: 2, max: 4, weight: 35 }
      - { item_id: "cloth", min: 2, max: 4, weight: 30 }
      - { item_id: "clean_water", min: 1, max: 2, weight: 18 }
      - { item_id: "canned_food", min: 1, max: 1, weight: 12 }
      - { item_id: "map_fragment", min: 1, max: 1, weight: 5 }

  abandoned_market:
    name: "Chá»£ Äáº§u Má»‘i Hoang"
    tier: 1
    duration_min: 20
    stamina_cost: 18
    radiation_gain: 4
    encounter_chance: 0.45
    needs_climbing: false
    unlock_requires: { radio_station_level: 1 }
    threat_exposure: { mutant_beast: 8, mutant_flora: 8, roaming_raiders: 2 }
    loot_table:
      - { item_id: "canned_food", min: 1, max: 3, weight: 32 }
      - { item_id: "clean_water", min: 1, max: 2, weight: 25 }
      - { item_id: "cloth", min: 1, max: 3, weight: 20 }
      - { item_id: "scrap_metal", min: 1, max: 2, weight: 15 }
      - { item_id: "map_fragment", min: 1, max: 1, weight: 8 }

  field_hospital:
    name: "Bá»‡nh Viá»‡n DÃ£ Chiáº¿n"
    tier: 2
    duration_min: 30
    stamina_cost: 24
    radiation_gain: 8
    encounter_chance: 0.55
    needs_climbing: false
    unlock_requires: { radio_station_level: 2 }
    threat_exposure: { mutant_beast: 4, mutant_flora: 12, roaming_raiders: 5 }
    loot_table:
      - { item_id: "herbal_medkit", min: 1, max: 2, weight: 30 }
      - { item_id: "rad_away", min: 1, max: 2, weight: 24 }
      - { item_id: "cloth", min: 2, max: 4, weight: 22 }
      - { item_id: "electronic_parts", min: 1, max: 2, weight: 14 }
      - { item_id: "story_tape", min: 1, max: 1, weight: 10 }

  power_substation:
    name: "Tráº¡m Biáº¿n Ãp"
    tier: 2
    duration_min: 35
    stamina_cost: 28
    radiation_gain: 7
    encounter_chance: 0.55
    needs_climbing: false
    unlock_requires: { radio_station_level: 2, consume_or_have_item: { item_id: "map_fragment", qty: 1 } }
    threat_exposure: { mutant_beast: 6, mutant_flora: 2, roaming_raiders: 12 }
    loot_table:
      - { item_id: "electronic_parts", min: 2, max: 4, weight: 36 }
      - { item_id: "battery_cell", min: 1, max: 2, weight: 26 }
      - { item_id: "scrap_metal", min: 2, max: 4, weight: 24 }
      - { item_id: "map_fragment", min: 1, max: 1, weight: 14 }

  flooded_metro:
    name: "Háº§m Metro Ngáº­p NÆ°á»›c"
    tier: 3
    duration_min: 45
    stamina_cost: 34
    radiation_gain: 14
    encounter_chance: 0.70
    needs_climbing: false
    unlock_requires: { radio_station_level: 3, require_item: { item_id: "filter_mask", qty: 1 } }
    threat_exposure: { mutant_beast: 12, mutant_flora: 12, roaming_raiders: 4 }
    loot_table:
      - { item_id: "electronic_parts", min: 2, max: 4, weight: 28 }
      - { item_id: "alloy_plate", min: 1, max: 3, weight: 24 }
      - { item_id: "map_fragment", min: 1, max: 1, weight: 18 }
      - { item_id: "battery_cell", min: 1, max: 2, weight: 18 }
      - { item_id: "story_tape", min: 1, max: 1, weight: 12 }

  container_port:
    name: "Cáº£ng Container"
    tier: 3
    duration_min: 55
    stamina_cost: 38
    radiation_gain: 12
    encounter_chance: 0.70
    needs_climbing: true
    unlock_requires: { radio_station_level: 3, require_item: { item_id: "map_fragment", qty: 2 } }
    threat_exposure: { mutant_beast: 10, mutant_flora: 2, roaming_raiders: 15 }
    loot_table:
      - { item_id: "alloy_plate", min: 2, max: 4, weight: 32 }
      - { item_id: "battery_cell", min: 1, max: 3, weight: 24 }
      - { item_id: "canned_food", min: 2, max: 4, weight: 22 }
      - { item_id: "electronic_parts", min: 2, max: 3, weight: 14 }
      - { item_id: "story_tape", min: 1, max: 1, weight: 8 }

  research_lab:
    name: "Khu NghiÃªn Cá»©u Bá» Hoang"
    tier: 4
    duration_min: 75
    stamina_cost: 42
    radiation_gain: 20
    encounter_chance: 0.85
    needs_climbing: false
    unlock_requires: { radio_station_level: 4, require_item: { item_id: "rad_suit", qty: 1 } }
    threat_exposure: { mutant_beast: 6, mutant_flora: 14, roaming_raiders: 14 }
    loot_table:
      - { item_id: "energy_core", min: 1, max: 1, weight: 22 }
      - { item_id: "alloy_plate", min: 2, max: 4, weight: 28 }
      - { item_id: "rad_away", min: 1, max: 2, weight: 20 }
      - { item_id: "electronic_parts", min: 2, max: 4, weight: 15 }
      - { item_id: "story_tape", min: 1, max: 1, weight: 15 }

  broadcast_tower:
    name: "ThÃ¡p PhÃ¡t SÃ³ng Táº§ng Cao"
    tier: 4
    duration_min: 90
    stamina_cost: 45
    radiation_gain: 18
    encounter_chance: 0.90
    needs_climbing: true
    unlock_requires: { radio_station_level: 4, require_item: { item_id: "story_tape", qty: 3 } }
    threat_exposure: { mutant_beast: 12, mutant_flora: 4, roaming_raiders: 16 }
    loot_table:
      - { item_id: "energy_core", min: 1, max: 2, weight: 28 }
      - { item_id: "battery_cell", min: 2, max: 4, weight: 26 }
      - { item_id: "alloy_plate", min: 2, max: 4, weight: 26 }
      - { item_id: "story_tape", min: 1, max: 1, weight: 20 }
```

---

### 6. `content/world/gear.yaml`
```yaml
slots: ["weapon", "armor", "accessory"]

rarities:
  common:   { affix_min: 1, affix_max: 1, max_durability: 20 }
  uncommon: { affix_min: 2, affix_max: 2, max_durability: 28 }
  rare:     { affix_min: 2, affix_max: 3, max_durability: 36 }
  epic:     { affix_min: 3, affix_max: 4, max_durability: 45 }

affixes:
  combat_power:    { min: 5, max: 28, stack: "additive", cap: 70 }
  evasion:         { min: 4, max: 22, stack: "additive", cap: 55 }
  rad_resist:      { min: 6, max: 35, stack: "additive", cap: 80 }
  loot_bonus:      { min: 5, max: 25, stack: "additive", cap: 65 }
  rare_find:       { min: 3, max: 18, stack: "additive", cap: 45 }
  speed_boost:     { min: -20, max: -4, stack: "additive", cap: -45 } # Ã‚m = giáº£m thá»i gian Ä‘i
  durability_save: { min: 8, max: 30, stack: "additive", cap: 70 }

durability_wear:
  normal_trip: [1, 2]
  combat_extra: [1, 2]
```

---

### 7. `content/world/backgrounds.yaml`
```yaml
backgrounds:
  electrician:
    name: "Thá»£ Ä‘iá»‡n lÆ°á»›i"
    modifiers:
      substation_risk_reduction_pct: 10
      electric_loot_bonus_pct: 25
      bio_rad_resist_pct: -10
    radio_tone: "Ká»¹ thuáº­t, ngáº¯n gá»n, hay nháº¯c thÃ´ng sá»‘ Ä‘iá»‡n Ã¡p vÃ  Ä‘áº¥u ná»‘i."

  field_medic:
    name: "Y tÃ¡ dÃ£ chiáº¿n"
    modifiers:
      med_heal_bonus_pct: 30
      safe_trip_hp_regen: 5
      extra_loot_slots: -1
    radio_tone: "BÃ¬nh tÄ©nh, chÃº Ã½ nhá»‹p thá»Ÿ vÃ  dáº¥u hiá»‡u nhiá»…m xáº¡."

  courier:
    name: "TÃ i xáº¿ giao hÃ ng"
    modifiers:
      expedition_time_pct: -15
      combat_power_pct: -10
    radio_tone: "Nhanh nháº£u, thá»±c dá»¥ng, hay Ä‘Ã¹a nháº¹ dá»c Ä‘Æ°á»ng."

  mechanic:
    name: "Thá»£ cÆ¡ khÃ­"
    modifiers:
      durability_wear_reduction_pct: 25
      repair_bonus_pct: 25
      rest_water_cost_pct: 15
    radio_tone: "Cá»™c lá»‘c, tháº³ng tháº¯n, coi trá»ng Ä‘á»™ bá»n Ä‘á»“ nghá»."

  night_guard:
    name: "Cá»±u báº£o vá»‡ Ä‘Ãªm"
    modifiers:
      ambush_evasion_pct: 15
      bad_weather_morale_bonus: 5
      climbing_time_pct: 10
    radio_tone: "Cáº£nh giÃ¡c cao, bÃ¡o rÃµ gÃ³c khuáº¥t vÃ  lá»‘i thoÃ¡t hiá»ƒm."
```

---

### 8. `content/world/weather_p2.yaml`
```yaml
weather_codes:
  CLEAR_SIGNAL:
    name: "SÃ³ng Trá»i Trong"
    esp_bulletin: "Báº§u trá»i quang, sÃ³ng ngáº¯n rÃµ nÃ©t. TÃ­n hiá»‡u tá»« thÃ nh phá»‘ cáº£ng á»•n Ä‘á»‹nh."
    web_bulletin: "Lá»›p bá»¥i cao táº§ng láº¯ng xuá»‘ng sau Ä‘Ãªm láº·ng giÃ³. Tráº¡m Radio thu tÃ­n hiá»‡u á»•n Ä‘á»‹nh, cÃ¡c tá»• thÃ¡m hiá»ƒm dá»… quan sÃ¡t Ä‘á»‹a hÃ¬nh hÆ¡n."
    modifiers:
      power_delta: 2
      water_delta: 0
      food_delta: 0
      stamina_cap_delta: 0
      rad_per_leg_delta: 0
      loot_bonus_pct: 0
      expedition_time_pct: -5
      threat_bias: { mutant_beast: 0, mutant_flora: 0, roaming_raiders: 0 }
      combat_modifiers: { beastPowerPct: 0, floraRadPct: 0, raiderAggroPct: 0 }

  SOLAR_FLARE:
    name: "BÃ£o Máº·t Trá»i Nháº¹"
    esp_bulletin: "Náº¯ng gáº¯t báº¥t thÆ°á»ng, pin máº·t trá»i tÄƒng máº¡nh nhÆ°ng dá»… máº¥t sá»©c."
    web_bulletin: "Chá»‰ sá»‘ bá»©c xáº¡ nhiá»‡t tÄƒng Ä‘á»™t biáº¿n vÃ o ban trÆ°a. LÆ°á»›i pin máº·t trá»i náº¡p vÆ°á»£t má»©c, nhÆ°ng thÃº hoang ngoÃ i bÃ£i rÃ¡c trá»Ÿ nÃªn hung hÄƒng."
    modifiers:
      power_delta: 4
      water_delta: -1
      food_delta: 0
      stamina_cap_delta: -15
      rad_per_leg_delta: 2
      loot_bonus_pct: 0
      expedition_time_pct: 0
      threat_bias: { mutant_beast: 8, mutant_flora: 0, roaming_raiders: 0 }
      combat_modifiers: { beastPowerPct: 12, floraRadPct: 0, raiderAggroPct: 0 }

  TOXIC_FOG:
    name: "SÆ°Æ¡ng Äá»™c Táº§ng Tháº¥p"
    esp_bulletin: "SÆ°Æ¡ng xÃ¡m phá»§ kÃ­n cá»­a xáº£. BÃ o tá»­ náº¥m phÃ¡t tÃ¡n máº¡nh."
    web_bulletin: "Lá»›p sÆ°Æ¡ng mÃ¹ Ä‘áº·c quÃ¡nh mÃ¹i hÃ³a cháº¥t trÃ´i tá»« vÃ¹ng cÃ´ng nghiá»‡p cÅ© vá» cáº£ng, kÃ­ch thÃ­ch rÃªu vÃ  náº¥m biáº¿n dá»‹ sinh sÃ´i quanh Ä‘Æ°á»ng á»‘ng."
    modifiers:
      power_delta: 0
      water_delta: -1
      food_delta: 0
      stamina_cap_delta: 0
      rad_per_leg_delta: 4
      loot_bonus_pct: 0
      expedition_time_pct: 10
      threat_bias: { mutant_beast: 0, mutant_flora: 12, roaming_raiders: 0 }
      combat_modifiers: { beastPowerPct: 0, floraRadPct: 18, raiderAggroPct: 0 }

  ACID_RAIN:
    name: "MÆ°a Axit Nháº¹"
    esp_bulletin: "MÆ°a xÃ¡m Äƒn mÃ²n mÃ¡i tÃ´n, dá»… bÃ¡m báº©n Ä‘Æ°á»ng á»‘ng lá»c nÆ°á»›c."
    web_bulletin: "CÆ¡n mÆ°a mang tro bá»¥i tá»« táº§ng mÃ¢y tháº¥p gÃ¢y rá»‰ sÃ©t nhanh vÃ  Ä‘áº©y bÃ o tá»­ thá»±c váº­t vÃ o sÃ¢u trong cÃ¡c khe há»Ÿ cÃ´ng trÃ¬nh."
    modifiers:
      power_delta: -2
      water_delta: 0
      food_delta: -1
      stamina_cap_delta: -5
      rad_per_leg_delta: 3
      loot_bonus_pct: 0
      expedition_time_pct: 10
      threat_bias: { mutant_beast: 0, mutant_flora: 10, roaming_raiders: 0 }
      combat_modifiers: { beastPowerPct: 0, floraRadPct: 15, raiderAggroPct: 0 }

  SCAVENGER_BOOM:
    name: "NgÃ y Vá»¥ Thu Bá»™i"
    esp_bulletin: "GiÃ³ láº·ng, nhiá»u khoang container cÅ© lá»™ ra sau Ä‘á»£t sáº¡t lá»Ÿ."
    web_bulletin: "NÆ°á»›c sÃ´ng rÃºt nháº¹ lÃ m lá»™ ra nhiá»u bÃ£i pháº¿ liá»‡u vÃ  cá»­a hÃ ng bá»‹ niÃªm phong tá»« NgÃ y Táº¯t LÆ°á»›i. CÆ¡ há»™i gom Ä‘á»“ hiáº¿m tÄƒng cao."
    modifiers:
      power_delta: 0
      water_delta: 0
      food_delta: 0
      stamina_cap_delta: 0
      rad_per_leg_delta: 0
      loot_bonus_pct: 18
      expedition_time_pct: 0
      threat_bias: { mutant_beast: 2, mutant_flora: 0, roaming_raiders: 4 }
      combat_modifiers: { beastPowerPct: 0, floraRadPct: 0, raiderAggroPct: 0 }

  RAIDER_ALERT:
    name: "BÃ¡o Äá»™ng Phiáº¿n QuÃ¢n"
    esp_bulletin: "Báº¯t Ä‘Æ°á»£c táº§n sá»‘ láº¡ gáº§n cáº§u cáº£ng. ToÃ¡n vÅ© trang Ä‘ang tuáº§n tra."
    web_bulletin: "Tráº¡m Radio cháº·n Ä‘Æ°á»£c liÃªn láº¡c mÃ£ hÃ³a sÆ¡ sÃ i cá»§a cÃ¡c nhÃ³m cÆ°á»›p dá»c trá»¥c Ä‘Æ°á»ng lá»›n. ChÃºng Ä‘ang tÃ¬m nguá»“n pin vÃ  lÆ°Æ¡ng thá»±c."
    modifiers:
      power_delta: 0
      water_delta: 0
      food_delta: 0
      stamina_cap_delta: 0
      rad_per_leg_delta: 0
      loot_bonus_pct: 5
      expedition_time_pct: 5
      threat_bias: { mutant_beast: 0, mutant_flora: 0, roaming_raiders: 14 }
      combat_modifiers: { beastPowerPct: 0, floraRadPct: 0, raiderAggroPct: 20 }

  POWER_SURGE:
    name: "QuÃ¡ Ãp Táº§ng Äiá»‡n Ly"
    esp_bulletin: "Nhiá»…u tá»« tÃ­ch Ä‘iá»‡n giÃºp lÆ°á»›i pin tÄƒng Ã¡p, dá»… kÃ­ch hoáº¡t thÃº hoang."
    web_bulletin: "Dao Ä‘á»™ng Ä‘iá»‡n tá»« nháº¹ á»Ÿ táº§ng khÃ­ quyá»ƒn mang láº¡i nguá»“n Ä‘iá»‡n dá»“i dÃ o hÆ¡n cho tá»¥ lÆ°u trá»¯, nhÆ°ng lÃ m nhiá»…u cáº£m biáº¿n ngoÃ i cá»­a háº§m."
    modifiers:
      power_delta: 5
      water_delta: 0
      food_delta: 0
      stamina_cap_delta: 0
      rad_per_leg_delta: 1
      loot_bonus_pct: 0
      expedition_time_pct: 0
      threat_bias: { mutant_beast: 6, mutant_flora: 0, roaming_raiders: 0 }
      combat_modifiers: { beastPowerPct: 10, floraRadPct: 0, raiderAggroPct: 0 }

  SUPPLY_SCARCITY:
    name: "NgÃ y Khan Hiáº¿m"
    esp_bulletin: "Khu vá»±c ngoÃ i bá»‹ quÃ©t sáº¡ch. Nguá»“n thu váº­t tÆ° hÃ´m nay giáº£m sÃºt."
    web_bulletin: "CÃ¡c nhÃ³m lÆ°u láº¡c Ä‘Ã£ cÃ n quÃ©t qua tuyáº¿n phá»‘ chÃ­nh tá»« Ä‘Ãªm qua, khiáº¿n lÆ°á»£ng nhu yáº¿u pháº©m cÃ²n sÃ³t láº¡i á»Ÿ máº·t Ä‘áº¥t sá»¥t giáº£m rÃµ rá»‡t."
    modifiers:
      power_delta: 0
      water_delta: -1
      food_delta: -1
      stamina_cap_delta: 0
      rad_per_leg_delta: 0
      loot_bonus_pct: -15
      expedition_time_pct: 5
      threat_bias: { mutant_beast: 0, mutant_flora: 0, roaming_raiders: 6 }
      combat_modifiers: { beastPowerPct: 0, floraRadPct: 0, raiderAggroPct: 10 }

  STATIC_STORM:
    name: "BÃ£o Nhiá»…u SÃ³ng"
    esp_bulletin: "Nhiá»…u tráº¯ng phá»§ sÃ³ng ngáº¯n. Di chuyá»ƒn ngoÃ i trá»i cháº­m vÃ  tá»‘n pin."
    web_bulletin: "Bá»©c xáº¡ tÄ©nh Ä‘iá»‡n lÃ m mÃ¹ táº¡m thá»i radar thÃ´ sÆ¡ vÃ  kÃ©o dÃ i thá»i gian Ä‘á»‹nh hÆ°á»›ng ngoÃ i thá»±c Ä‘á»‹a."
    modifiers:
      power_delta: -2
      water_delta: 0
      food_delta: 0
      stamina_cap_delta: -10
      rad_per_leg_delta: 2
      loot_bonus_pct: 0
      expedition_time_pct: 15
      threat_bias: { mutant_beast: 4, mutant_flora: 4, roaming_raiders: 4 }
      combat_modifiers: { beastPowerPct: 5, floraRadPct: 5, raiderAggroPct: 5 }

  COOL_BREEZE:
    name: "GiÃ³ MÃ¡t Ven SÃ´ng"
    esp_bulletin: "KhÃ´ng khÃ­ sáº¡ch hiáº¿m hoi. Há»“i sá»©c tá»‘t, giáº£m tÃ­ch tá»¥ nhiá»…m xáº¡."
    web_bulletin: "GiÃ³ Ä‘Ã´ng nam thá»•i tan lá»›p bá»¥i má»‹n quanh khu táº­p thá»ƒ cÅ©, giÃºp thá»§y canh phÃ¡t triá»ƒn á»•n Ä‘á»‹nh vÃ  giáº£m má»‡t má»i cho ngÆ°á»i ra ngoÃ i."
    modifiers:
      power_delta: 1
      water_delta: 2
      food_delta: 2
      stamina_cap_delta: 0
      rad_per_leg_delta: -2
      loot_bonus_pct: 5
      expedition_time_pct: -10
      threat_bias: { mutant_beast: -3, mutant_flora: -3, roaming_raiders: -2 }
      combat_modifiers: { beastPowerPct: -5, floraRadPct: -5, raiderAggroPct: 0 }

  BLACK_MARKET:
    name: "PhiÃªn Chá»£ Ngáº§m"
    esp_bulletin: "CÃ¡c tay buÃ´n dá»±ng lá»u táº¡m á»Ÿ chá»£ cÅ©. Nhiá»u giao dá»‹ch láº«n trinh sÃ¡t."
    web_bulletin: "ÄÃ¨n dáº§u le lÃ³i á»Ÿ rÃ¬a chá»£ Ä‘áº§u má»‘i bÃ¡o hiá»‡u ngÃ y trao Ä‘á»•i báº¥t thÃ nh vÄƒn. CÆ¡ há»™i kiáº¿m Ä‘á»“ hiáº¿m tÄƒng lÃªn nhÆ°ng bá»n cÆ°á»›p cÅ©ng theo dÃµi sÃ¡t."
    modifiers:
      power_delta: 0
      water_delta: 0
      food_delta: 0
      stamina_cap_delta: 0
      rad_per_leg_delta: 0
      loot_bonus_pct: 12
      expedition_time_pct: 0
      threat_bias: { mutant_beast: 0, mutant_flora: 0, roaming_raiders: 10 }
      combat_modifiers: { beastPowerPct: 0, floraRadPct: 0, raiderAggroPct: 12 }

  ANOMALY_SPIKE:
    name: "Dá»‹ ThÆ°á»ng Sinh Há»c"
    esp_bulletin: "Äá»™ rung dÆ°á»›i cá»‘ng ngáº§m tÄƒng. ÄÃ n thÃº biáº¿n dá»‹ cÃ³ dáº¥u hiá»‡u kÃ­ch Ä‘á»™ng."
    web_bulletin: "Cáº£m biáº¿n Ä‘á»‹a cháº¥n cÅ© dÆ°á»›i tráº¡m bÆ¡m ghi nháº­n nhiá»u chuyá»ƒn Ä‘á»™ng báº¥t thÆ°á»ng. ThÃº vÃ  thá»±c váº­t Ä‘á»™t biáº¿n Ä‘á»u hoáº¡t Ä‘á»™ng máº¡nh hÆ¡n bÃ¬nh thÆ°á»ng."
    modifiers:
      power_delta: 0
      water_delta: 0
      food_delta: 0
      stamina_cap_delta: -5
      rad_per_leg_delta: 3
      loot_bonus_pct: 10
      expedition_time_pct: 5
      threat_bias: { mutant_beast: 12, mutant_flora: 8, roaming_raiders: 0 }
      combat_modifiers: { beastPowerPct: 18, floraRadPct: 12, raiderAggroPct: 0 }

keyword_rules:
  - { keywords: ["bÃ£o", "máº·t trá»i", "náº¯ng", "nÃ³ng", "solar", "heatwave"], weather_code: "SOLAR_FLARE" }
  - { keywords: ["Ã´ nhiá»…m", "khÃ³i", "sÆ°Æ¡ng", "khÃ­ Ä‘á»™c", "smog", "toxic"], weather_code: "TOXIC_FOG" }
  - { keywords: ["mÆ°a", "lÅ©", "axit", "storm", "rain", "flood"], weather_code: "ACID_RAIN" }
  - { keywords: ["xung Ä‘á»™t", "cÆ°á»›p", "vÅ© trang", "conflict", "raid", "attack"], weather_code: "RAIDER_ALERT" }
  - { keywords: ["Ä‘iá»‡n", "nÄƒng lÆ°á»£ng", "pin", "grid", "power", "battery"], weather_code: "POWER_SURGE" }
  - { keywords: ["khan hiáº¿m", "giÃ¡", "láº¡m phÃ¡t", "shortage", "scarcity"], weather_code: "SUPPLY_SCARCITY" }
  - { keywords: ["chá»£", "thÆ°Æ¡ng", "buÃ´n", "market", "trade"], weather_code: "BLACK_MARKET" }
  - { keywords: ["Ä‘á»™t biáº¿n", "dá»‹ch", "bá»©c xáº¡", "radiation", "mutation"], weather_code: "ANOMALY_SPIKE" }
```

---

### 9. `content/world/threats_p2.yaml`
```yaml
rules:
  foreshadow_1_threshold: 35
  foreshadow_2_threshold: 70
  crisis_threshold: 100
  max_pressure: 150
  max_pending_crises: 2
  cooldown_hours: 48
  raider_soft_deadline_hours: 36
  default_soft_deadline_hours: 24
  allowed_soft_deadline_hours: [24, 36]
  stage_escalation: { from: 1, to: 2, on_deadline: LOCK_EARLY_OPTIONS_AND_REPLACE, auto_resolve_loss: false }
  stage_option_schema: { id: string, cost: object, locked: boolean }
  raider_late_negotiate_surcharge_pct: 25
  max_prepared_mitigation_pct: 60

systems:
  mutant_beast:
    name: "ThÃº Biáº¿n Dá»‹"
    daily_drift: 4
    mitigate_cost: { items: { scrap_metal: 3 }, power: 4 }
    mitigate_pressure_reduction: 35
    mitigate_pct_gain: 20
    foreshadow_1:
      title: "Tiáº¿ng cÃ o quanh cá»­a xáº£"
      detail: "Camera hÃ nh lang ghi nháº­n dáº¥u chÃ¢n lá»›n vÃ  váº¿t cÃ o má»›i trÃªn náº¯p cá»‘ng phÃ­a Ä‘Ã´ng."
    foreshadow_2:
      title: "ÄÃ n thÃº Ã¡p sÃ¡t ranh giá»›i"
      detail: "PhÃ¡t hiá»‡n xÃ¡c chuá»™t cá»‘ng bá»‹ xÃ© gáº§n lá»— thÃ´ng giÃ³. CÃ³ thá»ƒ Ä‘áº·t báº«y gia cá»‘ ngay lÃºc nÃ y."
    crisis_title: "ÄÃ n thÃº Ä‘á»™t kÃ­ch cá»­a háº§m"
    crisis_description: "Báº§y chÃ³ hoang vÃ  dÆ¡i háº§m biáº¿n dá»‹ Ä‘ang hÃºc máº¡nh vÃ o cá»­a ká»¹ thuáº­t cá»§a Tráº¡m 09."
    soft_deadline_hours: 24
    stages:
      1:
        label: "Fresh"
        options:
          - { id: "FIGHT", cost: { scrap_metal: 0 }, locked: false }
          - { id: "COUNTERMEASURE", cost: { scrap_metal: 2, power: 3 }, locked: false }
          - { id: "RETREAT", cost: { defense: 4 }, locked: false }
      2:
        label: "Escalated"
        options:
          - { id: "FIGHT", cost: { scrap_metal: 0, defense: 6 }, locked: false }
          - { id: "COUNTERMEASURE", cost: { scrap_metal: 4, power: 5 }, locked: false }
          - { id: "RETREAT", cost: { defense: 10 }, locked: false }
        locked_options: ["EARLY_TRAP"]

  mutant_flora:
    name: "Thá»±c Váº­t Biáº¿n Dá»‹"
    daily_drift: 4
    mitigate_cost: { items: { clean_water: 1 }, power: 2 }
    mitigate_pressure_reduction: 35
    mitigate_pct_gain: 25
    foreshadow_1:
      title: "Váº¿t rÃªu láº¡ á»Ÿ van hÃºt"
      detail: "Ãp suáº¥t lá»c giáº£m nháº¹; xuáº¥t hiá»‡n máº£ng rÃªu tÃ­m bÃ¡m quanh miá»‡ng á»‘ng hÃºt áº©m."
    foreshadow_2:
      title: "BÃ o tá»­ xÃ¢m nháº­p Ä‘Æ°á»ng á»‘ng"
      detail: "Rá»… gai Ä‘ang bÃ² vÃ o khoang MÃ¡y Lá»c NÆ°á»›c. Cáº§n xáº£ rá»­a ngay trÆ°á»›c khi chÃºng lan kháº¯p tráº¡m."
    crisis_title: "Thá»±c váº­t Äƒn mÃ²n xÃ¢m láº¥n"
    crisis_description: "DÃ¢y leo gai vÃ  náº¥m bÃ o tá»­ Ä‘ang bÃ­t kÃ­n há»‡ thá»‘ng á»‘ng dáº«n nÆ°á»›c vÃ  vÆ°á»n thá»§y canh."
    soft_deadline_hours: 24
    stages:
      1:
        label: "Fresh"
        options:
          - { id: "COUNTERMEASURE", cost: { clean_water: 1, power: 2 }, locked: false }
          - { id: "FIGHT", cost: { cloth: 0 }, locked: false }
          - { id: "RETREAT", cost: { water: 3 }, locked: false }
      2:
        label: "Escalated"
        options:
          - { id: "COUNTERMEASURE", cost: { clean_water: 3, power: 4 }, locked: false }
          - { id: "FIGHT", cost: { water: 5 }, locked: false }
          - { id: "RETREAT", cost: { water: 8 }, locked: false }
        locked_options: ["EARLY_PURGE"]

  roaming_raiders:
    name: "Phiáº¿n QuÃ¢n Lang Thang"
    daily_drift: 3
    mitigate_cost: { items: { canned_food: 2 }, power: 5 }
    mitigate_pressure_reduction: 30
    mitigate_pct_gain: 20
    foreshadow_1:
      title: "TÃ­n hiá»‡u quÃ©t sÃ³ng láº¡"
      detail: "CÃ³ ai Ä‘Ã³ liÃªn tá»¥c dÃ² táº§n sá»‘ ngáº¯n quanh khu táº­p thá»ƒ Ä‘á»ƒ xÃ¡c Ä‘á»‹nh vá»‹ trÃ­ phÃ¡t sÃ³ng cá»§a Tráº¡m 09."
    foreshadow_2:
      title: "Trinh sÃ¡t láº£ng váº£ng trÃªn máº·t Ä‘áº¥t"
      detail: "PhÃ¡t hiá»‡n hai tay sÃºng quan sÃ¡t giáº¿ng trá»i tráº¡m bÆ¡m. CÃ³ thá»ƒ phÃ¡t cáº£nh cÃ¡o hoáº·c há»‘i lá»™ cáº¯t Ä‘uÃ´i."
    crisis_title: "Tá»‘i háº­u thÆ° tá»« nhÃ³m vÅ© trang"
    crisis_description: "ToÃ¡n phiáº¿n quÃ¢n bao vÃ¢y cá»­a háº§m, phÃ¡t tá»‘i háº­u thÆ° qua Radio Ä‘Ã²i ná»™p váº­t tÆ° hoáº·c sáºµn sÃ ng ná»• sÃºng."
    soft_deadline_hours: 36
    stages:
      1:
        label: "Fresh"
        options:
          - { id: "NEGOTIATE", cost: { water: 8, food: 8, battery_cell: 1 }, locked: false }
          - { id: "COUNTERMEASURE", cost: { battery_cell: 1 }, locked: false }
          - { id: "FIGHT", cost: { defense: 0 }, locked: false }
      2:
        label: "Escalated"
        options:
          - { id: "NEGOTIATE", cost: { water: 12, food: 12, battery_cell: 2 }, locked: false }
          - { id: "COUNTERMEASURE", cost: { battery_cell: 2 }, locked: false }
          - { id: "FIGHT", cost: { defense: 0 }, locked: false }
        locked_options: ["EARLY_TRIBUTE"]
    negotiate_base_cost:
      water: 8
      food: 8
      items: { battery_cell: 1 }
```

---

### 10. `content/world/combat_p2.yaml`
```yaml
threat_ratings:
  mutant_beast: 36
  mutant_flora: 34
  roaming_raiders: 40

severity_multiplier_step: 0.35 # severity 1 -> 1.0, 2 -> 1.35, 3 -> 1.70
base_defender_hp_floor: 15   # Báº¯t buá»™c: Scavenger thá»§ nhÃ  khÃ´ng bao giá» cháº¿t
defender_min_eligible_hp: 31 # hp > 30

tactics:
  FIGHT:
    label: "ÄÃ¡nh trá»±c diá»‡n"
    force_mult: 1.15
    risk_mult: 1.10
  COUNTERMEASURE:
    label: "Váº­t tÆ° kháº¯c cháº¿"
    force_mult: 1.35
    risk_mult: 0.60
    costs:
      mutant_beast:    { items: { scrap_metal: 2 }, power: 3 }
      mutant_flora:    { items: { clean_water: 1 }, power: 2 }
      roaming_raiders: { items: { battery_cell: 1 }, power: 0 }
  RETREAT_FORTIFY:
    label: "Cá»‘ thá»§ / RÃºt lui"
    force_mult: 0.75
    risk_mult: 0.45
  NEGOTIATE:
    label: "ÄÃ m phÃ¡n ná»™p cá»‘ng"
    force_mult: 1.00
    risk_mult: 0.00

rewards_on_victory:
  mutant_beast:
    items: { mutant_tissue: [1, 2] }
    gear_drop_chance: 0.15
  mutant_flora:
    items: { mutant_herb: [1, 2] }
    gear_drop_chance: 0.05
  roaming_raiders:
    items: { battery_cell: [1, 1], map_fragment: [0, 1] }
    gear_drop_chance: 0.30
```

---

### 11. `content/world/external_npcs_p2.yaml`
```yaml
npcs:
  old_hung:
    name: "LÃ£o HÃ¹ng"
    role: "LÃ¡i buÃ´n chá»£ Ä‘en"
    initial_trust: 0
    zones: ["abandoned_market", "container_port"]
    offers:
      - { id: "hung_parts", label: "Äá»•i 4 Pháº¿ liá»‡u -> 2 Linh kiá»‡n", give: { scrap_metal: 4 }, receive: { electronic_parts: 2 }, trust_gain: 4 }
      - { id: "hung_map", label: "Äá»•i 2 Äá»“ há»™p -> 1 Máº£nh báº£n Ä‘á»“", give: { canned_food: 2 }, receive: { map_fragment: 1 }, trust_gain: 5 }
      - { id: "hung_battery", label: "Äá»•i 2 MÃ´ biáº¿n dá»‹ -> 1 Cell pin", give: { mutant_tissue: 2 }, receive: { battery_cell: 1 }, trust_gain: 6 }

  dr_mai:
    name: "BÃ¡c sÄ© Mai"
    role: "Y sÄ© lang thang"
    initial_trust: 10
    zones: ["field_hospital", "old_tenement"]
    offers:
      - { id: "mai_medkit", label: "Äá»•i 2 Tháº£o dÆ°á»£c biáº¿n dá»‹ -> 2 SÆ¡ cá»©u", give: { mutant_herb: 2 }, receive: { herbal_medkit: 2 }, trust_gain: 6 }
      - { id: "mai_radaway", label: "Äá»•i 2 NÆ°á»›c sáº¡ch + 2 Váº£i -> 1 Giáº£i xáº¡", give: { clean_water: 2, cloth: 2 }, receive: { rad_away: 1 }, trust_gain: 5 }

  tuan_spark:
    name: "Ká»¹ sÆ° ToÃ n"
    role: "Thá»£ Ä‘iá»‡n áº©n dáº­t"
    initial_trust: 0
    zones: ["power_substation", "flooded_metro"]
    offers:
      - { id: "tuan_alloy", label: "Äá»•i 3 Linh kiá»‡n -> 2 ThÃ©p há»£p kim", give: { electronic_parts: 3 }, receive: { alloy_plate: 2 }, trust_gain: 5 }
      - { id: "tuan_repair", label: "Äá»•i 2 Cell pin -> 2 Bá»™ sá»­a Ä‘á»“", give: { battery_cell: 2 }, receive: { repair_kit: 2 }, trust_gain: 5 }

  red_crow:
    name: "Quáº¡ Äá»"
    role: "Thá»§ lÄ©nh vÃ¹ng cáº£ng"
    initial_trust: -10
    zones: ["container_port", "research_lab"]
    raider_effects:
      friendly_trust_threshold: 25
      friendly_pressure_reduction_pct: 25
      friendly_negotiate_discount_pct: 40
      hostile_trust_threshold: -25
      hostile_pressure_increase_pct: 25
      hostile_negotiate_surcharge_pct: 50
    offers:
      - { id: "crow_cell", label: "Äá»•i 3 Äá»“ há»™p -> 2 Cell pin", give: { canned_food: 3 }, receive: { battery_cell: 2 }, trust_gain: 8 }
      - { id: "crow_tape", label: "Äá»•i 2 ThÃ©p há»£p kim -> 1 BÄƒng ghi Ã¢m", give: { alloy_plate: 2 }, receive: { story_tape: 1 }, trust_gain: 6 }
```

---

### 12. `content/world/blind_vault_fallback.yaml`
```yaml
discovery:
  base_chance: 0.08
  min_chance: 0.05
  max_chance: 0.35

entries:
  - id: "bv_t1_sealed_locker"
    kind: "vault_encounter"
    min_tier: 1
    max_tier: 2
    pages:
      - "Sau bá»©c tÆ°á»ng gáº¡ch má»¥c cÃ³ má»™t tá»§ sáº¯t dÃ¢n phÃ²ng cÃ²n nguyÃªn niÃªm phong."
      - "á»” khÃ³a Ä‘Ã£ rá»‰, bÃªn trong phÃ¡t ra tiáº¿ng láº¡ch cáº¡ch nhÆ° cÃ³ lÃ² xo báº«y cÅ©."
    choices:
      - id: "pry_careful"
        label: "Cáº¡y khÃ³a cáº©n tháº­n"
        outcome: { hp_delta: -6, items: { canned_food: 2, repair_kit: 1 }, gear_bonus_rarity: "uncommon" }
      - id: "leave_it"
        label: "ÄÃ¡nh dáº¥u rá»“i rÃºt lui"
        outcome: { hp_delta: 0, items: { map_fragment: 1 } }

  - id: "bv_t2_distress_beacon"
    kind: "vault_radio_signal"
    min_tier: 2
    max_tier: 3
    pages:
      - "Bá»™ Ä‘Ã m báº¯t Ä‘Æ°á»£c tÃ­n hiá»‡u láº·p láº¡i tá»« tráº¡m cá»©u há»™ cÅ© dÆ°á»›i háº§m ga."
      - "Pin phÃ¡t sáº¯p cáº¡n, chá»‰ Ä‘á»§ thá»i gian gá»¡ láº¥y linh kiá»‡n hoáº·c cá»©u cuá»™n bÄƒng."
    choices:
      - id: "grab_tape"
        label: "Thu cuá»™n bÄƒng & pin"
        outcome: { hp_delta: -12, radiation_delta: 6, items: { story_tape: 1, battery_cell: 1 } }
      - id: "salvage_parts"
        label: "ThÃ¡o linh kiá»‡n máº¡ch"
        outcome: { hp_delta: -5, items: { electronic_parts: 3, herbal_medkit: 1 }, gear_bonus_rarity: "rare" }

  - id: "bv_t4_blackout_archive"
    kind: "vault_lore_fragment"
    min_tier: 4
    max_tier: 4
    pages:
      - "Há»™p Ä‘en bá»c chÃ¬ náº±m dÆ°á»›i bÃ n chá»‰ huy ghi láº¡i nháº­t kÃ½ giá» cuá»‘i NgÃ y Táº¯t LÆ°á»›i."
      - "Vá» há»™p rÃ² nháº¹ bá»©c xáº¡ nhÆ°ng lÃµi lÆ°u trá»¯ bÃªn trong váº«n nguyÃªn váº¹n."
    choices:
      - id: "extract_core"
        label: "ThÃ¡o lÃµi & há»™p Ä‘en"
        outcome: { hp_delta: -25, radiation_delta: 12, items: { energy_core: 1, story_tape: 1 }, gear_bonus_rarity: "epic" }
      - id: "copy_data"
        label: "ChÃ©p nhanh nháº­t kÃ½"
        outcome: { hp_delta: -8, items: { story_tape: 1, rad_away: 1 } }
```

---

### 13. `autonomy_matrix.yaml` + `leadership_tags.yaml` (cáº¥u hÃ¬nh báº¯t buá»™c; Zod-validated)
```yaml
autonomy_matrix:
  timeouts: { field_timeout_hours: 12, strategic_timeout_hours: 24 }
  traits: [CAUTIOUS, PRAGMATIC, RECKLESS, LOYAL]
  actions: [FIGHT, COUNTERMEASURE, RETREAT, NEGOTIATE]
  base_weights:
    CAUTIOUS: { FIGHT: -2, COUNTERMEASURE: 2, RETREAT: 3, NEGOTIATE: 1 }
    PRAGMATIC: { FIGHT: 1, COUNTERMEASURE: 2, RETREAT: 1, NEGOTIATE: 2 }
    RECKLESS: { FIGHT: 3, COUNTERMEASURE: 0, RETREAT: -2, NEGOTIATE: -1 }
    LOYAL: { FIGHT: 1, COUNTERMEASURE: 1, RETREAT: 0, NEGOTIATE: 1 }
  state_modifiers:
    hp_low: { threshold: 30, RETREAT: 3, FIGHT: -3 }
    supplies_low: { threshold: 1, COUNTERMEASURE: -3, RETREAT: 1 }
    threat_high: { threshold: 70, RETREAT: 2, COUNTERMEASURE: 1 }
  score_formula: "BaseWeight(Trait, action) + StateModifier(HP, Supplies/Ammo, Threat) + DirectiveBias(action)"
  tie_break: deterministic_rng
  decision_factors_max: 3
  risk_cap:
    prevent_instant_death_on_first_autonomy: true
    exceptions: [CRITICAL_STATE, DEATH_ZONE]
    preferred_consequences: [INJURY, LOOT_LOSS, GEAR_DAMAGE, THREAT_INCREASE]
  feedback: { APPROVE: { morale: +2, directive_bias: reinforce }, REPRIMAND: { morale: -2, directive_bias: adjust }, DISMISS: { morale: 0, directive_bias: unchanged } }
  telegraph_template: "{name} AUTO {hours}H\\n{action} / {reason}\\n{outcome}"
  telegraph_max_lines: 4

leadership_tags:
  enum: [HUMANE, PRAGMATIC, RUTHLESS, CAUTIOUS, AGGRESSIVE, DELEGATED]
  pending_field: leadership_tags_pending
  mapping:
    timeout_autonomy: [DELEGATED]
    commander_fight: [AGGRESSIVE]
    commander_retreat: [CAUTIOUS]
    commander_negotiate: [PRAGMATIC]
    commander_countermeasure: [PRAGMATIC]
    commander_protect_civilians: [HUMANE]
    commander_pay_tribute: [PRAGMATIC]
    commander_punitive_force: [RUTHLESS, AGGRESSIVE]
    commander_cautious_withdrawal: [CAUTIOUS]
    approve: reinforce_decision_tags
    reprimand: adjust_directive_bias_only
    dismiss: no_change
```

**Zod & cross-reference gate (báº¯t buá»™c):** `yaml-loader.ts` pháº£i validate Ä‘á»§ **14 YAML** (12 cáº¥u hÃ¬nh cÅ© + `autonomy_matrix.yaml` + `leadership_tags.yaml`); kiá»ƒm tra enum traits/tags/actions, field names vÃ  cáº¥u trÃºc crisis stages. Cross-check má»i `item_id`, `zone_id`, `building_id`, `threat_system`, stage action vÃ  váº­t tÆ° trong má»i cost/recipe/loot/offer/outcome pháº£i tá»“n táº¡i trong YAML Ä‘á»‹nh danh tÆ°Æ¡ng á»©ng; mismatch lÃ m boot fail-fast.

### Kiá»ƒm tra nhanh khi báº¡n nÃ©m vÃ o Antigravity:
- Nháº¯c Antigravity **viáº¿t Zod schema kiá»ƒm chá»©ng toÃ n bá»™ 14 file YAML (12 cáº¥u hÃ¬nh cÅ© + autonomy_matrix.yaml + leadership_tags.yaml) ngay lÃºc server boot (`yaml-loader.ts`)**, Ä‘á»“ng thá»i tá»± check chÃ©o ID theo gate phÃ­a trÃªn.
* Náº¿u cáº§n tÃ´i viáº¿t tiáº¿p luÃ´n file `001_init.sql` hoáº·c `Dockerfile` + `docker-compose.yml` máº«u Ä‘á»ƒ báº¡n bá» sáºµn vÃ o thÆ° má»¥c cho Antigravity cháº¡y nhanh hÆ¡n, cá»© nÃ³i nhÃ©.


---

## Mốc 8 — Thời lượng thi công và chế tạo (đồng bộ với `config/*.yaml`)

Các giá trị dưới đây là nguồn mô tả bổ sung; cấu hình đang chạy nằm trong `config/buildings.yaml` và `config/recipes.yaml`.

### Nâng cấp công trình

Thời lượng gắn với cấp đích: cấp 1 → 2 mất 60 phút; cấp 2 → 3 mất 180 phút; cấp 3 → 4 mất 360 phút. Mọi công trình dùng cùng lịch này. Ví dụ cấu hình cấp đích:

```yaml
2: { unlock_tier: 2, upgrade_duration_minutes: 60, upgrade_cost: { items: { scrap_metal: 8 }, power: 10 } }
3: { unlock_tier: 3, upgrade_duration_minutes: 180, upgrade_cost: { items: { scrap_metal: 12 }, power: 16 } }
4: { unlock_tier: 4, upgrade_duration_minutes: 360, upgrade_cost: { items: { alloy_plate: 6 }, power: 24 } }
```

### Chế tạo tại Xưởng

| Công thức | Thời gian |
| --- | ---: |
| Cà phê đặc dã chiến | 10 phút |
| Bộ sơ cứu thảo dược | 20 phút |
| Bộ đồ nghề sửa trang bị | 30 phút |
| Bộ sơ cứu sinh học ×2 | 25 phút |
| Thuốc giải xạ sinh học | 25 phút |
| Mặt nạ lọc khí độc | 45 phút |
| Đồ bảo hộ chống xạ | 60 phút |

Mỗi loại công việc có tối đa một job `IN_PROGRESS` cho mỗi Trạm. Chi phí vật tư/Điện bị trừ lúc bắt đầu; nâng cấp hoặc sản phẩm chỉ được ghi nhận khi `finishes_at_utc_ms` tới hạn và `advanceTimeline(simNow)` đồng bộ job. Thay đổi cấu trúc bảng phải thêm migration mới; migration `001`–`007` là bất biến.


---

## Mốc 8 — Thời lượng thi công và chế tạo (đồng bộ với `config/*.yaml`)

Các giá trị dưới đây là phần hướng dẫn bổ sung; cấu hình đang chạy nằm trong `config/buildings.yaml` và `config/recipes.yaml`.

### Nâng cấp công trình

Thời lượng gắn với cấp đích: cấp 1 → 2 mất 60 phút; cấp 2 → 3 mất 180 phút; cấp 3 → 4 mất 360 phút. Mọi công trình dùng cùng lịch này. Ví dụ cấu hình cấp đích:

```yaml
2: { unlock_tier: 2, upgrade_duration_minutes: 60, upgrade_cost: { items: { scrap_metal: 8 }, power: 10 } }
3: { unlock_tier: 3, upgrade_duration_minutes: 180, upgrade_cost: { items: { scrap_metal: 12 }, power: 16 } }
4: { unlock_tier: 4, upgrade_duration_minutes: 360, upgrade_cost: { items: { alloy_plate: 6 }, power: 24 } }
```

### Chế tạo tại Xưởng

| Công thức | Thời gian |
| --- | ---: |
| Cà phê đặc dã chiến | 10 phút |
| Bộ sơ cứu thảo dược | 20 phút |
| Bộ đồ nghề sửa trang bị | 30 phút |
| Bộ sơ cứu sinh học ×2 | 25 phút |
| Thuốc giải xạ sinh học | 25 phút |
| Mặt nạ lọc khí độc | 45 phút |
| Đồ bảo hộ chống xạ | 60 phút |

Mỗi loại công việc có tối đa một job `IN_PROGRESS` cho mỗi Trạm. Chi phí vật tư/Điện bị trừ lúc bắt đầu; nâng cấp hoặc sản phẩm chỉ được ghi nhận khi `finishes_at_utc_ms` tới hạn và `advanceTimeline(simNow)` đồng bộ job. Thay đổi cấu trúc bảng phải thêm migration mới; migration `001`–`007` là bất biến.

---

## Mốc 12 — Đa dạng Scavenger (`R/SR/SSR`), Nội tại, Người Thức Tỉnh & Phần thưởng Chiến đấu (đồng bộ với `config/*.yaml`)

Các cấu hình mở rộng dưới đây được nạp và kiểm chứng Zod trực tiếp từ `config/items.yaml`, `config/backgrounds.yaml`, và `config/combat_p2.yaml` (giữ nguyên đúng 14 file YAML chuẩn):

- **`config/items.yaml`:** Bổ sung `mutant_crystal` (*Tinh thạch dị biến*, `category: bio_material`) dùng để đột phá **Người Thức Tỉnh** và chiêu mộ ứng viên hạng `SSR`.
- **`config/backgrounds.yaml`:** Mở rộng thêm 3 khối cấu hình bắt buộc:
  - `rarities` (`R` 65% / `SR` 27% / `SSR` 8%): biên chỉ số riêng (`max_hp`, `max_stamina`, `speed_pct`, `base_combat_power`, `loot_bonus_pct`, `perk_count`).
  - `perks` (8 nội tại deterministic): `predator_instinct`, `botanical_bane`, `urban_ghost`, `scrap_mastery`, `field_triage`, `swift_runner`, `crystal_resonance`, `iron_will`.
  - `awakening` (3 bậc đột phá): tiêu hao `mutant_crystal` + vật tư sinh học/lõi năng lượng + Điện để tăng trần chỉ số và mở khóa nội tại Thức Tỉnh.
- **`config/combat_p2.yaml`:**
  - `tactics.NEGOTIATE.costs.roaming_raiders`: `{ items: { canned_food: 1, clean_water: 1 }, power: 0 }` (có giảm khi `red_crow` thân thiện).
  - `rewards_on_victory`:
    - `mutant_beast`: `mutant_tissue: [1, 2]`, `mutant_crystal: [1, 2]`, `gear_drop_chance: 0.15`
    - `mutant_flora`: `mutant_herb: [1, 2]`, `mutant_crystal: [1, 2]`, `gear_drop_chance: 0.08`
    - `roaming_raiders`: `battery_cell: [1, 2]`, `electronic_parts: [1, 2]`, `map_fragment: [0, 1]`, `gear_drop_chance: 0.35`

---

## M13 — Thế giới sống, Kỳ ngộ Sóng ngắn & Hồ sơ Giải mật

Bổ sung cho bộ cấu hình game hiện hành (các YAML đang chạy thực tế ở `config/`):

- **`config/story_tapes.yaml`** — 8 chương cốt truyện theo thứ tự, từ Giờ Tắt Lưới, hồ sơ Trạm 09 và bào tử biến dị tới nguồn gốc Tinh Thạch/Người Thức Tỉnh, Quạ Đỏ, Giao thức Người Dẫn Sóng và mã mở Tháp Phát Sóng. Mỗi lần giải mã tiêu hao 1 `story_tape` + 2 Điện; engine tự mở chương kế tiếp, không nhận văn bản tùy ý từ UI.
- **`config/blind_vault_fallback.yaml`** — 6 mẫu Kho Bí Mật dự phòng Tier 1–4, mỗi mẫu có các trang phát hiện và lựa chọn với kết quả có whitelist (vật phẩm, HP, nhiễm xạ, rarity trang bị). Lựa chọn không thể hạ nhân sự dưới 1 HP; khi giải quyết Vault đang chờ lệnh, chuyến đi tiếp tục pha `RETURNING`.
- **World Signals:** Migration `012_m13_world_rss_lore.sql` thêm cấu hình vị trí/nguồn RSS và bảng `world_news_signals`, đồng thời mở rộng hồ sơ băng giải mã. Weather/RSS/LLM được ingest ngoài giao dịch engine; LLM chỉ tạo narrative được Zod kiểm tra, engine tự quyết định kết quả cơ học. Tắt hoặc lỗi nguồn ngoài sẽ dùng fallback xác định.
- **Weather gameplay:** modifier thời tiết tác động lượng loot, thời gian hành trình, nhiễm xạ mỗi chuyến, trần thể lực, combat rating/radiation và bias áp lực đe dọa; UI hiển thị lợi/hại trước khi xuất phát.
- **Blind Vault safety:** Admin stats chỉ trả số lượng theo `kind/status`; payload của Vault `SEALED` không được đưa ra state/public admin response.
