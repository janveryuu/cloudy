//! Store: buy accessories with earned coins, equip one per slot, and unlock a
//! Mythic aura for completing a set. Prices come from the shared catalog
//! compiled into the binary, never from the UI.

use std::collections::HashMap;
use std::sync::OnceLock;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::agents::now_ms;
use crate::store::Store;

const CATALOG_JSON: &str = include_str!("../../../../packages/pet-rig/src/catalog.json");

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: String,
    pub slot: String,
    pub price: i64,
    pub min_level: u32,
    pub set: Option<String>,
    #[serde(default)]
    pub reward: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SetDef {
    pub items: Vec<String>,
    pub aura: String,
}

#[derive(Debug, Deserialize)]
pub struct Catalog {
    pub sets: HashMap<String, SetDef>,
    pub items: Vec<Item>,
}

pub fn catalog() -> &'static Catalog {
    static C: OnceLock<Catalog> = OnceLock::new();
    C.get_or_init(|| serde_json::from_str(CATALOG_JSON).expect("catalog.json is valid"))
}

fn item(id: &str) -> Option<&'static Item> {
    catalog().items.iter().find(|i| i.id == id)
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ShopState {
    pub owned: Vec<String>,
    pub equipped: Vec<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BuyResult {
    pub item_id: String,
    pub coins_left: i64,
    /// Aura unlocked by completing a set with this purchase.
    pub unlocked: Option<String>,
}

pub fn state(conn: &Connection) -> rusqlite::Result<ShopState> {
    let mut stmt = conn.prepare("SELECT item_id, equipped FROM inventory ORDER BY acquired_at")?;
    let rows: Vec<(String, i64)> = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.filter_map(Result::ok).collect();
    Ok(ShopState {
        owned: rows.iter().map(|r| r.0.clone()).collect(),
        equipped: rows.iter().filter(|r| r.1 != 0).map(|r| r.0.clone()).collect(),
    })
}

fn owns(conn: &Connection, id: &str) -> rusqlite::Result<bool> {
    Ok(conn.query_row("SELECT 1 FROM inventory WHERE item_id = ?1", [id], |_| Ok(())).optional()?.is_some())
}

pub fn buy(conn: &Connection, item_id: &str, level: u32, now: i64) -> Result<BuyResult, String> {
    let it = item(item_id).ok_or("That item isn't in the store.")?;
    if it.reward {
        return Err("This one can't be bought. Complete its set to unlock it.".into());
    }
    if owns(conn, item_id).map_err(|e| e.to_string())? {
        return Err("You already have this.".into());
    }
    if level < it.min_level {
        return Err(format!("Unlocks at level {}.", it.min_level));
    }
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let changed = tx
        .execute("UPDATE progress SET coins = coins - ?1 WHERE id = 1 AND coins >= ?1", [it.price])
        .map_err(|e| e.to_string())?;
    if changed != 1 {
        return Err("Not enough coins yet.".into());
    }
    let day = crate::game::today();
    tx.execute(
        "INSERT INTO ledger (reason, xp, coins, ref, day, created_at) VALUES ('purchase', 0, ?1, ?2, ?3, ?4)",
        params![-it.price, format!("buy:{item_id}"), day, now],
    )
    .map_err(|e| e.to_string())?;
    tx.execute("INSERT INTO inventory (item_id, acquired_at) VALUES (?1, ?2)", params![item_id, now])
        .map_err(|e| e.to_string())?;

    // Completing a set unlocks its Mythic aura.
    let mut unlocked = None;
    if let Some(set_id) = &it.set {
        if let Some(set) = catalog().sets.get(set_id) {
            let complete = set.items.iter().all(|i| owns(&tx, i).unwrap_or(false));
            if complete && !owns(&tx, &set.aura).unwrap_or(true) {
                tx.execute("INSERT INTO inventory (item_id, acquired_at) VALUES (?1, ?2)", params![set.aura, now])
                    .map_err(|e| e.to_string())?;
                unlocked = Some(set.aura.clone());
            }
        }
    }
    let coins_left: i64 = tx.query_row("SELECT coins FROM progress WHERE id = 1", [], |r| r.get(0)).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(BuyResult { item_id: item_id.into(), coins_left, unlocked })
}

pub fn equip(conn: &Connection, item_id: &str, on: bool) -> Result<(), String> {
    let it = item(item_id).ok_or("That item isn't in the store.")?;
    if !owns(conn, item_id).map_err(|e| e.to_string())? {
        return Err("Buy it first.".into());
    }
    if on {
        // One item per slot.
        let same_slot: Vec<&str> = catalog().items.iter().filter(|i| i.slot == it.slot).map(|i| i.id.as_str()).collect();
        for other in same_slot {
            conn.execute("UPDATE inventory SET equipped = 0 WHERE item_id = ?1", [other]).map_err(|e| e.to_string())?;
        }
    }
    conn.execute("UPDATE inventory SET equipped = ?1 WHERE item_id = ?2", params![on as i64, item_id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn emit<R: Runtime>(app: &AppHandle<R>) {
    let Some(store) = app.try_state::<Store>() else { return };
    if let Ok(conn) = store.0.lock() {
        if let Ok(s) = state(&conn) {
            let _ = app.emit("shop://state", s);
        }
        if let Ok(g) = crate::game::state(&conn, &crate::game::today()) {
            let _ = app.emit("game://state", g);
        }
    };
}

#[tauri::command(async)]
pub fn shop_state(store: tauri::State<'_, Store>) -> Result<ShopState, String> {
    let conn = store.0.lock().map_err(|e| e.to_string())?;
    state(&conn).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn shop_buy(app: AppHandle, item_id: String) -> Result<BuyResult, String> {
    let result = {
        let store = app.try_state::<Store>().ok_or("Cloudy is still starting up.")?;
        let conn = store.0.lock().map_err(|e| e.to_string())?;
        let level = crate::game::state(&conn, &crate::game::today()).map_err(|e| e.to_string())?.level;
        let r = buy(&conn, &item_id, level, now_ms())?;
        // New things go straight on.
        equip(&conn, &item_id, true)?;
        if let Some(aura) = &r.unlocked {
            equip(&conn, aura, true)?;
        }
        r
    };
    emit(&app);
    Ok(result)
}

#[tauri::command(async)]
pub fn shop_equip(app: AppHandle, item_id: String, on: bool) -> Result<(), String> {
    {
        let store = app.try_state::<Store>().ok_or("Cloudy is still starting up.")?;
        let conn = store.0.lock().map_err(|e| e.to_string())?;
        equip(&conn, &item_id, on)?;
    }
    emit(&app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store;

    fn rich() -> Connection {
        let c = store::open_in_memory().unwrap();
        c.execute("UPDATE progress SET coins = 5000", []).unwrap();
        c
    }

    #[test]
    fn catalog_is_consistent() {
        let cat = catalog();
        for set in cat.sets.values() {
            for i in &set.items {
                assert!(item(i).is_some(), "set item {i} missing");
            }
            assert!(item(&set.aura).is_some_and(|a| a.reward && a.slot == "aura"));
        }
        let mut ids: Vec<_> = cat.items.iter().map(|i| &i.id).collect();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), cat.items.len(), "duplicate ids");
    }

    #[test]
    fn buy_rules() {
        let c = store::open_in_memory().unwrap();
        assert_eq!(buy(&c, "party_hat", 1, 0).unwrap_err(), "Not enough coins yet.");
        c.execute("UPDATE progress SET coins = 100", []).unwrap();
        assert_eq!(buy(&c, "crown", 1, 0).unwrap_err(), "Unlocks at level 8.");
        let r = buy(&c, "party_hat", 1, 0).unwrap();
        assert_eq!(r.coins_left, 20);
        assert_eq!(buy(&c, "party_hat", 1, 0).unwrap_err(), "You already have this.");
        assert!(buy(&c, "aura_arcane", 50, 0).is_err());
        assert!(buy(&c, "nope", 50, 0).is_err());
    }

    #[test]
    fn set_completion_unlocks_aura_once() {
        let c = rich();
        for id in ["wizard_hat", "round_glasses", "wand"] {
            assert!(buy(&c, id, 50, 0).unwrap().unlocked.is_none());
        }
        assert_eq!(buy(&c, "owl", 50, 0).unwrap().unlocked.as_deref(), Some("aura_arcane"));
        assert!(state(&c).unwrap().owned.contains(&"aura_arcane".to_string()));
    }

    #[test]
    fn one_item_per_slot() {
        let c = rich();
        buy(&c, "party_hat", 50, 0).unwrap();
        buy(&c, "beanie", 50, 0).unwrap();
        equip(&c, "party_hat", true).unwrap();
        equip(&c, "beanie", true).unwrap();
        assert_eq!(state(&c).unwrap().equipped, vec!["beanie".to_string()]);
        assert!(equip(&c, "crown", true).is_err(), "not owned");
    }
}
