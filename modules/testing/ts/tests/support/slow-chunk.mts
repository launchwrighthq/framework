/// <reference lib="es2024.sharedmemory" />
// A lazy chunk that takes half a second of wall time to load. No fake timer moves `Atomics.waitAsync`.
const LOAD_MS = 500;
const cell = new Int32Array(new SharedArrayBuffer(4));
await Atomics.waitAsync(cell, 0, 0, LOAD_MS).value;

export const loaded = true;
