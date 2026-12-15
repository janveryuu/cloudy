import { describe, expect, it } from "vitest";
import { advance, EMPTY_QUEUE, inQuietHours, makePopup, pause, push, releaseHeld } from "./popups";

const toast = (app: string) => makePopup({ kind: "toast", app, title: "Hi", body: "", count: 1 });
const hud = (value: number) => makePopup({ kind: "hud", hud: { kind: "volume", value, muted: false } });
const wifi = () => makePopup({ kind: "wifi", ssid: "Home", signal: 90 });

describe("smart popups", () => {
  it("shows the first at once and queues the rest by urgency", () => {
    let s = push(EMPTY_QUEUE, toast("Discord"), 0, false);
    s = push(s, wifi(), 10, false);
    s = push(s, makePopup({ kind: "download", name: "a.zip", path: "C:/a.zip" }), 20, false);
    expect(s.current?.body.kind).toBe("toast");
    // The download (normal) goes ahead of the Wi-Fi note (ambient).
    expect(s.queue.map((q) => q.body.kind)).toEqual(["download", "wifi"]);
    s = advance(s, 6000);
    expect(s.current?.body.kind).toBe("download");
  });

  it("merges the same moment instead of stacking it", () => {
    let s = push(EMPTY_QUEUE, toast("Discord"), 0, false);
    s = push(s, toast("Discord"), 100, false);
    s = push(s, toast("Discord"), 200, false);
    expect(s.queue).toHaveLength(0);
    expect(s.current?.body.kind === "toast" && s.current.body.count).toBe(3);
    // Volume steps update one HUD and restart its timer.
    s = push(EMPTY_QUEUE, hud(0.2), 0, false);
    s = push(s, hud(0.3), 500, false);
    expect(s.current?.body.kind === "hud" && s.current.body.hud.value).toBe(0.3);
    expect(s.until).toBe(500 + 1600);
  });

  it("an urgent moment takes over; the interrupted one comes back", () => {
    let s = push(EMPTY_QUEUE, toast("Mail"), 0, false);
    s = push(s, hud(0.5), 100, false);
    expect(s.current?.body.kind).toBe("hud");
    expect(s.queue[0]?.body.kind).toBe("toast");
  });

  it("pauses while pointed at and resumes with time to read", () => {
    let s = push(EMPTY_QUEUE, toast("Mail"), 0, false);
    s = pause(s, true, 5000);
    expect(s.until).toBeNull();
    expect(s.left).toBe(200);
    s = pause(s, false, 9000);
    expect(s.until).toBe(9000 + 1500);
  });

  it("holds normal moments while quiet and sums them up after", () => {
    let s = push(EMPTY_QUEUE, toast("Slack"), 0, true);
    s = push(s, toast("Mail"), 0, true);
    s = push(s, wifi(), 0, true);
    expect(s.current).toBeNull();
    expect(s.held).toEqual({ count: 2, apps: ["Slack", "Mail"] });
    // Urgent ones still show.
    expect(push(s, makePopup({ kind: "privacy", device: "mic", app: "Zoom" }), 0, true).current?.body.kind).toBe("privacy");
    s = releaseHeld(s, 1000);
    expect(s.current?.body).toEqual({ kind: "digest", count: 2, apps: ["Slack", "Mail"] });
  });

  it("quiet hours wrap past midnight", () => {
    expect(inQuietHours(true, 22, 7, 23)).toBe(true);
    expect(inQuietHours(true, 22, 7, 3)).toBe(true);
    expect(inQuietHours(true, 22, 7, 12)).toBe(false);
    expect(inQuietHours(true, 13, 14, 13)).toBe(true);
    expect(inQuietHours(false, 22, 7, 23)).toBe(false);
  });
});
