//! XP, levels, coins, streaks and daily quests.
//!
//! Integrity rules: every grant goes through [`grant`], which applies daily
//! caps and the streak bonus and writes an append-only ledger row. A `ref`
//! makes a grant idempotent (the same agent turn can never pay twice).
//! Days are the user's local calendar day; timestamps are UTC ms.

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::agents::now_ms;
use crate::store::Store;

pub const MAX_LEVEL: u32 = 50;

/// XP needed to go from `level` to `level + 1`. Early levels come fast
/// (L1 → L2 is under 50 XP); the full climb to 50 is about 14k XP, roughly
/// three months at ~150 XP a day.
pub fn xp_to_next(level: u32) -> i64 {
    (40.0 + 6.0 * (level as f64).powf(1.15)).round() as i64
}

/// (level, xp into level, xp needed for this level) from a running total.
pub fn level_of(xp_total: i64) -> (u32, i64, i64) {
    let mut level = 1;
    let mut rest = xp_total.max(0);
    while level < MAX_LEVEL && rest >= xp_to_next(level) {
        rest -= xp_to_next(level);
        level += 1;
    }
    let need = if level >= MAX_LEVEL { 0 } else { xp_to_next(level) };
    (level, rest, need)
}

/// Base XP and daily XP cap for each reason.
pub fn rule(reason: &str) -> Option<(i64, i64)> {
    Some(match reason {
        "water" => (5, 40),
        "stretch" => (5, 40),
        "eyes" => (3, 24),
        "posture" => (3, 24),
        "focus" => (20, 160),
        "agent_done" => (10, 30),
        "quest" => (15, 45),
        _ => return None,
    })
}

pub fn streak_bonus_pct(streak_days: i64) -> i64 {
    ((streak_days - 1).clamp(0, 3)) * 10
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Quest {
    pub id: String,
    pub label: String,
    pub progress: i64,
    pub goal: i64,
    pub claimed: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameState {
    pub level: u32,
    pub xp_into_level: i64,
    pub xp_for_level: i64,
    pub xp_total: i64,
    pub coins: i64,
    pub streak_days: i64,
    pub streak_bonus_pct: i64,
    pub today_xp: i64,
    pub quests: Vec<Quest>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GrantResult {
    pub xp: i64,
    pub coins: i64,
    pub leveled_up_to: Option<u32>,
}

/// Quest pool: (id, label, goal, event that advances it).
const QUESTS: &[(&str, &str, i64, &str)] = &[
    ("water3", "Drink water 3 times", 3, "water"),
    ("focus1", "Finish a focus block", 1, "focus"),
    ("active60", "Stay active for 60 minutes", 60, "active_minute"),
    ("agent2", "Let an agent finish 2 tasks", 2, "agent_done"),
    ("stretch2", "Take 2 stretch breaks", 2, "stretch"),
    ("pat5", "Pat Cloudy 5 times", 5, "pat"),
];

pub fn today() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}

fn yesterday_of(day: &str) -> Option<String> {
    let d = chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").ok()?;
    Some((d - chrono::Duration::days(1)).format("%Y-%m-%d").to_string())
}

/// Three quests per day, picked deterministically from the date.
fn quests_for(day: &str) -> Vec<&'static (&'static str, &'static str, i64, &'static str)> {
    let seed = day.bytes().fold(7u64, |h, b| h.wrapping_mul(31).wrapping_add(b as u64));
    let mut picked = Vec::new();
    let mut i = seed as usize;
    while picked.len() < 3 {
        let q = &QUESTS[i % QUESTS.len()];
        if !picked.iter().any(|p: &&(&str, &str, i64, &str)| p.0 == q.0) {
            picked.push(q);
        }
        i = i.wrapping_mul(7).wrapping_add(3);
    }
    picked
}

fn ensure_quests(conn: &Connection, day: &str) -> rusqlite::Result<()> {
    for q in quests_for(day) {
        conn.execute(
            "INSERT OR IGNORE INTO quests (day, quest_id, goal) VALUES (?1, ?2, ?3)",
            params![day, q.0, q.2],
        )?;
    }
    Ok(())
}

/// Advance today's quests that listen to `event`.
pub fn record_progress(conn: &Connection, day: &str, event: &str, amount: i64) -> rusqlite::Result<()> {
    ensure_quests(conn, day)?;
    for q in quests_for(day).into_iter().filter(|q| q.3 == event) {
        conn.execute(
            "UPDATE quests SET progress = MIN(goal, progress + ?1) WHERE day = ?2 AND quest_id = ?3",
            params![amount, day, q.0],
        )?;
    }
    Ok(())
}

/// Pay XP (and coins = XP / 2) for a reason, respecting caps and idempotency.
pub fn grant(conn: &Connection, reason: &str, reference: Option<&str>, day: &str, now: i64) -> rusqlite::Result<GrantResult> {
    let none = GrantResult { xp: 0, coins: 0, leveled_up_to: None };
    let Some((base, cap)) = rule(reason) else { return Ok(none) };
    if let Some(r) = reference {
        let seen: Option<i64> = conn.query_row("SELECT id FROM ledger WHERE ref = ?1", [r], |x| x.get(0)).optional()?;
        if seen.is_some() {
            return Ok(none);
        }
    }

    // Streak: first grant of a new day extends or resets it.
    let (xp_total, streak, last_day): (i64, i64, Option<String>) = conn.query_row(
        "SELECT xp_total, streak_days, streak_last_day FROM progress WHERE id = 1",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    let streak = match last_day.as_deref() {
        Some(d) if d == day => streak,
        Some(d) if Some(d.to_owned()) == yesterday_of(day) => streak + 1,
        _ => 1,
    };

    let earned_today: i64 = conn.query_row(
        "SELECT COALESCE(SUM(xp), 0) FROM ledger WHERE day = ?1 AND reason = ?2",
        params![day, reason],
        |r| r.get(0),
    )?;
    let with_bonus = base + base * streak_bonus_pct(streak) / 100;
    let room = (cap + cap * streak_bonus_pct(streak) / 100 - earned_today).max(0);
    let xp = with_bonus.min(room);
    let coins = xp / 2;

    conn.execute(
        "UPDATE progress SET streak_days = ?1, streak_last_day = ?2, xp_total = xp_total + ?3, coins = coins + ?4 WHERE id = 1",
        params![streak, day, xp, coins],
    )?;
    if xp > 0 || reference.is_some() {
        conn.execute(
            "INSERT INTO ledger (reason, xp, coins, ref, day, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![reason, xp, coins, reference, day, now],
        )?;
    }
    let before = level_of(xp_total).0;
    let after = level_of(xp_total + xp).0;
    Ok(GrantResult { xp, coins, leveled_up_to: (after > before).then_some(after) })
}

pub fn state(conn: &Connection, day: &str) -> rusqlite::Result<GameState> {
    ensure_quests(conn, day)?;
    let (xp_total, coins, streak, last_day): (i64, i64, i64, Option<String>) = conn.query_row(
        "SELECT xp_total, coins, streak_days, streak_last_day FROM progress WHERE id = 1",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )?;
    // A streak only counts if it was continued today or yesterday.
    let alive = matches!(last_day.as_deref(), Some(d) if d == day || Some(d.to_owned()) == yesterday_of(day));
    let streak = if alive { streak } else { 0 };
    let today_xp: i64 = conn.query_row("SELECT COALESCE(SUM(xp), 0) FROM ledger WHERE day = ?1", [day], |r| r.get(0))?;
    let (level, into, need) = level_of(xp_total);
    let mut quests = Vec::new();
    for q in quests_for(day) {
        let (progress, claimed): (i64, i64) = conn.query_row(
            "SELECT progress, claimed FROM quests WHERE day = ?1 AND quest_id = ?2",
            params![day, q.0],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        quests.push(Quest { id: q.0.into(), label: q.1.into(), progress, goal: q.2, claimed: claimed != 0 });
    }
    Ok(GameState {
        level,
        xp_into_level: into,
        xp_for_level: need,
        xp_total,
        coins,
        streak_days: streak,
        streak_bonus_pct: streak_bonus_pct(streak),
        today_xp,
        quests,
    })
}

pub fn claim(conn: &Connection, quest_id: &str, day: &str, now: i64) -> Result<GrantResult, String> {
    let row: Option<(i64, i64, i64)> = conn
        .query_row(
            "SELECT progress, goal, claimed FROM quests WHERE day = ?1 AND quest_id = ?2",
            params![day, quest_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let Some((progress, goal, claimed)) = row else { return Err("That task isn't available today.".into()) };
    if claimed != 0 {
        return Err("Already claimed.".into());
    }
    if progress < goal {
        return Err("Finish the task first.".into());
    }
    conn.execute("UPDATE quests SET claimed = 1 WHERE day = ?1 AND quest_id = ?2", params![day, quest_id])
        .map_err(|e| e.to_string())?;
    let reference = format!("quest:{day}:{quest_id}");
    grant(conn, "quest", Some(&reference), day, now).map_err(|e| e.to_string())
}

// ------------------------------------------------------------ app glue

fn emit_state<R: Runtime>(app: &AppHandle<R>) {
    let Some(store) = app.try_state::<Store>() else { return };
    if let Ok(conn) = store.0.lock() {
        if let Ok(s) = state(&conn, &today()) {
            let _ = app.emit("game://state", s);
        }
    };
}

/// Record something that happened. Pays XP where a rule exists, advances quests,
/// and celebrates level-ups. Safe to call from any thread.
pub fn record<R: Runtime>(app: &AppHandle<R>, event: &str, reference: Option<&str>) {
    let day = today();
    let result = {
        let Some(store) = app.try_state::<Store>() else { return };
        let Ok(conn) = store.0.lock() else { return };
        let _ = record_progress(&conn, &day, event, 1);
        grant(&conn, event, reference, &day, now_ms()).ok()
    };
    if let Some(r) = &result {
        if r.xp > 0 {
            let _ = app.emit("game://xp", serde_json::json!({ "reason": event, "xp": r.xp, "coins": r.coins }));
        }
        if let Some(level) = r.leveled_up_to {
            let _ = app.emit("game://levelup", level);
            crate::reminders::play_cutin(
                app,
                crate::reminders::CutIn { kind: "levelup".into(), title: format!("LEVEL {level}!"), subtitle: Some("Cloudy grew stronger".into()) },
            );
        }
    }
    emit_state(app);
}

#[tauri::command(async)]
pub fn game_state(store: tauri::State<'_, Store>) -> Result<GameState, String> {
    let conn = store.0.lock().map_err(|e| e.to_string())?;
    state(&conn, &today()).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn game_claim(app: AppHandle, quest_id: String) -> Result<GrantResult, String> {
    let r = {
        let store = app.try_state::<Store>().ok_or("Cloudy is still starting up.")?;
        let conn = store.0.lock().map_err(|e| e.to_string())?;
        claim(&conn, &quest_id, &today(), now_ms())?
    };
    if let Some(level) = r.leveled_up_to {
        let _ = app.emit("game://levelup", level);
    }
    emit_state(&app);
    Ok(r)
}

/// UI-originated events that only advance quests (they pay no XP directly).
#[tauri::command(async)]
pub fn game_event(app: AppHandle, kind: String) -> Result<(), String> {
    if kind != "pat" {
        return Err("Unknown event.".into());
    }
    {
        let store = app.try_state::<Store>().ok_or("Cloudy is still starting up.")?;
        let conn = store.0.lock().map_err(|e| e.to_string())?;
        record_progress(&conn, &today(), "pat", 1).map_err(|e| e.to_string())?;
        conn.execute("UPDATE progress SET friendship = friendship + 1 WHERE id = 1", [])
            .map_err(|e| e.to_string())?;
    }
    emit_state(&app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store;

    #[test]
    fn level_curve() {
        assert_eq!(level_of(0), (1, 0, 46));
        assert_eq!(level_of(45).0, 1);
        assert_eq!(level_of(46).0, 2);
        assert_eq!(level_of(i64::MAX / 4).0, MAX_LEVEL);
        assert_eq!(level_of(i64::MAX / 4).2, 0);
        // Total to L50 is about three months at ~150 XP a day.
        let total: i64 = (1..MAX_LEVEL).map(xp_to_next).sum();
        assert!(total > 10_000 && total < 18_000, "{total}");
    }

    #[test]
    fn caps_and_coins() {
        let c = store::open_in_memory().unwrap();
        let mut got = 0;
        for i in 0..10 {
            got += grant(&c, "agent_done", Some(&format!("t{i}")), "2026-11-30", i).unwrap().xp;
        }
        assert_eq!(got, 30, "agent_done capped at 30 per day");
        let coins: i64 = c.query_row("SELECT coins FROM progress", [], |r| r.get(0)).unwrap();
        assert_eq!(coins, 15);
    }

    #[test]
    fn idempotent_refs() {
        let c = store::open_in_memory().unwrap();
        assert_eq!(grant(&c, "focus", Some("f1"), "2026-11-30", 0).unwrap().xp, 20);
        assert_eq!(grant(&c, "focus", Some("f1"), "2026-11-30", 1).unwrap().xp, 0);
    }

    #[test]
    fn streak_grows_and_resets() {
        let c = store::open_in_memory().unwrap();
        grant(&c, "water", None, "2026-11-28", 0).unwrap();
        grant(&c, "water", None, "2026-11-29", 0).unwrap();
        let r = grant(&c, "water", None, "2026-11-30", 0).unwrap();
        assert_eq!(r.xp, 6, "5 + 20% at a 3-day streak, rounded down");
        assert_eq!(state(&c, "2026-11-30").unwrap().streak_days, 3);
        assert_eq!(state(&c, "2026-12-02").unwrap().streak_days, 0, "missed a day");
        grant(&c, "water", None, "2026-12-02", 0).unwrap();
        assert_eq!(state(&c, "2026-12-02").unwrap().streak_days, 1);
    }

    #[test]
    fn unknown_reason_pays_nothing() {
        let c = store::open_in_memory().unwrap();
        assert_eq!(grant(&c, "cheat", None, "2026-11-30", 0).unwrap().xp, 0);
    }

    #[test]
    fn quests_progress_and_claim_once() {
        let c = store::open_in_memory().unwrap();
        let day = "2026-11-30";
        let s = state(&c, day).unwrap();
        assert_eq!(s.quests.len(), 3);
        let q = s.quests[0].clone();
        let event = QUESTS.iter().find(|x| x.0 == q.id).unwrap().3;
        assert!(claim(&c, &q.id, day, 0).is_err(), "not finished yet");
        for _ in 0..q.goal + 3 {
            record_progress(&c, day, event, 1).unwrap();
        }
        let s = state(&c, day).unwrap();
        assert_eq!(s.quests[0].progress, q.goal, "progress clamps at goal");
        assert_eq!(claim(&c, &q.id, day, 0).unwrap().xp, 15);
        assert!(claim(&c, &q.id, day, 0).is_err());
    }

    #[test]
    fn level_up_is_reported() {
        let c = store::open_in_memory().unwrap();
        c.execute("UPDATE progress SET xp_total = 42", []).unwrap();
        let r = grant(&c, "water", None, "2026-11-30", 0).unwrap();
        assert_eq!(r.leveled_up_to, Some(2));
    }
}
