import { call, on } from "./core";

/** Requests that take a moment (files, the network): the core answers with an event. */

const waiting = new Map<number, { done: (v: never) => void; failed: (e: Error) => void }>();
let last = 0;

on<{ id: number; value?: unknown; error?: string }>("answer://", ({ id, value, error }) => {
  const w = waiting.get(id);
  waiting.delete(id);
  if (error === undefined) w?.done(value as never);
  else w?.failed(new Error(error));
});

export function ask<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  return new Promise((done, failed) => {
    waiting.set(++last, { done, failed });
    call("ask", { id: last, name, args });
  });
}
