// Sample data for the local prototype. No real people: names are made up, mobiles are 900000xxxx.
//   npm run db:seed          seeds once (skips if the Ardee tenant exists)
//   npm run db:reset         wipes every table and every stored file, then seeds again
// Logins go to out/demo-logins.txt (gitignored). They are never printed.
import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { and, eq } from "drizzle-orm";
import { db, sql } from "./index";
import { samplePdf } from "./sample-pdf";
import * as s from "./schema";
import { loadSheet } from "@/lib/attendance";
import type { Actor } from "@/lib/audit";
import { FEATURES, setEntitlement, type FeatureKey } from "@/lib/features";
import type { HrCtx } from "@/lib/hrctx";
import { lockMonth, verifyMonth } from "@/lib/months";
import { addManualPunch } from "@/lib/ops-attendance";
import { decideRequest, eligibleDays, submitRequest } from "@/lib/requests";
import { replaceDocument, uploadDocument, uploadPayslips } from "@/lib/ops-files";
import { hashPassword } from "@/lib/password";
import { provisionDefaults } from "@/lib/platform";
import { addDays, istAt, istMinutes, istStart, monthDays, monthLabel, monthOf, shiftMonth, todayIst, weekday, weekOf } from "@/lib/time";

const reset = process.argv.includes("--reset");

function rng(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const password = () => randomBytes(6).toString("base64url").replace(/[-_]/g, "x");

const FIRST = ["Aarav", "Vihaan", "Ravi", "Suresh", "Mahesh", "Kiran", "Naveen", "Srinivas", "Prakash", "Ramesh", "Anil", "Venkat", "Rajesh", "Sai", "Harish", "Manoj", "Ganesh", "Lakshmi", "Priya", "Anitha", "Kavya", "Sunitha", "Divya", "Swathi", "Deepak", "Arjun", "Imran", "Salim", "Joseph", "Prasad", "Mohan", "Gopal", "Shankar", "Vijay", "Ajay", "Pooja", "Rekha", "Bhavani", "Yusuf", "Naresh"];
const LAST = ["Reddy", "Rao", "Naidu", "Sharma", "Varma", "Patel", "Khan", "Das", "Yadav", "Goud", "Chary", "Babu", "Shaik", "Singh", "Pillai", "Nair", "Mehta", "Joshi", "Kulkarni", "Patil", "Pawar", "Murthy", "Raju", "Kumar"];
const ROLES: [string, string][] = [
  ["Fabrication", "Fitter"],
  ["Fabrication", "Helper"],
  ["Welding", "Welder"],
  ["Welding", "Welder"],
  ["Painting", "Painter"],
  ["Stores", "Storekeeper"],
  ["Maintenance", "Electrician"],
  ["Quality", "QC Inspector"],
  ["Production", "Supervisor"],
  ["Dispatch", "Loader"],
];

const STORAGE_ROOT = resolve(process.env.STORAGE_DIR ?? "./storage");

async function wipe() {
  await sql`TRUNCATE sso_nonces, audit_log, attendance_days, month_locks, entries, leave_openings, leave_types, payslips, documents, document_types,
    device_events, devices, punches, users, employees, categories, holidays, shifts, units, entitlements, platform_admins, tenants RESTART IDENTITY CASCADE`;
  // Stored files: one folder per tenant id. Nothing else in the folder is touched.
  try {
    for (const name of readdirSync(STORAGE_ROOT)) {
      if (/^[0-9a-f-]{36}$/.test(name)) rmSync(join(STORAGE_ROOT, name), { recursive: true, force: true });
    }
  } catch {
    // no storage folder yet
  }
}

interface UnitSeed {
  code: string;
  name: string;
  location: string;
  kind: "factory" | "remote";
  lat: number;
  lng: number;
  radiusM: number;
  people: number;
}

const ARDEE_UNITS: UnitSeed[] = [
  { code: "U1", name: "Unit 1", location: "Gagillapur", kind: "factory", lat: 17.5555, lng: 78.4185, radiusM: 300, people: 22 },
  { code: "U2", name: "Unit 2", location: "Pashamylaram", kind: "factory", lat: 17.5372, lng: 78.1873, radiusM: 300, people: 26 },
  { code: "U5", name: "Unit 5", location: "Vizag", kind: "factory", lat: 17.6905, lng: 83.2105, radiusM: 300, people: 14 },
  { code: "S7", name: "Site JSW Dolvi", location: "Raigad (remote site)", kind: "remote", lat: 18.6862, lng: 73.0352, radiusM: 400, people: 8 },
];

async function seedTenant(opts: {
  slug: string;
  name: string;
  units: UnitSeed[];
  codePrefix: string;
  hr: { email: string; name: string; role: "hr_admin" | "unit_hr"; unit?: string }[];
  /** Switches on for this tenant. Every other switch gets an explicit "off" row, as the platform console does. */
  features: FeatureKey[];
  from: string;
  today: string;
}) {
  const r = rng(opts.slug);
  const on = new Set<string>(opts.features);
  // Created on the first sample day, so the first leave year covers all the sample data.
  const [tenant] = await db.insert(s.tenants).values({ slug: opts.slug, name: opts.name, createdAt: istStart(opts.from) }).returning();
  await provisionDefaults(db, tenant.id);
  for (const f of FEATURES) await setEntitlement(db, { tenantId: tenant.id, key: f.key, enabled: on.has(f.key), grantedBy: null });
  const cats = await db.select().from(s.categories).where(eq(s.categories.tenantId, tenant.id));
  const catByCode = new Map(cats.map((c) => [c.code, c]));
  const catById = new Map(cats.map((c) => [c.id, c]));
  const leaveTypeRows = await db.select().from(s.leaveTypes).where(eq(s.leaveTypes.tenantId, tenant.id));
  const lt = new Map(leaveTypeRows.map((t) => [t.code, t]));

  const unitRows = await db
    .insert(s.units)
    .values(opts.units.map((u) => ({ tenantId: tenant.id, code: u.code, name: u.name, location: u.location, kind: u.kind, lat: u.lat, lng: u.lng, radiusM: u.radiusM, weeklyOff: 0 })))
    .returning();
  const unitByCode = new Map(unitRows.map((u) => [u.code, u]));
  const shiftRows = await db
    .insert(s.shifts)
    .values(unitRows.map((u) => ({ tenantId: tenant.id, unitId: u.id, name: "General", startMin: 540, endMin: 1050 })))
    .returning();
  const shiftByUnit = new Map(shiftRows.map((x) => [x.unitId, x]));

  // Face devices: one per factory unit, when the switch is on. The serial is what the device sends.
  const serialOf = (unitCode: string) => `${opts.codePrefix}-${unitCode}-FACE01`;
  if (on.has("devices")) {
    await db.insert(s.devices).values(
      unitRows
        .filter((u) => u.kind === "factory")
        .map((u) => ({ tenantId: tenant.id, unitId: u.id, serial: serialOf(u.code), name: `${u.name} gate`, lastSeenAt: new Date() })),
    );
  }

  // Holidays: one in last month (all units), Christmas if it is in range.
  const lastMonth = monthOf(opts.from);
  let hol = `${lastMonth}-09`;
  while (weekday(hol) === 0) hol = addDays(hol, 1);
  const holidayRows = [{ tenantId: tenant.id, unitId: null, date: hol, name: "Sample holiday" }];
  const year = opts.today.slice(0, 4);
  holidayRows.push({ tenantId: tenant.id, unitId: null, date: `${year}-12-25`, name: "Christmas" });
  await db.insert(s.holidays).values(holidayRows);
  const holidays = new Set(holidayRows.map((h) => h.date));

  const logins: string[] = [];
  const userRows: s.User[] = [];
  for (const h of opts.hr) {
    const pw = password();
    const [u] = await db
      .insert(s.users)
      .values({ tenantId: tenant.id, email: h.email, name: h.name, role: h.role, unitId: h.unit ? unitByCode.get(h.unit)!.id : null, passwordHash: hashPassword(pw) })
      .returning();
    userRows.push(u);
    logins.push(`  ${h.role === "hr_admin" ? "HR Admin" : `Unit HR (${h.unit})`}: ${h.email} / ${pw}`);
  }
  const empPw = password();
  const empHash = hashPassword(empPw);

  // Employees
  const empValues: (typeof s.employees.$inferInsert)[] = [];
  let n = 1;
  for (const u of opts.units) {
    for (let i = 0; i < u.people; i++, n++) {
      const [dept, desig] = ROLES[Math.floor(r() * ROLES.length)];
      const catCode = n % 4 === 3 ? "ot" : n % 7 === 5 ? "contractual" : "regular";
      const name = `${FIRST[(n * 7) % FIRST.length]} ${LAST[(n * 11) % LAST.length]}`;
      const joinedLately = n === 9 || n === 30;
      const joiningDate = joinedLately ? addDays(opts.from, 12) : `${2016 + Math.floor(r() * 9)}-${String(1 + Math.floor(r() * 12)).padStart(2, "0")}-01`;
      empValues.push({
        tenantId: tenant.id,
        code: `${opts.codePrefix}${1000 + n}`,
        name,
        department: dept,
        designation: i === 0 ? "Supervisor" : desig,
        unitId: unitByCode.get(u.code)!.id,
        shiftId: shiftByUnit.get(unitByCode.get(u.code)!.id)!.id,
        mobile: `900000${String(n).padStart(4, "0")}`,
        categoryId: catByCode.get(catCode)!.id,
        joiningDate,
        active: n !== 17,
        phoneCheckin: u.kind === "remote",
        passwordHash: empHash,
      });
    }
  }
  const emps = await db.insert(s.employees).values(empValues).returning();
  const unitById = new Map(unitRows.map((u) => [u.id, u]));

  // Reporting managers (managers switch): the first person is the Plant Head; each unit's first person heads
  // the unit; a unit of 12+ has a Shift In-charge who leads every other person. 3–4 levels.
  if (on.has("managers")) {
    const top = emps[0];
    const set = async (e: s.Employee, managerId: string | null, designation?: string) => {
      e.managerId = managerId;
      if (designation) e.designation = designation;
      await db.update(s.employees).set({ managerId, ...(designation ? { designation } : {}) }).where(eq(s.employees.id, e.id));
    };
    await set(top, null, "Plant Head");
    for (const u of unitRows) {
      const list = emps.filter((e) => e.unitId === u.id);
      const head = list[0];
      if (head !== top) await set(head, top.id, u.kind === "remote" ? "Site In-charge" : "Unit Head");
      const incharge = list.length >= 12 ? list[1] : null;
      if (incharge) await set(incharge, head.id, "Shift In-charge");
      for (let i = incharge ? 2 : 1; i < list.length; i++) await set(list[i], incharge && i % 2 === 0 ? incharge.id : head.id);
    }
  }

  // Two days for the smoke test's regularisation (2nd employee): in one Monday–Sunday week of this month, before
  // today: a short day (left at 13:30) and a missed punch-out. The weekly limit (1) then refuses the second.
  const regEmp = emps[1];
  const regDays = new Map<string, "short" | "missing">();
  {
    const monthStart = `${monthOf(opts.today)}-01`;
    const byWeek = new Map<string, string[]>();
    for (let d = monthStart; d < opts.today; d = addDays(d, 1)) {
      if (weekday(d) === 0 || holidays.has(d)) continue;
      const w = weekOf(d).from;
      byWeek.set(w, [...(byWeek.get(w) ?? []), d]);
    }
    const week = [...byWeek.values()].reverse().find((ds) => ds.length >= 2);
    if (week && on.has("employee-app.regularise")) {
      regDays.set(week[week.length >= 4 ? 1 : 0], "short");
      regDays.set(week[week.length >= 4 ? 3 : 1], "missing");
    }
  }
  const codeOfCat = (e: s.Employee) => catById.get(e.categoryId)!.code;
  const leaveOn = on.has("leave");

  // Punches and entries, from the 1st of last month to now
  const nowMin = istMinutes(new Date());
  const punchValues: (typeof s.punches.$inferInsert)[] = [];
  const entryValues: (typeof s.entries.$inferInsert)[] = [];
  const claimed = new Set<string>();
  for (const e of emps) {
    if (!e.active) continue;
    const unit = unitById.get(e.unitId)!;
    const remote = unit.kind === "remote";
    const cat = codeOfCat(e);
    const pr = rng(`${opts.slug}:${e.code}`);
    for (let d = opts.from; d <= opts.today; d = addDays(d, 1)) {
      if (e.joiningDate && d < e.joiningDate) continue;
      const off = weekday(d) === unit.weeklyOff || holidays.has(d);
      const x = pr();
      const isToday = d === opts.today;
      const add = (min: number, day: string = d) => {
        const jitter = remote ? { lat: unit.lat! + (pr() - 0.5) * 0.002, lng: unit.lng! + (pr() - 0.5) * 0.002, accuracyM: 8 + pr() * 25 } : {};
        punchValues.push({
          tenantId: tenant.id,
          employeeId: e.id,
          at: istAt(day, min),
          source: remote ? "phone" : "device",
          deviceSerial: remote ? null : serialOf(unit.code),
          ...jitter,
        });
      };
      const special = e === regEmp ? regDays.get(d) : undefined;
      if (special) {
        add(545);
        if (special === "short") add(810);
        continue;
      }
      if (off) {
        if (cat === "ot" && x < 0.2 && !isToday) {
          const start = 540 + Math.floor(pr() * 30);
          add(start);
          add(start + 240 + Math.floor(pr() * 120));
        }
        continue;
      }
      if (!isToday && x < 0.035) continue; // absent
      if (x < 0.075) {
        // Regular staff take PL, CL or SL; the others get plain leave (no balance kept).
        const code = leaveOn && cat === "regular" ? (x < 0.05 ? "CL" : x < 0.065 ? "PL" : "SL") : null;
        entryValues.push({
          tenantId: tenant.id,
          employeeId: e.id,
          type: "leave",
          leaveTypeId: code ? lt.get(code)!.id : null,
          fromDate: d,
          toDate: d,
          note: code === "SL" ? "Fever (sample)" : "Sample leave",
          createdBy: userRows[0].id,
          decidedBy: userRows[0].id,
          decidedAt: istAt(d, 600),
        });
        continue;
      }
      if (x < 0.088) {
        entryValues.push({ tenantId: tenant.id, employeeId: e.id, type: "on_duty", fromDate: d, toDate: d, note: "Customer site visit (sample)", createdBy: userRows[0].id });
        continue;
      }
      if (x < 0.096) {
        // With the comp-off switch, staff with leave need an earned day first: a Sunday worked before it, approved.
        if (on.has("comp-off") && catById.get(e.categoryId)!.leave) {
          let sun = addDays(d, -1);
          while (weekday(sun) !== unit.weeklyOff || claimed.has(`${e.id}|${sun}`)) sun = addDays(sun, -1);
          if (sun >= opts.from && (!e.joiningDate || sun >= e.joiningDate)) {
            claimed.add(`${e.id}|${sun}`);
            add(540, sun);
            add(840, sun);
            entryValues.push({
              tenantId: tenant.id,
              employeeId: e.id,
              type: "comp_off_claim",
              fromDate: sun,
              toDate: sun,
              note: "Worked Sunday for a dispatch (sample)",
              createdBy: userRows[0].id,
              decidedBy: userRows[0].id,
              decidedAt: istAt(sun, 1080),
            });
          } else {
            sun = "";
          }
          if (!sun) {
            add(530);
            add(1055);
            continue;
          }
        }
        entryValues.push({ tenantId: tenant.id, employeeId: e.id, type: "comp_off", fromDate: d, toDate: d, note: "For a Sunday worked (sample)", createdBy: userRows[0].id });
        continue;
      }
      const inMin = 525 + Math.floor(pr() * 40);
      const outMin = cat === "ot" ? 1050 + Math.floor(pr() * 200) : 1050 + Math.floor(pr() * 25);
      if (isToday) {
        if (x < 0.13 || nowMin < inMin) continue; // not in yet
        add(inMin);
        if (nowMin > outMin) add(outMin);
        continue;
      }
      add(inMin);
      if (pr() < 0.05) add(inMin + 1); // a double read at the device: ignored by the rules
      if (pr() < 0.022) continue; // forgot to punch out: a missing punch
      add(outMin);
    }
  }
  for (let i = 0; i < punchValues.length; i += 2000) await db.insert(s.punches).values(punchValues.slice(i, i + 2000));
  for (let i = 0; i < entryValues.length; i += 1000) await db.insert(s.entries).values(entryValues.slice(i, i + 1000));

  return { tenant, unitRows, userRows, emps, logins, empPw, cats, catById, lt, codeOfCat };
}

type Seeded = Awaited<ReturnType<typeof seedTenant>>;

function ctxFor(t: Seeded, u: s.User, today: string): HrCtx {
  return {
    tenantId: t.tenant.id,
    user: u,
    allowed: u.role === "hr_admin" ? t.unitRows.map((x) => x.id) : [u.unitId!],
    actor: { kind: "user", id: u.id, name: u.name } satisfies Actor,
    today,
  };
}

/** The next working day (not Sunday, not a holiday) on or after `d`. */
function workingOnOrAfter(d: string, holidays: Set<string>): string {
  while (weekday(d) === 0 || holidays.has(d)) d = addDays(d, 1);
  return d;
}

/** Leave openings, phone requests, documents and payslips: the parts that need the switches on. */
async function seedArdeeExtras(t: Seeded, today: string, lastMonth: string) {
  const admin = t.userRows[0];
  const adminCtx = ctxFor(t, admin, today);
  const regular = t.emps.filter((e) => e.active && t.codeOfCat(e) === "regular");
  // Staff who joined before the sample data starts, so their leave balance is a full year's.
  const settled = regular.filter((e) => e.joiningDate && e.joiningDate < `${lastMonth}-01`);
  const leaveYear = Number(today.slice(0, 4));

  // PL brought over from the old system for some staff (HR's opening balance for this year).
  const openings = regular.filter((_, i) => i % 3 === 0).map((e, i) => ({
    tenantId: t.tenant.id,
    employeeId: e.id,
    leaveTypeId: t.lt.get("PL")!.id,
    year: leaveYear,
    days: [4, 6.5, 9, 12][i % 4],
    setBy: admin.id,
  }));
  if (openings.length) await db.insert(s.leaveOpenings).values(openings);

  // Phone requests: most wait for the employee's reporting manager; one is approved by the manager, one rejected by HR.
  const hol = new Set((await db.select({ d: s.holidays.date }).from(s.holidays).where(eq(s.holidays.tenantId, t.tenant.id))).map((h) => h.d));
  const unitHrOf = (e: s.Employee) => t.userRows.find((u) => u.unitId === e.unitId) ?? admin;
  const fresh = async (e: s.Employee) => (await db.select().from(s.employees).where(eq(s.employees.id, e.id)))[0];
  const managerOf = async (e: s.Employee) => {
    const me = await fresh(e);
    return me.managerId ? (await db.select().from(s.employees).where(eq(s.employees.id, me.managerId)))[0] : null;
  };
  const decide = async (e: s.Employee, entryId: string, how: "approve" | "reject", by: "manager" | "hr", note = "") => {
    const m = by === "manager" ? await managerOf(e) : null;
    await decideRequest(db, m ? { kind: "manager", manager: m, today } : { kind: "hr", ctx: ctxFor(t, unitHrOf(e), today) }, { entryId, approve: how === "approve", note });
  };
  const asks: { emp: s.Employee; code: string; offset: number; days: number; note: string; decide?: "approve" | "reject" }[] = [
    { emp: settled[0], code: "CL", offset: 3, days: 1, note: "Family function in the village" },
    { emp: settled[4], code: "PL", offset: 7, days: 2, note: "Going home for a wedding" },
    { emp: settled[9], code: "SL", offset: 2, days: 1, note: "Doctor's appointment" },
    { emp: settled[14], code: "CL", offset: 5, days: 1, note: "Bank work", decide: "approve" },
    { emp: settled[19], code: "PL", offset: 4, days: 3, note: "Short trip", decide: "reject" },
  ];
  const ardeeDays = new Map<string, number>();
  for (const a of asks) {
    if (!a.emp) continue;
    const from = workingOnOrAfter(addDays(today, a.offset), hol);
    let to = from;
    for (let i = 1; i < a.days; i++) to = workingOnOrAfter(addDays(to, 1), hol);
    const r = await submitRequest(db, await fresh(a.emp), { kind: "leave", leaveTypeId: t.lt.get(a.code)!.id, from, to, note: a.note, today });
    ardeeDays.set(a.emp.code, r.days);
    if (a.decide === "approve") await decide(a.emp, r.id, "approve", "manager");
    if (a.decide === "reject") await decide(a.emp, r.id, "reject", "hr", "Dispatch is due that week. Please pick other dates.");
  }

  // On-duty, regularisation and comp-off claims from the phone, so the manager's Team tab and HR's inbox have some.
  const withManager = settled.filter((e) => e.managerId && e !== t.emps[1]);
  const od = withManager[2];
  if (od) {
    const from = workingOnOrAfter(addDays(today, 1), hol);
    await submitRequest(db, await fresh(od), { kind: "on_duty", from, to: workingOnOrAfter(addDays(from, 1), hol), note: "Customer inspection at the client's plant", today });
  }
  const perWeek = 1;
  let regs = 0;
  for (const e of t.emps.filter((x) => x.active && x.managerId && x !== t.emps[1])) {
    if (regs >= 2) break;
    // This month only: last month's two missing punches in Unit 2 are left for the smoke test to fix.
    const [day] = (await eligibleDays(db, await fresh(e), "regularise", today, perWeek)).filter((d) => !d.blocked && monthOf(d.date) === monthOf(today));
    if (!day) continue;
    const r = await submitRequest(db, await fresh(e), { kind: "regularise", from: day.date, note: day.outAt ? "Left early: child unwell at home" : day.date === today ? "Leaving early today: family emergency" : "Forgot to punch out at the gate", today });
    if (regs === 1) await decide(e, r.id, "approve", "manager");
    regs++;
  }
  // A regular employee worked last Sunday (if it is in an open month): one claim waits, one more is approved.
  let lastSun = addDays(today, -1);
  while (weekday(lastSun) !== 0) lastSun = addDays(lastSun, -1);
  if (monthOf(lastSun) === monthOf(today) && !hol.has(lastSun)) {
    for (const [i, e] of withManager.slice(5, 7).entries()) {
      await db.insert(s.punches).values([
        { tenantId: t.tenant.id, employeeId: e.id, at: istAt(lastSun, 545), source: "device", deviceSerial: `AE-${t.unitRows.find((u) => u.id === e.unitId)!.code}-FACE01` },
        { tenantId: t.tenant.id, employeeId: e.id, at: istAt(lastSun, 870), source: "device", deviceSerial: `AE-${t.unitRows.find((u) => u.id === e.unitId)!.code}-FACE01` },
      ]);
      const r = await submitRequest(db, await fresh(e), { kind: "comp_off_claim", from: lastSun, note: "Worked Sunday for the JSW dispatch", today });
      if (i === 1) await decide(e, r.id, "approve", "manager");
    }
  }

  // Documents: Aadhaar + appointment letter for some staff; one Aadhaar replaced, so a version history shows.
  const types = await db.select().from(s.documentTypes).where(eq(s.documentTypes.tenantId, t.tenant.id));
  const typeId = (name: string) => types.find((x) => x.name === name)!.id;
  for (const e of t.emps.filter((x) => x.active).slice(0, 12)) {
    const aadhaar = await uploadDocument(db, adminCtx, {
      employeeId: e.id,
      typeId: typeId("Aadhaar"),
      title: "Aadhaar card",
      file: { name: `${e.code}-aadhaar.pdf`, bytes: samplePdf("Aadhaar card", [`Name: ${e.name}`, `Employee ID: ${e.code}`, "Number: XXXX XXXX 0000"]) },
    });
    await uploadDocument(db, adminCtx, {
      employeeId: e.id,
      typeId: typeId("Offer / appointment letter"),
      title: "Appointment letter",
      file: {
        name: `${e.code}-appointment.pdf`,
        bytes: samplePdf("Appointment letter", [`To: ${e.name} (${e.code})`, `Designation: ${e.designation}`, `Joining date: ${e.joiningDate ?? "-"}`]),
      },
    });
    if (e === t.emps[0]) {
      await replaceDocument(db, adminCtx, {
        documentId: aadhaar,
        file: { name: `${e.code}-aadhaar-new-address.pdf`, bytes: samplePdf("Aadhaar card (new address)", [`Name: ${e.name}`, `Employee ID: ${e.code}`, "Address updated"]) },
        note: "Address changed (sample)",
      });
    }
  }

  // Payslips for last month: every active regular employee except a few, so "not uploaded yet" shows.
  const files = regular
    .filter((_, i) => i % 9 !== 4)
    .map((e) => ({
      name: `${e.code}.pdf`,
      bytes: samplePdf(`Payslip - ${monthLabel(lastMonth)}`, [`${e.name} (${e.code})`, `Designation: ${e.designation}`, "Net pay: Rs 00,000 (sample)"]),
    }));
  const res = await uploadPayslips(db, adminCtx, { month: lastMonth, files });
  const requests = (await db.select({ id: s.entries.id }).from(s.entries).where(and(eq(s.entries.tenantId, t.tenant.id), eq(s.entries.source, "employee")))).length;
  return { requests, payslips: res.added, documents: 12 * 2 + 1 };
}

async function main() {
  if (reset) {
    await wipe();
    console.log("all tables and stored files emptied");
  } else {
    const [existing] = await db.select().from(s.tenants).where(eq(s.tenants.slug, "ardee-engineering"));
    if (existing) {
      console.log("sample data already there (npm run db:reset to start again)");
      return;
    }
  }
  const today = todayIst();
  const lastMonth = shiftMonth(monthOf(today), -1);
  const from = `${lastMonth}-01`;

  // ROQIT staff for the platform console (/platform)
  const platformPw = password();
  await db.insert(s.platformAdmins).values({ email: "ops@roqit.example", name: "ROQIT Ops", passwordHash: hashPassword(platformPw) });

  const ardee = await seedTenant({
    slug: "ardee-engineering",
    name: "Ardee Engineering",
    units: ARDEE_UNITS,
    codePrefix: "AE",
    hr: [
      { email: "admin@ardee.example", name: "Meera Rao", role: "hr_admin" },
      { email: "unit1.hr@ardee.example", name: "Ravi Kumar", role: "unit_hr", unit: "U1" },
      { email: "unit2.hr@ardee.example", name: "Sunitha Reddy", role: "unit_hr", unit: "U2" },
      { email: "unit5.hr@ardee.example", name: "Arun Varma", role: "unit_hr", unit: "U5" },
    ],
    features: FEATURES.map((f) => f.key),
    from,
    today,
  });

  // Last month, so every step can be seen: U1 locked, U5 verified, S7 ready to verify, U2 with 2 missing punches left.
  const admin = ardee.userRows[0];
  const days = monthDays(lastMonth);
  for (const unit of ardee.unitRows) {
    const sheet = await loadSheet(db, { tenantId: ardee.tenant.id, unitIds: [unit.id], from: days[0], to: days[days.length - 1], today });
    const fixer = ardee.userRows.find((u) => u.unitId === unit.id) ?? admin;
    let leave = unit.code === "U2" ? 2 : 0;
    for (const [employeeId, row] of sheet.cells) {
      for (const c of row.values()) {
        if (!c.missingPunch) continue;
        if (leave > 0) {
          leave--;
          continue;
        }
        await addManualPunch(db, ctxFor(ardee, fixer, today), { employeeId, date: c.date, minutes: 1052, reason: "Forgot to punch out; supervisor confirmed (sample)" });
      }
    }
  }
  const extras = await seedArdeeExtras(ardee, today, lastMonth);
  for (const unit of ardee.unitRows) {
    const fixer = ardee.userRows.find((u) => u.unitId === unit.id) ?? admin;
    if (unit.code === "U1" || unit.code === "U5") {
      await verifyMonth(db, { tenantId: ardee.tenant.id, unitId: unit.id, month: lastMonth, actor: ctxFor(ardee, fixer, today).actor, today });
    }
    if (unit.code === "U1") {
      await lockMonth(db, { tenantId: ardee.tenant.id, unitId: unit.id, month: lastMonth, actor: ctxFor(ardee, admin, today).actor, today });
    }
  }

  // A small second company with only the basics: shows that switches and data are per company.
  const demo = await seedTenant({
    slug: "demo",
    name: "Demo Company",
    units: [{ code: "HO", name: "Head Office", location: "Bengaluru", kind: "factory", lat: 12.9716, lng: 77.5946, radiusM: 200, people: 4 }],
    codePrefix: "DM",
    hr: [{ email: "admin@demo.example", name: "Demo Admin", role: "hr_admin" }],
    features: ["employee-app"],
    from: addDays(today, -6),
    today,
  });

  mkdirSync("out", { recursive: true });
  writeFileSync(
    "out/demo-logins.txt",
    [
      "ROQIT HRMS local prototype: sample logins. Local only; never share or commit.",
      "",
      "ROQIT platform console (http://127.0.0.1:3100/platform or http://admin.localhost:3100/platform)",
      `  ops@roqit.example / ${platformPw}`,
      "",
      "Ardee Engineering (http://127.0.0.1:3100 or http://ardee-engineering.localhost:3100): every switch on",
      ...ardee.logins,
      `  Employees (phone app, /m): Employee ID e.g. AE1063 (Site JSW Dolvi, phone check-in) or AE1001 / ${ardee.empPw}`,
      "    AE1001 is the Plant Head: approves the Unit Heads' and AE1002's requests on the Team tab. AE1002 reports to AE1001.",
      "",
      "Demo Company (http://demo.localhost:3100): only the phone app on",
      ...demo.logins,
      `  Employees: DM1001 … DM1004 / ${demo.empPw}`,
      "",
    ].join("\n"),
  );
  console.log(
    `seeded: ${ardee.emps.length} Ardee employees (${extras.requests} phone requests, ${extras.documents} documents, ${extras.payslips} payslips), ` +
      `${demo.emps.length} demo employees, 1 platform admin. Logins in out/demo-logins.txt`,
  );
}

await main();
await sql.end();
