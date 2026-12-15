//! Weather for the island and the dock, from Open-Meteo (free, no key).
//!
//! Nothing is sent until the user picks a place (a city search, or "Use my
//! location" through Windows Location). Coordinates are rounded to about a
//! kilometre before they leave the PC. One forecast is shared by every window
//! and refreshed at most every 20 minutes; offline, the last one is shown
//! with its age.

use std::time::Duration;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::store::Store;

const FRESH_MS: i64 = 20 * 60 * 1000;
/// After a failed fetch, wait this long before trying again.
const RETRY_MS: i64 = 3 * 60 * 1000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    pub name: String,
    /// Region / state, may be empty.
    pub admin: String,
    pub country: String,
    pub lat: f64,
    pub lon: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Current {
    pub temp: f64,
    pub feels: f64,
    pub humidity: f64,
    pub code: i32,
    pub is_day: bool,
    pub wind: f64,
    pub precip: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Hour {
    /// Local time "2026-12-16T14:00"
    pub time: String,
    pub temp: f64,
    pub code: i32,
    pub rain: Option<f64>,
    pub is_day: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Day {
    /// "2026-12-16"
    pub date: String,
    pub code: i32,
    pub max: f64,
    pub min: f64,
    pub rain: Option<f64>,
    pub sunrise: String,
    pub sunset: String,
    pub uv: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Forecast {
    pub place: Place,
    /// UTC ms of the fetch
    pub fetched_at: i64,
    /// The place's UTC offset, seconds (to show its local time).
    pub utc_offset: i64,
    pub current: Current,
    pub hours: Vec<Hour>,
    pub days: Vec<Day>,
    pub aqi: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WeatherAnswer {
    pub place: Option<Place>,
    pub forecast: Option<Forecast>,
    /// "ok" | "noplace" | "offline" | "loading"
    pub status: String,
}

/// ~1 km: enough for a forecast, not enough to find a house.
pub fn round_coord(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn ensure(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS weather_place (id INTEGER PRIMARY KEY CHECK (id = 1), body TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS weather_cache (id INTEGER PRIMARY KEY CHECK (id = 1), body TEXT NOT NULL, tried_at INTEGER NOT NULL DEFAULT 0);",
    )
}

fn load_place(conn: &Connection) -> rusqlite::Result<Option<Place>> {
    ensure(conn)?;
    let b: Option<String> = conn.query_row("SELECT body FROM weather_place WHERE id = 1", [], |r| r.get(0)).optional()?;
    Ok(b.and_then(|b| serde_json::from_str(&b).ok()))
}

fn save_place(conn: &Connection, p: Option<&Place>) -> rusqlite::Result<()> {
    ensure(conn)?;
    match p {
        Some(p) => {
            conn.execute("INSERT OR REPLACE INTO weather_place (id, body) VALUES (1, ?1)", params![serde_json::to_string(p).unwrap_or_default()])?;
        }
        None => {
            conn.execute("DELETE FROM weather_place", [])?;
        }
    }
    conn.execute("DELETE FROM weather_cache", [])?;
    Ok(())
}

fn load_cache(conn: &Connection) -> rusqlite::Result<(Option<Forecast>, i64)> {
    ensure(conn)?;
    let row: Option<(String, i64)> = conn.query_row("SELECT body, tried_at FROM weather_cache WHERE id = 1", [], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
    Ok(match row {
        Some((b, t)) => (serde_json::from_str(&b).ok(), t),
        None => (None, 0),
    })
}

fn save_cache(conn: &Connection, f: Option<&Forecast>, tried_at: i64) -> rusqlite::Result<()> {
    ensure(conn)?;
    match f {
        Some(f) => {
            conn.execute("INSERT OR REPLACE INTO weather_cache (id, body, tried_at) VALUES (1, ?1, ?2)", params![serde_json::to_string(f).unwrap_or_default(), tried_at])?;
        }
        None => {
            conn.execute("UPDATE weather_cache SET tried_at = ?1 WHERE id = 1", params![tried_at])?;
        }
    }
    Ok(())
}

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new().timeout(Duration::from_secs(10)).user_agent("Cloudy desktop (weather)").build()
}

fn enc(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

#[derive(Deserialize)]
struct GeoResults {
    #[serde(default)]
    results: Vec<GeoHit>,
}

#[derive(Deserialize)]
struct GeoHit {
    name: String,
    latitude: f64,
    longitude: f64,
    #[serde(default)]
    country: String,
    #[serde(default)]
    admin1: String,
}

fn search(query: &str, lang: &str) -> Result<Vec<Place>, String> {
    let url = format!("https://geocoding-api.open-meteo.com/v1/search?name={}&count=6&language={}&format=json", enc(query), enc(lang));
    let r: GeoResults = agent().get(&url).call().map_err(|_| "Couldn't reach the weather service. Check your connection.".to_string())?.into_json().map_err(|_| "The weather service sent something odd. Try again.".to_string())?;
    Ok(r.results.into_iter().map(|h| Place { name: h.name, admin: h.admin1, country: h.country, lat: h.latitude, lon: h.longitude }).collect())
}

#[derive(Deserialize)]
struct Raw {
    utc_offset_seconds: i64,
    current: RawCurrent,
    hourly: RawHourly,
    daily: RawDaily,
}

#[derive(Deserialize)]
struct RawCurrent {
    temperature_2m: f64,
    apparent_temperature: f64,
    relative_humidity_2m: f64,
    is_day: i32,
    weather_code: i32,
    wind_speed_10m: f64,
    precipitation: f64,
    time: String,
}

#[derive(Deserialize)]
struct RawHourly {
    time: Vec<String>,
    temperature_2m: Vec<f64>,
    weather_code: Vec<i32>,
    precipitation_probability: Vec<Option<f64>>,
    is_day: Vec<i32>,
}

#[derive(Deserialize)]
struct RawDaily {
    time: Vec<String>,
    weather_code: Vec<i32>,
    temperature_2m_max: Vec<f64>,
    temperature_2m_min: Vec<f64>,
    precipitation_probability_max: Vec<Option<f64>>,
    sunrise: Vec<String>,
    sunset: Vec<String>,
    uv_index_max: Vec<Option<f64>>,
}

/// Turn Open-Meteo's columns into rows: the next 24 hours from now, 7 days.
fn shape(raw: Raw, place: Place, now: i64) -> Forecast {
    let h = raw.hourly;
    // Hours start at the current local hour.
    let start = h.time.iter().position(|t| t.get(..13) == raw.current.time.get(..13)).unwrap_or(0);
    let hours = (start..h.time.len().min(start + 24))
        .map(|i| Hour { time: h.time[i].clone(), temp: h.temperature_2m[i], code: h.weather_code[i], rain: h.precipitation_probability.get(i).copied().flatten(), is_day: h.is_day.get(i) == Some(&1) })
        .collect();
    let d = raw.daily;
    let days = (0..d.time.len())
        .map(|i| Day {
            date: d.time[i].clone(),
            code: d.weather_code[i],
            max: d.temperature_2m_max[i],
            min: d.temperature_2m_min[i],
            rain: d.precipitation_probability_max.get(i).copied().flatten(),
            sunrise: d.sunrise.get(i).cloned().unwrap_or_default(),
            sunset: d.sunset.get(i).cloned().unwrap_or_default(),
            uv: d.uv_index_max.get(i).copied().flatten(),
        })
        .collect();
    let c = raw.current;
    Forecast {
        place,
        fetched_at: now,
        utc_offset: raw.utc_offset_seconds,
        current: Current { temp: c.temperature_2m, feels: c.apparent_temperature, humidity: c.relative_humidity_2m, code: c.weather_code, is_day: c.is_day == 1, wind: c.wind_speed_10m, precip: c.precipitation },
        hours,
        days,
        aqi: None,
    }
}

fn fetch(place: &Place, now: i64) -> Result<Forecast, String> {
    let (lat, lon) = (round_coord(place.lat), round_coord(place.lon));
    let url = format!(
        "https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}\
         &current=temperature_2m,apparent_temperature,relative_humidity_2m,is_day,weather_code,wind_speed_10m,precipitation\
         &hourly=temperature_2m,weather_code,precipitation_probability,is_day\
         &daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset,uv_index_max\
         &timezone=auto&forecast_days=7"
    );
    let a = agent();
    let raw: Raw = a.get(&url).call().map_err(|_| "offline".to_string())?.into_json().map_err(|e| e.to_string())?;
    let mut f = shape(raw, place.clone(), now);
    // Air quality is a nice extra: never fail the forecast over it.
    let aq = format!("https://air-quality-api.open-meteo.com/v1/air-quality?latitude={lat}&longitude={lon}&current=us_aqi");
    #[derive(Deserialize)]
    struct Aq {
        current: AqCur,
    }
    #[derive(Deserialize)]
    struct AqCur {
        us_aqi: Option<f64>,
    }
    f.aqi = a.get(&aq).call().ok().and_then(|r| r.into_json::<Aq>().ok()).and_then(|a| a.current.us_aqi);
    Ok(f)
}

fn with_conn<T>(app: &AppHandle, f: impl FnOnce(&Connection) -> rusqlite::Result<T>) -> Result<T, String> {
    let store = app.try_state::<Store>().ok_or("Cloudy is still starting up.")?;
    let conn = store.0.lock().map_err(|e| e.to_string())?;
    f(&conn).map_err(|e| e.to_string())
}

/// The forecast for the chosen place: cached, refreshed when 20 minutes old.
#[tauri::command]
pub async fn weather_get(app: AppHandle, force: Option<bool>) -> WeatherAnswer {
    let Ok(Some(place)) = with_conn(&app, load_place) else {
        return WeatherAnswer { place: None, forecast: None, status: "noplace".into() };
    };
    let now = crate::agents::now_ms();
    let (cached, tried) = with_conn(&app, load_cache).unwrap_or((None, 0));
    let fresh = cached.as_ref().is_some_and(|f| now - f.fetched_at < FRESH_MS && f.place == place);
    let backoff = now - tried < RETRY_MS;
    if fresh && !force.unwrap_or(false) || (backoff && cached.is_some() && !force.unwrap_or(false)) {
        return WeatherAnswer { place: Some(place), forecast: cached, status: "ok".into() };
    }
    let p = place.clone();
    let got = tauri::async_runtime::spawn_blocking(move || fetch(&p, now)).await.unwrap_or(Err("offline".into()));
    match got {
        Ok(f) => {
            let _ = with_conn(&app, |c| save_cache(c, Some(&f), now));
            let _ = app.emit("weather://updated", ());
            WeatherAnswer { place: Some(place), forecast: Some(f), status: "ok".into() }
        }
        Err(_) => {
            let _ = with_conn(&app, |c| save_cache(c, None, now));
            let forecast = cached.filter(|f| f.place == place);
            WeatherAnswer { place: Some(place), forecast, status: "offline".into() }
        }
    }
}

#[tauri::command]
pub async fn weather_search(query: String, lang: Option<String>) -> Result<Vec<Place>, String> {
    let q: String = query.trim().chars().take(80).collect();
    if q.chars().count() < 2 {
        return Ok(Vec::new());
    }
    let lang: String = lang.unwrap_or_else(|| "en".into()).chars().filter(|c| c.is_ascii_alphabetic()).take(5).collect();
    tauri::async_runtime::spawn_blocking(move || search(&q, if lang.is_empty() { "en" } else { &lang })).await.map_err(|e| e.to_string())?
}

/// Choose the place (or forget it with None).
#[tauri::command(async)]
pub fn weather_set_place(app: AppHandle, place: Option<Place>) -> Result<(), String> {
    if let Some(p) = &place {
        if !(-90.0..=90.0).contains(&p.lat) || !(-180.0..=180.0).contains(&p.lon) || p.name.len() > 120 {
            return Err("That place doesn't look right.".into());
        }
    }
    let place = place.map(|p| Place { lat: round_coord(p.lat), lon: round_coord(p.lon), name: p.name.chars().take(80).collect(), admin: p.admin.chars().take(80).collect(), country: p.country.chars().take(60).collect() });
    with_conn(&app, |c| save_place(c, place.as_ref()))?;
    let _ = app.emit("weather://updated", ());
    Ok(())
}

/// Where this PC is, from Windows Location (asks Windows' permission).
#[tauri::command]
pub async fn weather_locate() -> Result<Place, String> {
    tauri::async_runtime::spawn_blocking(platform::locate).await.map_err(|e| e.to_string())?
}

#[cfg(windows)]
mod platform {
    use super::{round_coord, Place};
    use windows::Devices::Geolocation::{GeolocationAccessStatus, Geolocator};

    pub fn locate() -> Result<Place, String> {
        use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};
        // SAFETY: per-thread WinRT init.
        unsafe {
            let _ = RoInitialize(RO_INIT_MULTITHREADED);
        }
        let denied = || "Windows didn't share your location. Turn on Location (and \"Let desktop apps access your location\") in Settings, or search for your city.".to_string();
        let access = Geolocator::RequestAccessAsync().and_then(|op| op.get()).map_err(|_| denied())?;
        if access != GeolocationAccessStatus::Allowed {
            return Err(denied());
        }
        let g = Geolocator::new().map_err(|_| denied())?;
        let pos = g.GetGeopositionAsync().and_then(|op| op.get()).map_err(|_| "Couldn't find your location right now. Try searching for your city.".to_string())?;
        let p = pos.Coordinate().and_then(|c| c.Point()).and_then(|p| p.Position()).map_err(|_| denied())?;
        Ok(Place { name: "My location".into(), admin: String::new(), country: String::new(), lat: round_coord(p.Latitude), lon: round_coord(p.Longitude) })
    }
}

#[cfg(not(windows))]
mod platform {
    use super::Place;
    pub fn locate() -> Result<Place, String> {
        Err("Not available on this platform.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::{load_cache, load_place, round_coord, save_cache, save_place, shape, Place, Raw};

    fn place() -> Place {
        Place { name: "Manila".into(), admin: "Metro Manila".into(), country: "Philippines".into(), lat: 14.6, lon: 120.98 }
    }

    #[test]
    fn rounds_to_about_a_kilometre() {
        assert_eq!(round_coord(14.599512), 14.6);
        assert_eq!(round_coord(-33.86785), -33.87);
    }

    #[test]
    fn shapes_columns_into_rows_from_the_current_hour() {
        let raw: Raw = serde_json::from_value(serde_json::json!({
            "utc_offset_seconds": 28800,
            "current": { "time": "2026-12-16T14:15", "temperature_2m": 31.2, "apparent_temperature": 36.0, "relative_humidity_2m": 70.0, "is_day": 1, "weather_code": 2, "wind_speed_10m": 9.0, "precipitation": 0.0 },
            "hourly": { "time": ["2026-12-16T13:00", "2026-12-16T14:00", "2026-12-16T15:00"], "temperature_2m": [30.0, 31.0, 32.0], "weather_code": [1, 2, 61], "precipitation_probability": [0.0, null, 80.0], "is_day": [1, 1, 1] },
            "daily": { "time": ["2026-12-16"], "weather_code": [61], "temperature_2m_max": [33.0], "temperature_2m_min": [25.0], "precipitation_probability_max": [80.0], "sunrise": ["2026-12-16T06:12"], "sunset": ["2026-12-16T17:28"], "uv_index_max": [9.5] }
        }))
        .unwrap();
        let f = shape(raw, place(), 1);
        assert_eq!(f.hours.len(), 2);
        assert_eq!(f.hours[0].time, "2026-12-16T14:00");
        assert_eq!(f.hours[0].rain, None);
        assert_eq!(f.hours[1].rain, Some(80.0));
        assert_eq!(f.days[0].sunset, "2026-12-16T17:28");
        assert!(f.current.is_day);
    }

    #[test]
    fn a_new_place_drops_the_old_forecast() {
        let conn = crate::store::open_in_memory().unwrap();
        assert_eq!(load_place(&conn).unwrap(), None);
        save_place(&conn, Some(&place())).unwrap();
        assert_eq!(load_place(&conn).unwrap(), Some(place()));
        let raw: Raw = serde_json::from_value(serde_json::json!({
            "utc_offset_seconds": 0,
            "current": { "time": "2026-12-16T14:15", "temperature_2m": 1.0, "apparent_temperature": 1.0, "relative_humidity_2m": 1.0, "is_day": 0, "weather_code": 0, "wind_speed_10m": 0.0, "precipitation": 0.0 },
            "hourly": { "time": [], "temperature_2m": [], "weather_code": [], "precipitation_probability": [], "is_day": [] },
            "daily": { "time": [], "weather_code": [], "temperature_2m_max": [], "temperature_2m_min": [], "precipitation_probability_max": [], "sunrise": [], "sunset": [], "uv_index_max": [] }
        }))
        .unwrap();
        save_cache(&conn, Some(&shape(raw, place(), 5)), 5).unwrap();
        assert!(load_cache(&conn).unwrap().0.is_some());
        save_place(&conn, None).unwrap();
        assert!(load_cache(&conn).unwrap().0.is_none());
    }
}

#[cfg(test)]
mod live {
    #[test]
    #[ignore]
    fn live_weather() {
        let hits = super::search("Batangas", "en").unwrap();
        println!("{:?}", hits.iter().map(|h| format!("{} {} {}", h.name, h.admin, h.country)).collect::<Vec<_>>());
        let f = super::fetch(&hits[0], 0).unwrap();
        println!("now {}°C code {} day {} | {} hours, {} days, aqi {:?}", f.current.temp, f.current.code, f.current.is_day, f.hours.len(), f.days.len(), f.aqi);
    }
}
