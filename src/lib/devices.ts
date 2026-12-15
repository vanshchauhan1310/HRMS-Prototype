// Face devices (req 5): the device recognises the face; HRMS only receives "who punched when".
//
// Protocol: ADMS cloud push ("iclock"), spoken by eSSL / ZKTeco and many other devices sold in India.
// The device is set to push to this server; it identifies itself only by its serial number (SN).
//   GET  /iclock/cdata?SN=…&options=all     handshake: we answer with the push options
//   POST /iclock/cdata?SN=…&table=ATTLOG    punches, one per line: PIN \t YYYY-MM-DD HH:MM:SS \t status \t verify …
//   GET  /iclock/getrequest?SN=…            "any commands for me?" → OK (we send none)
// PIN = the Employee ID enrolled on the device. Device time is India time.
//
// A punch is taken only when the serial is registered and active, the tenant's `devices` switch is on,
// the PIN is an active employee of that tenant, and the day's month is still open. Everything else is
// written to device_events, which HR sees in Settings → Devices.
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Db, DbOrTx } from "@/db";
import { deviceEvents, devices, employees, monthLocks, punches, units, type Device } from "@/db/schema";
import { loadFeatures } from "./features";
import { istAt, istDate, monthOf, parseHhmm } from "./time";

export interface AttLine {
  pin: string;
  /** India-time "YYYY-MM-DD HH:MM:SS" */
  stamp: string;
  at: Date;
}

/** Parse an ATTLOG body. Bad lines are returned separately, not thrown. */
export function parseAttlog(body: string): { lines: AttLine[]; bad: string[] } {
  const lines: AttLine[] = [];
  const bad: string[] = [];
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const [pin, stamp] = line.split("\t").map((s) => s.trim());
    const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(stamp ?? "");
    const minutes = m ? parseHhmm(`${m[2]}:${m[3]}`) : null;
    if (!pin || !m || minutes === null || Number.isNaN(Date.parse(`${m[1]}T00:00:00Z`))) {
      bad.push(line.slice(0, 80));
      continue;
    }
    lines.push({ pin, stamp, at: new Date(istAt(m[1], minutes).getTime() + Number(m[4]) * 1000) });
  }
  return { lines, bad };
}

/** The handshake answer. TransFlag asks for attendance logs only; Realtime=1 pushes each punch at once. */
export function handshakeText(serial: string): string {
  return [
    `GET OPTION FROM: ${serial}`,
    "ATTLOGStamp=None",
    "OPERLOGStamp=9999",
    "ATTPHOTOStamp=None",
    "ErrorDelay=60",
    "Delay=30",
    "TransTimes=00:00;14:05",
    "TransInterval=1",
    "TransFlag=TransData AttLog",
    "TimeZone=330",
    "Realtime=1",
    "Encrypt=None",
    "",
  ].join("\n");
}

async function logEvent(db: DbOrTx, e: { tenantId: string | null; serial: string; kind: string; detail?: string; accepted?: number; rejected?: number }) {
  await db.insert(deviceEvents).values({
    tenantId: e.tenantId,
    serial: e.serial.slice(0, 64),
    kind: e.kind,
    detail: (e.detail ?? "").slice(0, 2000),
    accepted: e.accepted ?? 0,
    rejected: e.rejected ?? 0,
  });
}

export type DeviceCheck = { ok: true; device: Device } | { ok: false; reason: "unknown" | "inactive" | "switched-off" };

/** Is this serial allowed to push? Logs a refusal. */
export async function checkDevice(db: Db, serial: string): Promise<DeviceCheck> {
  const sn = serial.trim();
  if (!sn) return { ok: false, reason: "unknown" };
  const [device] = await db.select().from(devices).where(eq(devices.serial, sn));
  if (!device) {
    await logEvent(db, { tenantId: null, serial: sn, kind: "unknown-device", detail: "Serial not registered in any company." });
    return { ok: false, reason: "unknown" };
  }
  if (!device.active) {
    await logEvent(db, { tenantId: device.tenantId, serial: sn, kind: "rejected", detail: "Device is marked inactive." });
    return { ok: false, reason: "inactive" };
  }
  if (!(await loadFeatures(db, device.tenantId)).devices) {
    await logEvent(db, { tenantId: device.tenantId, serial: sn, kind: "switched-off", detail: "Face devices are switched off for this company." });
    return { ok: false, reason: "switched-off" };
  }
  await db.update(devices).set({ lastSeenAt: new Date() }).where(eq(devices.id, device.id));
  return { ok: true, device };
}

export async function noteHandshake(db: Db, device: Device) {
  await logEvent(db, { tenantId: device.tenantId, serial: device.serial, kind: "handshake" });
}

/** Store pushed punches. Returns how many lines were taken (duplicates count as taken: the device mustn't resend). */
export async function ingestAttlog(db: Db, device: Device, body: string, now = new Date()): Promise<{ accepted: number; rejected: number; problems: string[] }> {
  const { lines, bad } = parseAttlog(body);
  const problems = bad.map((b) => `Unreadable line: ${b}`);
  const pins = [...new Set(lines.map((l) => l.pin))];
  const emps = pins.length
    ? await db
        .select({ id: employees.id, code: employees.code, unitId: employees.unitId, active: employees.active })
        .from(employees)
        .where(and(eq(employees.tenantId, device.tenantId), inArray(employees.code, pins)))
    : [];
  const byCode = new Map(emps.map((e) => [e.code, e]));
  const lockRows = await db
    .select({ unitId: monthLocks.unitId, month: monthLocks.month })
    .from(monthLocks)
    .where(and(eq(monthLocks.tenantId, device.tenantId), inArray(monthLocks.status, ["verified", "locked"])));
  const closed = new Set(lockRows.map((l) => `${l.unitId}|${l.month}`));

  const values: (typeof punches.$inferInsert)[] = [];
  for (const l of lines) {
    const e = byCode.get(l.pin);
    if (!e || !e.active) {
      problems.push(`Employee ID ${l.pin} at ${l.stamp}: ${e ? "not active" : "not found"}.`);
      continue;
    }
    if (l.at.getTime() > now.getTime() + 10 * 60_000) {
      problems.push(`Employee ID ${l.pin} at ${l.stamp}: in the future (check the device clock).`);
      continue;
    }
    if (closed.has(`${e.unitId}|${monthOf(istDate(l.at))}`)) {
      problems.push(`Employee ID ${l.pin} at ${l.stamp}: that month is verified or locked for the unit. HR must add it by hand after reopening.`);
      continue;
    }
    values.push({ tenantId: device.tenantId, employeeId: e.id, at: l.at, source: "device", deviceSerial: device.serial });
  }
  if (values.length) await db.insert(punches).values(values).onConflictDoNothing();
  const rejected = lines.length - values.length + bad.length;
  await logEvent(db, {
    tenantId: device.tenantId,
    serial: device.serial,
    kind: rejected ? "rejected" : "punches",
    detail: problems.slice(0, 20).join("\n"),
    accepted: values.length,
    rejected,
  });
  return { accepted: values.length, rejected, problems };
}

export async function recentDeviceEvents(db: DbOrTx, tenantId: string, limit = 30) {
  return db.select().from(deviceEvents).where(eq(deviceEvents.tenantId, tenantId)).orderBy(desc(deviceEvents.at)).limit(limit);
}

export async function tenantDevices(db: DbOrTx, tenantId: string) {
  return db
    .select({ d: devices, unitName: units.name })
    .from(devices)
    .innerJoin(units, eq(units.id, devices.unitId))
    .where(eq(devices.tenantId, tenantId))
    .orderBy(units.code, devices.serial);
}
