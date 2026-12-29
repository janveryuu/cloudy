//! Cloudy's resting pets and widgets without a browser.
//!
//! The same TypeScript scenes the web pages use run in QuickJS. A stand-in
//! canvas records their drawing calls as numbers (`ops`), and `paint` replays
//! them with Direct2D in software into a transparent layered window.

#[cfg(windows)]
pub mod paint;
#[cfg(windows)]
pub mod script;
#[cfg(windows)]
pub mod sound;
#[cfg(windows)]
pub mod surface;

pub mod color;
pub mod genie;
pub mod liquid;
