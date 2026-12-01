import { listOr } from "./deploy-tiers.mjs";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WINDOW = /^(\w{3})(?:-(\w{3}))? (\d\d:\d\d)-(\d\d:\d\d)$/;

function localNow(now, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  );
  return { day: DAYS.indexOf(parts.weekday), stamp: `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`, time: `${parts.hour}:${parts.minute}` };
}

function inWindow(window, local) {
  const match = WINDOW.exec(window);
  if (!match) return false;
  const [, first, last = first, start, end] = match;
  const [from, to] = [DAYS.indexOf(first), DAYS.indexOf(last)];
  const day = from <= to ? local.day >= from && local.day <= to : local.day >= from || local.day <= to;
  return day && local.time >= start && local.time < end;
}

const dayStart = (date) => (date.length === 10 ? `${date}T00:00` : date);
const dayEnd = (date) => (date.length === 10 ? `${date}T23:59` : date);

export function windowRefusal(environment, { spec, timezone, now = new Date() }) {
  const hours = listOr(environment?.allowed_hours);
  const freeze = listOr(environment?.freeze);
  if (!hours.length && !freeze.length) return null;
  if (!timezone) return `${spec} has allowed_hours or freeze, but the map's deploy block names no timezone; set deploy.timezone`;
  let local;
  try {
    local = localNow(now, timezone);
  } catch {
    return `deploy.timezone ${timezone} is not a time zone`;
  }
  const frozen = freeze.find((range) => local.stamp >= dayStart(String(range?.from)) && local.stamp <= dayEnd(String(range?.to)));
  if (frozen) return `${spec} is frozen from ${frozen.from} to ${frozen.to}${frozen.reason ? ` (${frozen.reason})` : ""}; no write starts there now`;
  if (hours.length && !hours.some((window) => inWindow(window, local))) return `${spec} takes writes only in ${hours.join(", ")} (${timezone}); it is ${DAYS[local.day]} ${local.time} there`;
  return null;
}
