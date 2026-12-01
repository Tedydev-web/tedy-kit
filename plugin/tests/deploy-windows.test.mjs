import "./test-isolation.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { windowRefusal } from "../lib/deploy-windows.mjs";

const at = (iso) => new Date(iso);
const prod = { allowed_hours: ["Mon-Thu 09:00-16:00"], freeze: [{ from: "2026-12-24", to: "2026-12-26", reason: "holiday" }] };
const ask = (environment, now, timezone = "Asia/Ho_Chi_Minh") => windowRefusal(environment, { spec: "shop/prod", timezone, now: at(now) });

test("a write starts only inside an allowed window, read in the map's time zone", () => {
  assert.equal(ask(prod, "2026-12-01T03:00:00Z"), null);
  assert.equal(ask(prod, "2026-12-01T08:59:00Z"), null);
  assert.equal(ask(prod, "2026-12-01T09:00:00Z"), "shop/prod takes writes only in Mon-Thu 09:00-16:00 (Asia/Ho_Chi_Minh); it is Tue 16:00 there");
  assert.equal(ask(prod, "2026-12-04T03:00:00Z"), "shop/prod takes writes only in Mon-Thu 09:00-16:00 (Asia/Ho_Chi_Minh); it is Fri 10:00 there");
  assert.equal(ask({ allowed_hours: ["Fri-Mon 22:00-24:00"] }, "2026-12-06T15:30:00Z"), null);
  assert.match(ask({ allowed_hours: ["Fri-Mon 22:00-24:00"] }, "2026-12-08T15:30:00Z"), /it is Tue 22:30 there/);
});

test("a freeze holds every write from its first to its last day, with its reason", () => {
  assert.equal(ask(prod, "2026-12-24T03:00:00Z"), "shop/prod is frozen from 2026-12-24 to 2026-12-26 (holiday); no write starts there now");
  assert.equal(ask(prod, "2026-12-23T03:00:00Z"), null);
  assert.equal(ask({ freeze: [{ from: "2026-12-01T10:00", to: "2026-12-01T12:00" }] }, "2026-12-01T04:00:00Z"), "shop/prod is frozen from 2026-12-01T10:00 to 2026-12-01T12:00; no write starts there now");
});

test("an environment with no window and no freeze is never held, and one with them but no time zone or a wrong one is", () => {
  assert.equal(ask({}, "2026-12-05T03:00:00Z"), null);
  assert.match(ask(prod, "2026-12-01T03:00:00Z", null), /names no timezone; set deploy\.timezone/);
  assert.match(ask(prod, "2026-12-01T03:00:00Z", "Mars/Olympus"), /deploy\.timezone Mars\/Olympus is not a time zone/);
});
