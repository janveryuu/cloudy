//! Cozy farm: plant seeds (coins), water from the well, harvest into the barn,
//! sell at the market (daily cap). Real-time growth in UTC ms, so crops keep
//! growing while Cloudy is closed. All rules live here, never in the UI.

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::agents::now_ms;
use crate::store::Store;

pub const PLOTS: i64 = 9;
pub const WELL_MAX: i64 = 6;
pub const WELL_REFILL_MS: i64 = 10 * 60_000;
pub const MARKET_DAILY_CAP: i64 = 40;
/// Watering once cuts the remaining time by this fraction.
pub const WATER_BOOST: f64 = 0.2;

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Crop {
    pub id: &'static str,
    pub name: &'static str,
    pub grow_min: i64,
    pub seed_cost: i64,
    pub sell_price: i64,
    pub min_level: i64,
    pub xp: i64,
}

pub const CROPS: &[Crop] = &[
    Crop { id: "sunflower", name: "Sunflower", grow_min: 30, seed_cost: 5, sell_price: 12, min_level: 1, xp: 4 },
    Crop { id: "carrot", name: "Carrot", grow_min: 60, seed_cost: 8, sell_price: 20, min_level: 1, xp: 6 },
    Crop { id: "strawberry", name: "Strawberry", grow_min: 120, seed_cost: 15, sell_price: 40, min_level: 2, xp: 10 },
    Crop { id: "tomato", name: "Tomato", grow_min: 180, seed_cost: 20, sell_price: 55, min_level: 3, xp: 13 },
    Crop { id: "corn", name: "Corn", grow_min: 240, seed_cost: 25, sell_price: 70, min_level: 4, xp: 16 },
    Crop { id: "pumpkin", name: "Pumpkin", grow_min: 300, seed_cost: 35, sell_price: 100, min_level: 5, xp: 22 },
    Crop { id: "grapes", name: "Grapes", grow_min: 360, seed_cost: 45, sell_price: 130, min_level: 6, xp: 27 },
    Crop { id: "eggplant", name: "Eggplant", grow_min: 420, seed_cost: 55, sell_price: 160, min_level: 8, xp: 32 },
];

pub fn crop(id: &str) -> Option<&'static Crop> {
    CROPS.iter().find(|c| c.id == id)
}

/// Farm level from farm XP: level n needs 60·n XP more than the last.
pub fn farm_level(xp: i64) -> (i64, i64, i64) {
    let mut level = 1;
    let mut rest = xp.max(0);
    while level < 20 && rest >= 60 * level {
        rest -= 60 * level;
        level += 1;
    }
    (level, rest, if level >= 20 { 0 } else { 60 * level })
}

/// Plots open with farm level: 4 at level 1, one more per level, up to 9.
pub fn unlocked_plots(level: i64) -> i64 {
    (3 + level).min(PLOTS)
}

pub const MIGRATION: &str = "CREATE TABLE farm_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        xp INTEGER NOT NULL DEFAULT 0,
        water INTEGER NOT NULL DEFAULT 6,
        water_at INTEGER
     );
     INSERT INTO farm_state (id) VALUES (1);
     CREATE TABLE farm_plots (
        idx INTEGER PRIMARY KEY,
        crop_id TEXT NOT NULL,
        planted_at INTEGER NOT NULL,
        ready_at INTEGER NOT NULL,
        watered INTEGER NOT NULL DEFAULT 0
     );
     CREATE TABLE barn (
        crop_id TEXT PRIMARY KEY,
        qty INTEGER NOT NULL DEFAULT 0
     );
     CREATE TABLE market_sales (
        day TEXT PRIMARY KEY,
        sold INTEGER NOT NULL DEFAULT 0
     );";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plot {
    pub idx: i64,
    pub unlocked: bool,
    pub crop_id: Option<String>,
    pub planted_at: Option<i64>,
    pub ready_at: Option<i64>,
    pub watered: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FarmState {
    pub level: i64,
    pub xp_into_level: i64,
    pub xp_for_level: i64,
    pub water: i64,
    pub water_max: i64,
    /// UTC ms when the next drop refills, if not full.
    pub next_water_at: Option<i64>,
    pub plots: Vec<Plot>,
    pub barn: Vec<(String, i64)>,
    pub sold_today: i64,
    pub market_cap: i64,
    pub coins: i64,
    pub crops: Vec<Crop>,
    pub now: i64,
}

/// Refill the well for elapsed time. Returns (water, next refill time).
fn refill(conn: &Connection, now: i64) -> rusqlite::Result<(i64, Option<i64>)> {
    let (water, at): (i64, Option<i64>) = conn.query_row("SELECT water, water_at FROM farm_state WHERE id = 1", [], |r| Ok((r.get(0)?, r.get(1)?)))?;
    if water >= WELL_MAX {
        conn.execute("UPDATE farm_state SET water_at = ?1 WHERE id = 1", [now])?;
        return Ok((water, None));
    }
    let since = at.unwrap_or(now);
    let drops = ((now - since) / WELL_REFILL_MS).max(0);
    let new_water = (water + drops).min(WELL_MAX);
    let new_at = if new_water >= WELL_MAX { now } else { since + drops * WELL_REFILL_MS };
    conn.execute("UPDATE farm_state SET water = ?1, water_at = ?2 WHERE id = 1", params![new_water, new_at])?;
    Ok((new_water, (new_water < WELL_MAX).then_some(new_at + WELL_REFILL_MS)))
}

pub fn state(conn: &Connection, day: &str, now: i64) -> rusqlite::Result<FarmState> {
    let (water, next_water_at) = refill(conn, now)?;
    let xp: i64 = conn.query_row("SELECT xp FROM farm_state WHERE id = 1", [], |r| r.get(0))?;
    let (level, into, need) = farm_level(xp);
    let open = unlocked_plots(level);
    let mut plots = Vec::new();
    for idx in 0..PLOTS {
        let row: Option<(String, i64, i64, i64)> = conn
            .query_row("SELECT crop_id, planted_at, ready_at, watered FROM farm_plots WHERE idx = ?1", [idx], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
            })
            .optional()?;
        plots.push(Plot {
            idx,
            unlocked: idx < open,
            crop_id: row.as_ref().map(|r| r.0.clone()),
            planted_at: row.as_ref().map(|r| r.1),
            ready_at: row.as_ref().map(|r| r.2),
            watered: row.as_ref().is_some_and(|r| r.3 != 0),
        });
    }
    let mut stmt = conn.prepare("SELECT crop_id, qty FROM barn WHERE qty > 0 ORDER BY crop_id")?;
    let barn = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.filter_map(Result::ok).collect();
    let sold_today: i64 = conn
        .query_row("SELECT sold FROM market_sales WHERE day = ?1", [day], |r| r.get(0))
        .optional()?
        .unwrap_or(0);
    let coins: i64 = conn.query_row("SELECT coins FROM progress WHERE id = 1", [], |r| r.get(0))?;
    Ok(FarmState {
        level,
        xp_into_level: into,
        xp_for_level: need,
        water,
        water_max: WELL_MAX,
        next_water_at,
        plots,
        barn,
        sold_today,
        market_cap: MARKET_DAILY_CAP,
        coins,
        crops: CROPS.to_vec(),
        now,
    })
}

fn level_of(conn: &Connection) -> rusqlite::Result<i64> {
    let xp: i64 = conn.query_row("SELECT xp FROM farm_state WHERE id = 1", [], |r| r.get(0))?;
    Ok(farm_level(xp).0)
}

pub fn plant(conn: &Connection, idx: i64, crop_id: &str, day: &str, now: i64) -> Result<(), String> {
    let c = crop(crop_id).ok_or("Unknown seed.")?;
    let level = level_of(conn).map_err(|e| e.to_string())?;
    if !(0..unlocked_plots(level)).contains(&idx) {
        return Err("That plot isn't open yet.".into());
    }
    if level < c.min_level {
        return Err(format!("{} seeds unlock at farm level {}.", c.name, c.min_level));
    }
    let taken: Option<i64> = conn.query_row("SELECT idx FROM farm_plots WHERE idx = ?1", [idx], |r| r.get(0)).optional().map_err(|e| e.to_string())?;
    if taken.is_some() {
        return Err("Something is already growing there.".into());
    }
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let paid = tx
        .execute("UPDATE progress SET coins = coins - ?1 WHERE id = 1 AND coins >= ?1", [c.seed_cost])
        .map_err(|e| e.to_string())?;
    if paid != 1 {
        return Err("Not enough coins for those seeds.".into());
    }
    tx.execute(
        "INSERT INTO ledger (reason, xp, coins, day, created_at) VALUES ('seed', 0, ?1, ?2, ?3)",
        params![-c.seed_cost, day, now],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO farm_plots (idx, crop_id, planted_at, ready_at) VALUES (?1, ?2, ?3, ?4)",
        params![idx, crop_id, now, now + c.grow_min * 60_000],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

pub fn water(conn: &Connection, idx: i64, now: i64) -> Result<(), String> {
    let (w, _) = refill(conn, now).map_err(|e| e.to_string())?;
    if w <= 0 {
        return Err("The well is empty. It refills every 10 minutes.".into());
    }
    let row: Option<(i64, i64)> = conn
        .query_row("SELECT ready_at, watered FROM farm_plots WHERE idx = ?1", [idx], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()
        .map_err(|e| e.to_string())?;
    let Some((ready_at, watered)) = row else { return Err("Plant something first.".into()) };
    if watered != 0 {
        return Err("Already watered.".into());
    }
    if ready_at <= now {
        return Err("It's ready to harvest.".into());
    }
    let left = ready_at - now;
    let new_ready = ready_at - (left as f64 * WATER_BOOST) as i64;
    conn.execute("UPDATE farm_plots SET ready_at = ?1, watered = 1 WHERE idx = ?2", params![new_ready, idx])
        .map_err(|e| e.to_string())?;
    let at_full = w >= WELL_MAX;
    conn.execute(
        "UPDATE farm_state SET water = water - 1, water_at = CASE WHEN ?1 THEN ?2 ELSE water_at END WHERE id = 1",
        params![at_full, now],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Harvest into the barn. Returns (crop, farm xp gained, leveled up to).
pub fn harvest(conn: &Connection, idx: i64, now: i64) -> Result<(String, i64, Option<i64>), String> {
    let row: Option<(String, i64)> = conn
        .query_row("SELECT crop_id, ready_at FROM farm_plots WHERE idx = ?1", [idx], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()
        .map_err(|e| e.to_string())?;
    let Some((crop_id, ready_at)) = row else { return Err("Nothing to harvest.".into()) };
    if ready_at > now {
        return Err("Not ready yet.".into());
    }
    let c = crop(&crop_id).ok_or("Unknown crop.")?;
    let before = level_of(conn).map_err(|e| e.to_string())?;
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM farm_plots WHERE idx = ?1", [idx]).map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO barn (crop_id, qty) VALUES (?1, 1) ON CONFLICT(crop_id) DO UPDATE SET qty = qty + 1",
        [&crop_id],
    )
    .map_err(|e| e.to_string())?;
    tx.execute("UPDATE farm_state SET xp = xp + ?1 WHERE id = 1", [c.xp]).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    let after = level_of(conn).map_err(|e| e.to_string())?;
    Ok((crop_id, c.xp, (after > before).then_some(after)))
}

/// Sell from the barn. Returns coins earned.
pub fn sell(conn: &Connection, crop_id: &str, qty: i64, day: &str, now: i64) -> Result<i64, String> {
    let c = crop(crop_id).ok_or("Unknown crop.")?;
    if qty <= 0 {
        return Err("Pick how many to sell.".into());
    }
    let have: i64 = conn
        .query_row("SELECT qty FROM barn WHERE crop_id = ?1", [crop_id], |r| r.get(0))
        .optional()
        .map_err(|e| e.to_string())?
        .unwrap_or(0);
    let sold: i64 = conn
        .query_row("SELECT sold FROM market_sales WHERE day = ?1", [day], |r| r.get(0))
        .optional()
        .map_err(|e| e.to_string())?
        .unwrap_or(0);
    let room = MARKET_DAILY_CAP - sold;
    if room <= 0 {
        return Err("The market is full for today. Come back tomorrow!".into());
    }
    let n = qty.min(have).min(room);
    if n <= 0 {
        return Err("You don't have any of those.".into());
    }
    let coins = n * c.sell_price;
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute("UPDATE barn SET qty = qty - ?1 WHERE crop_id = ?2", params![n, crop_id]).map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO market_sales (day, sold) VALUES (?1, ?2) ON CONFLICT(day) DO UPDATE SET sold = sold + ?2",
        params![day, n],
    )
    .map_err(|e| e.to_string())?;
    tx.execute("UPDATE progress SET coins = coins + ?1 WHERE id = 1", [coins]).map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO ledger (reason, xp, coins, day, created_at) VALUES ('market', 0, ?1, ?2, ?3)",
        params![coins, day, now],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(coins)
}

// ------------------------------------------------------------- commands

fn with_conn<T>(app: &AppHandle, f: impl FnOnce(&Connection) -> Result<T, String>) -> Result<T, String> {
    let store = app.try_state::<Store>().ok_or("Cloudy is still starting up.")?;
    let conn = store.0.lock().map_err(|e| e.to_string())?;
    f(&conn)
}

fn emit(app: &AppHandle) {
    if let Ok(s) = with_conn(app, |c| state(c, &crate::game::today(), now_ms()).map_err(|e| e.to_string())) {
        let _ = app.emit("farm://state", s);
    }
    if let Ok(g) = with_conn(app, |c| crate::game::state(c, &crate::game::today()).map_err(|e| e.to_string())) {
        let _ = app.emit("game://state", g);
    }
}

#[tauri::command(async)]
pub fn farm_state(app: AppHandle) -> Result<FarmState, String> {
    with_conn(&app, |c| state(c, &crate::game::today(), now_ms()).map_err(|e| e.to_string()))
}

#[tauri::command(async)]
pub fn farm_plant(app: AppHandle, idx: i64, crop_id: String) -> Result<(), String> {
    with_conn(&app, |c| plant(c, idx, &crop_id, &crate::game::today(), now_ms()))?;
    emit(&app);
    Ok(())
}

#[tauri::command(async)]
pub fn farm_water(app: AppHandle, idx: i64) -> Result<(), String> {
    with_conn(&app, |c| water(c, idx, now_ms()))?;
    emit(&app);
    Ok(())
}

#[tauri::command(async)]
pub fn farm_harvest(app: AppHandle, idx: i64) -> Result<serde_json::Value, String> {
    let (crop_id, xp, level_up) = with_conn(&app, |c| harvest(c, idx, now_ms()))?;
    emit(&app);
    if let Some(l) = level_up {
        let _ = app.emit("farm://levelup", l);
    }
    Ok(serde_json::json!({ "cropId": crop_id, "xp": xp, "levelUp": level_up }))
}

#[tauri::command(async)]
pub fn farm_sell(app: AppHandle, crop_id: String, qty: i64) -> Result<i64, String> {
    let coins = with_conn(&app, |c| sell(c, &crop_id, qty, &crate::game::today(), now_ms()))?;
    emit(&app);
    Ok(coins)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store;

    const DAY: &str = "2026-11-30";

    fn farm() -> Connection {
        let c = store::open_in_memory().unwrap();
        c.execute("UPDATE progress SET coins = 1000", []).unwrap();
        c
    }

    #[test]
    fn full_cycle() {
        let c = farm();
        plant(&c, 0, "carrot", DAY, 0).unwrap();
        assert_eq!(plant(&c, 0, "carrot", DAY, 0).unwrap_err(), "Something is already growing there.");
        assert_eq!(harvest(&c, 0, 59 * 60_000).unwrap_err(), "Not ready yet.");
        water(&c, 0, 0).unwrap();
        // 60 min minus 20% = 48 min.
        let (crop_id, xp, _) = harvest(&c, 0, 48 * 60_000).unwrap();
        assert_eq!((crop_id.as_str(), xp), ("carrot", 6));
        let earned = sell(&c, "carrot", 5, DAY, 0).unwrap();
        assert_eq!(earned, 20, "only one in the barn");
        let s = state(&c, DAY, 50 * 60_000).unwrap();
        assert_eq!(s.coins, 1000 - 8 + 20);
        assert_eq!(s.sold_today, 1);
    }

    #[test]
    fn gates() {
        let c = farm();
        assert!(plant(&c, 0, "eggplant", DAY, 0).unwrap_err().contains("level 8"));
        assert_eq!(plant(&c, 8, "carrot", DAY, 0).unwrap_err(), "That plot isn't open yet.");
        c.execute("UPDATE progress SET coins = 2", []).unwrap();
        assert_eq!(plant(&c, 1, "carrot", DAY, 0).unwrap_err(), "Not enough coins for those seeds.");
    }

    #[test]
    fn well_empties_and_refills() {
        let c = farm();
        for i in 0..4 {
            plant(&c, i, "sunflower", DAY, 0).unwrap();
            water(&c, i, 0).unwrap();
        }
        let s = state(&c, DAY, 0).unwrap();
        assert_eq!(s.water, 2);
        let s = state(&c, DAY, WELL_REFILL_MS * 2 + 5).unwrap();
        assert_eq!(s.water, 4);
        let s = state(&c, DAY, WELL_REFILL_MS * 50).unwrap();
        assert_eq!(s.water, WELL_MAX);
        assert!(s.next_water_at.is_none());
    }

    #[test]
    fn market_cap_per_day() {
        let c = farm();
        c.execute("INSERT INTO barn (crop_id, qty) VALUES ('sunflower', 60)", []).unwrap();
        assert_eq!(sell(&c, "sunflower", 50, DAY, 0).unwrap(), 40 * 12);
        assert!(sell(&c, "sunflower", 1, DAY, 0).unwrap_err().contains("full"));
        assert_eq!(sell(&c, "sunflower", 50, "2026-12-01", 0).unwrap(), 20 * 12);
    }

    #[test]
    fn levels_open_plots() {
        assert_eq!(unlocked_plots(1), 4);
        assert_eq!(unlocked_plots(9), 9);
        assert_eq!(farm_level(0).0, 1);
        assert_eq!(farm_level(60).0, 2);
        assert_eq!(farm_level(60 + 120).0, 3);
    }
}
