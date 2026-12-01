#!/usr/bin/env node
// Tiny JSON helpers for the shell scripts (no jq needed).
//   node json.mjs get a.b.0.c   < json     prints the value (strings raw, objects as JSON); exit 1 if missing
//   node json.mjs wrap value    < raw      prints {"value": <stdin>} (safe quoting of any secret)
//   node json.mjs message       < json     prints a human error message from an API error body
//   node json.mjs find name     < json     Render service list: prints the id of the service whose name matches
import fs from 'node:fs';

export const read = () => fs.readFileSync(0, 'utf8');

export function get(obj, path) {
  return path.split('.').filter(Boolean).reduce((o, k) => (o === undefined || o === null ? undefined : o[k]), obj);
}

export function findService(list, name) {
  const items = Array.isArray(list) ? list : [];
  const hit = items.map((x) => x.service ?? x).find((s) => s?.name === name);
  return hit?.id;
}

export function apiMessage(body) {
  try {
    const j = typeof body === 'string' ? JSON.parse(body) : body;
    return j.message ?? j.error ?? j.msg ?? JSON.stringify(j).slice(0, 300);
  } catch { return String(body).slice(0, 300); }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [cmd, arg] = process.argv.slice(2);
  const input = read();
  try {
    if (cmd === 'get') {
      const v = get(JSON.parse(input), arg);
      if (v === undefined || v === null) process.exit(1);
      process.stdout.write(typeof v === 'string' ? v : JSON.stringify(v));
    } else if (cmd === 'wrap') process.stdout.write(JSON.stringify({ value: input }));
    else if (cmd === 'message') process.stdout.write(apiMessage(input));
    else if (cmd === 'find') { const id = findService(JSON.parse(input), arg); if (!id) process.exit(1); process.stdout.write(id); }
    else { console.error('unknown command'); process.exit(2); }
  } catch (e) { console.error(e.message); process.exit(1); }
}
