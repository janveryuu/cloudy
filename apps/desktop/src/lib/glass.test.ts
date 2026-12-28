import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { streamGlass } from "./glass";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
  vi.mocked(invoke).mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("skips identical textures, resumes on change and stops sampling after cleanup", async () => {
  const first = new Uint32Array([1, 1, 0]).buffer;
  const next = new Uint32Array([1, 1, 1]).buffer;
  vi.mocked(invoke).mockResolvedValue(first);
  const paint = vi.fn();
  const stop = streamGlass(paint);
  await vi.advanceTimersByTimeAsync(1000);
  expect(paint).toHaveBeenCalledTimes(1);
  expect(vi.mocked(invoke).mock.calls.length).toBeLessThan(8);
  vi.mocked(invoke).mockResolvedValue(next);
  await vi.advanceTimersByTimeAsync(500);
  expect(paint).toHaveBeenLastCalledWith(next, 1, 1);
  expect(paint).toHaveBeenCalledTimes(2);
  stop();
  const calls = vi.mocked(invoke).mock.calls.length;
  await vi.advanceTimersByTimeAsync(2000);
  expect(invoke).toHaveBeenCalledTimes(calls);
});

it("drops an in-flight capture when the window is hidden", async () => {
  let finish!: (value: ArrayBuffer) => void;
  vi.mocked(invoke).mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  const paint = vi.fn();
  const stop = streamGlass(paint);
  stop();
  finish(new Uint32Array([1, 1, 0]).buffer);
  await vi.advanceTimersByTimeAsync(1000);
  expect(paint).not.toHaveBeenCalled();
  expect(invoke).toHaveBeenCalledTimes(1);
});

it("uses the still fallback once if screen capture is unavailable", async () => {
  vi.mocked(invoke).mockRejectedValue(new Error("unavailable"));
  const fallback = vi.fn();
  const stop = streamGlass(vi.fn(), fallback);
  await vi.advanceTimersByTimeAsync(1500);
  expect(fallback).toHaveBeenCalledTimes(1);
  expect(invoke).toHaveBeenCalledTimes(1);
  stop();
});

it("waits for native visibility without painting or switching to the fallback", async () => {
  vi.mocked(invoke).mockResolvedValueOnce(new ArrayBuffer(0)).mockResolvedValue(new Uint32Array([1, 1, 0]).buffer);
  const paint = vi.fn();
  const fallback = vi.fn();
  const stop = streamGlass(paint, fallback);
  await vi.advanceTimersByTimeAsync(499);
  expect(paint).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(paint).toHaveBeenCalledTimes(1);
  expect(fallback).not.toHaveBeenCalled();
  stop();
});
