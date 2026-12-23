// Runs before the styles apply, so see-through windows never flash a background.
document.documentElement.dataset.window = new URLSearchParams(location.search).get("window") || "lab";
