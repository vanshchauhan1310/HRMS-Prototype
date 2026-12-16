// End-to-end smoke test in real Chrome, against the running local stack (http://127.0.0.1:3100).
//   node tools/smoke.mjs
// Uses puppeteer-core from the Ardee prototype's tools folder and the installed Chrome.
// Reads logins from out/demo-logins.txt and SSO_SECRET from .env; prints neither.
// HR sign-in is by one-time code (REQ-002): the code is read from the dev `[otp-dev]` lines in `docker logs roqit-hrms-app`.
// Employees sign in on /m/login with their mobile and a code the same way (REQ-003), and ROQIT staff on /platform/login
// with their email (REQ-004).
import { execSync } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "file:///C:/roqit/local/ardee-engineering/prototype/tools/smoke/node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const ARDEE = "http://127.0.0.1:3100";
const DEMO = "http://demo.localhost:3100";
const shots = join(root, "out", "screens");
mkdirSync(shots, { recursive: true });

const logins = readFileSync(join(root, "out", "demo-logins.txt"), "utf8");
const ssoSecret = /^SSO_SECRET=(.+)$/m.exec(readFileSync(join(root, ".env"), "utf8"))[1].trim();

let failures = 0;
const results = [];
function check(name, ok, detail = "") {
  results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failures++;
}

const browser = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
const T = 180_000;

async function fresh() {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  page.setDefaultTimeout(T);
  page.setDefaultNavigationTimeout(T);
  await page.setViewport({ width: 1440, height: 900 });
  return { ctx, page };
}
const text = (page) => page.evaluate(() => document.body.innerText);
async function go(page, url) {
  const res = await page.goto(url, { waitUntil: "networkidle0" });
  return res?.status();
}
async function waitPath(page, pred) {
  await page.waitForFunction(pred, { timeout: T });
  await page.waitForNetworkIdle({ idleTime: 300, timeout: T }).catch(() => {});
}
async function shot(page, name) {
  await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
}
/** The tenant slug the dev code lines carry for a base URL (127.0.0.1 is the default tenant). */
const tenantOf = (base) => (base === ARDEE ? "ardee-engineering" : new URL(base).hostname.split(".")[0]);
const escRe = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Every dev code logged for this audience, tenant and identifier, oldest first. Never printed. */
function otpCodesFromLogs(audience, tenant, to) {
  const out = execSync("docker logs --since 20m roqit-hrms-app 2>&1", { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const re = new RegExp(`\\[otp-dev\\] audience=${audience} tenant=${escRe(tenant)} channel=\\w+ to=${escRe(to)} code=(\\d{6})`, "g");
  return [...out.matchAll(re)].map((m) => m[1]);
}
/** Asks for a code on /login and returns the newest one sent for it (waits for its log line). */
async function requestHrCode(page, base, identifier) {
  const before = otpCodesFromLogs("hr", tenantOf(base), identifier).length;
  await go(page, `${base}/login`);
  // A code step left from earlier: start again.
  if (await page.$("input[name=code]")) {
    await page.$$eval("form button", (bs) => bs.find((b) => b.textContent.includes("Use a different email or mobile")).click());
    await waitPath(page, () => !!document.querySelector("input[name=identifier]"));
  }
  await page.type("input[name=identifier]", identifier);
  await page.click("form button.btn-primary");
  await waitPath(page, () => !!document.querySelector("input[name=code]") || location.search.includes("err="));
  for (let i = 0; i < 40; i++) {
    const codes = otpCodesFromLogs("hr", tenantOf(base), identifier);
    if (codes.length > before) return codes[codes.length - 1];
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`no code was sent for ${identifier} (${new URL(page.url()).searchParams.get("err") ?? "no message"})`);
}
/**
 * HR sign-in by code. A session from an earlier sign-in in this run is reused (copied into the new browser
 * context), because the 60-second cooldown and 5 codes per 15 minutes apply to the smoke test too.
 */
const hrSessions = new Map();
async function loginHr(page, base, email) {
  const key = `${base} ${email}`;
  const saved = hrSessions.get(key);
  if (saved) {
    await page.setCookie(saved);
    await go(page, `${base}/`);
    if (new URL(page.url()).pathname === "/") return;
  }
  const code = await requestHrCode(page, base, email);
  await page.type("input[name=code]", code);
  await page.click("form button.btn-primary");
  await waitPath(page, () => location.pathname === "/");
  const c = (await page.cookies()).find((x) => x.name === "hrms_hr");
  if (c) hrSessions.set(key, c);
}

/** The seed's employee mobiles: AE1063 → 9000000063 (the number after 1000, padded to 4 digits). */
const mobileOf = (empCode) => `900000${String(Number(empCode.replace(/^\D+/, "")) - 1000).padStart(4, "0")}`;
/**
 * Employee sign-in on /m/login by mobile and code (REQ-003). As for HR, a session from earlier in this run is reused,
 * because the cooldown and the limit of 5 codes per 15 minutes apply per mobile.
 */
const empSessions = new Map();
async function loginEmp(page, base, empCode) {
  const key = `${base} ${empCode}`;
  const saved = empSessions.get(key);
  if (saved) {
    await page.setCookie(saved);
    await go(page, `${base}/m`);
    if (new URL(page.url()).pathname === "/m") return;
  }
  const mobile = mobileOf(empCode);
  const to = `+91${mobile}`;
  const before = otpCodesFromLogs("emp", tenantOf(base), to).length;
  await go(page, `${base}/m/login`);
  if (await page.$("input[name=code]")) {
    await page.$$eval("form button", (bs) => bs.find((b) => b.textContent.includes("Use a different mobile")).click());
    await waitPath(page, () => !!document.querySelector("input[name=mobile]"));
  }
  await page.type("input[name=mobile]", mobile);
  await page.click("form button.btn-primary");
  await waitPath(page, () => !!document.querySelector("input[name=code]") || location.search.includes("err="));
  let code = null;
  for (let i = 0; i < 40 && !code; i++) {
    const codes = otpCodesFromLogs("emp", tenantOf(base), to);
    if (codes.length > before) code = codes[codes.length - 1];
    else await new Promise((r) => setTimeout(r, 250));
  }
  if (!code) throw new Error(`no code was sent for ${empCode} (${new URL(page.url()).searchParams.get("err") ?? "no message"})`);
  await page.type("input[name=code]", code);
  await page.click("form button.btn-primary");
  await waitPath(page, () => location.pathname === "/m");
  const c = (await page.cookies()).find((x) => x.name === "hrms_emp");
  if (c) empSessions.set(key, c);
}
function ssoToken(email, tenant, { ttl = 60, nonce = randomBytes(16).toString("base64url") } = {}) {
  const body = Buffer.from(JSON.stringify({ email, tenant, nonce, exp: Math.floor(Date.now() / 1000) + ttl })).toString("base64url");
  return `${body}.${createHmac("sha256", ssoSecret).update(body).digest("base64url")}`;
}

const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const thisMonth = today.slice(0, 7);
const [yy, mm] = thisMonth.split("-").map(Number);
const lastMonth = new Date(Date.UTC(yy, mm - 2, 1)).toISOString().slice(0, 7);

try {
  // ── HR Admin: every screen ────────────────────────────────────
  {
    const { ctx, page } = await fresh();
    await loginHr(page, ARDEE, "admin@ardee.example");
    let t = await text(page);
    check("admin: Today shows KPIs and all 4 units", /present/i.test(t) && /not in yet/i.test(t) && t.includes("Unit 1") && t.includes("Site JSW Dolvi"));
    await shot(page, "01-today");

    await go(page, `${ARDEE}/employees`);
    t = await text(page);
    check("admin: Employees lists Ardee staff only", t.includes("AE1001") && !t.includes("DM100"), `${(t.match(/AE1\d{3}/g) ?? []).length} IDs`);
    await shot(page, "02-employees");

    await go(page, `${ARDEE}/attendance`);
    check("admin: Attendance day list", /status/i.test(await text(page)) && /AE1\d{3}/.test(await text(page)));
    await shot(page, "03-attendance");

    const units = await page.$$eval("select[name=unit] option", (os) => os.map((o) => ({ id: o.value, name: o.textContent })));
    const unitId = (name) => units.find((u) => u.name.startsWith(name)).id;

    await go(page, `${ARDEE}/register?unit=${unitId("Unit 1")}&month=${lastMonth}`);
    t = await text(page);
    check("admin: Unit 1 last month is Locked", t.includes("Locked by"));
    await shot(page, "04-register-locked");

    await go(page, `${ARDEE}/overtime?unit=${unitId("Unit 2")}&month=${lastMonth}`);
    t = await text(page);
    check("admin: Overtime shows the OT category", t.includes("employees who earn OT") && /Total/.test(t));
    await shot(page, "05-overtime");

    for (const [path, name] of [["/settings", "06-settings"], ["/settings/holidays", "07-holidays"], ["/settings/users", "08-users"]]) {
      const st = await go(page, ARDEE + path);
      check(`admin: ${path} opens`, st === 200);
      await shot(page, name);
    }

    const xl = await page.evaluate(async (u) => {
      const r = await fetch(u);
      return { status: r.status, type: r.headers.get("content-type"), size: (await r.arrayBuffer()).byteLength };
    }, `${ARDEE}/api/export/register?unit=${unitId("Unit 1")}&month=${lastMonth}`);
    check("admin: register Excel downloads", xl.status === 200 && xl.type.includes("spreadsheet") && xl.size > 5000, `${xl.size} bytes`);

    // Excel import: download the template and upload it back (adds AE9001)
    await go(page, `${ARDEE}/employees/import`);
    const tpl = await page.evaluate(async () => {
      const r = await fetch("/api/employees/template");
      return Array.from(new Uint8Array(await r.arrayBuffer()));
    });
    const tplPath = join(root, "out", "template-roundtrip.xlsx");
    (await import("node:fs")).writeFileSync(tplPath, Buffer.from(tpl));
    const input = await page.$("input[type=file]");
    await input.uploadFile(tplPath);
    await page.click("form button.btn-primary");
    await waitPath(page, () => location.search.includes("ok=") || location.search.includes("err="));
    t = await text(page);
    check("admin: Excel import round-trip", /Imported 1 rows: (1 added, 0 updated|0 added, 1 updated)/.test(t), t.match(/Imported[^\n]*|Nothing imported[^\n]*/)?.[0]);
    await ctx.close();

    globalThis.unitIds = { u1: unitId("Unit 1"), u2: unitId("Unit 2"), s7: unitId("Site JSW Dolvi") };
  }

  // ── Unit HR (Unit 2): own unit only; fix, then verify ─────────
  {
    const { u1, u2 } = globalThis.unitIds;
    const { ctx, page } = await fresh();
    await loginHr(page, ARDEE, "unit2.hr@ardee.example");
    let t = await text(page);
    check("unit HR: no Settings in the menu", !t.includes("Settings"));
    check("unit HR: Today shows only Unit 2", t.includes("Unit 2") && !t.includes("Unit 1\n") && !t.includes("Site JSW Dolvi"));

    await go(page, `${ARDEE}/settings`);
    check("unit HR: /settings is refused", new URL(page.url()).pathname === "/" && (await text(page)).includes("Only an HR Admin"));

    await go(page, `${ARDEE}/register?unit=${u1}&month=${lastMonth}`);
    t = await text(page);
    check("unit HR: asking for Unit 1 shows Unit 2 instead", t.includes("Unit 2 ·") && !t.includes("Unit 1 ·"));

    const st = await page.evaluate(async (u) => (await fetch(u)).status, `${ARDEE}/api/export/register?unit=${u1}&month=${lastMonth}`);
    check("unit HR: Unit 1 Excel is refused", st === 403, `status ${st}`);

    const u1emp = await (async () => {
      const { ctx: c2, page: p2 } = await fresh();
      await loginHr(p2, ARDEE, "admin@ardee.example");
      await go(p2, `${ARDEE}/employees?unit=${u1}`);
      const href = await p2.$eval("table a.link", (a) => a.getAttribute("href"));
      await c2.close();
      return href.split("/").pop();
    })();
    const dayStatus = await go(page, `${ARDEE}/attendance/day?e=${u1emp}&d=${today}`);
    check("unit HR: a Unit 1 employee's day is not found", dayStatus === 404, `status ${dayStatus}`);
    const empStatus = await go(page, `${ARDEE}/employees/${u1emp}`);
    check("unit HR: a Unit 1 employee's page is not found", empStatus === 404, `status ${empStatus}`);

    await go(page, `${ARDEE}/register?unit=${u2}&month=${lastMonth}`);
    t = await text(page);
    const verifyDisabled = await page.$eval("form button.btn-primary", (b) => b.disabled);
    check("unit HR: Verify is blocked by 2 missing punches", t.includes("2 missing punches to fix first") && verifyDisabled);
    await shot(page, "09-register-missing");

    for (let i = 0; i < 2; i++) {
      await go(page, `${ARDEE}/register?unit=${u2}&month=${lastMonth}`);
      const link = await page.$$eval("table a", (as) => as.find((a) => a.textContent.trim() === "P!")?.getAttribute("href"));
      await go(page, ARDEE + link);
      if (i === 0) await shot(page, "10-day-fix");
      await page.$eval("input[name=time]", (el) => (el.value = "17:40"));
      await page.type("form input[name=reason][placeholder^='e.g.']", "Forgot to punch out, confirmed by supervisor");
      await page.$$eval("form button.btn-primary", (bs) => bs.find((b) => b.textContent.includes("Add punch")).click());
      await waitPath(page, () => location.search.includes("ok=") || location.search.includes("err="));
      check(`unit HR: missing punch ${i + 1} fixed`, (await text(page)).includes("Punch added."));
    }
    await go(page, `${ARDEE}/register?unit=${u2}&month=${lastMonth}`);
    await page.$$eval("form button.btn-primary", (bs) => bs.find((b) => b.textContent.includes("Verify")).click());
    await waitPath(page, () => location.search.includes("ok=") || location.search.includes("err="));
    t = await text(page);
    check("unit HR: month verified", t.includes("Month verified"));
    check("unit HR: can't lock (waits for HR Admin)", t.includes("Waiting for an HR Admin") && !t.includes("Lock month"));

    // A verified month can't be changed
    const link = await page.$$eval("table a", (as) => as.find((a) => a.textContent.trim() === "P")?.getAttribute("href"));
    await go(page, ARDEE + link);
    check("unit HR: verified month is read-only", (await text(page)).includes("must reopen the month") && !(await page.$("input[name=time]")));
    await ctx.close();
  }

  // ── HR Admin: lock, then reopen ───────────────────────────────
  {
    const { u2 } = globalThis.unitIds;
    const { ctx, page } = await fresh();
    await loginHr(page, ARDEE, "admin@ardee.example");
    await go(page, `${ARDEE}/register?unit=${u2}&month=${lastMonth}`);
    await page.$$eval("form button.btn-primary", (bs) => bs.find((b) => b.textContent.includes("Lock")).click());
    await waitPath(page, () => location.search.includes("ok=") || location.search.includes("err="));
    let t = await text(page);
    check("admin: month locked", /Month locked \(\d+ employee-days frozen\)/.test(t), t.match(/Month locked[^\n]*/)?.[0]);
    await page.type("input[name=reason]", "Late leave note from the supervisor");
    await page.$$eval("form button.btn-danger", (bs) => bs.find((b) => b.textContent.includes("Reopen")).click());
    await waitPath(page, () => location.search.includes("Reopened") || location.search.includes("reopened") || location.search.includes("err="));
    t = await text(page);
    check("admin: month reopened with a reason", t.includes("Month reopened"));
    await ctx.close();
  }

  // ── Phone app ─────────────────────────────────────────────────
  {
    const { ctx, page } = await fresh();
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await ctx.overridePermissions(ARDEE, ["geolocation"]);
    await loginEmp(page, ARDEE, "AE1063");
    await shot(page, "11-phone-home");

    await page.setGeolocation({ latitude: 18.75, longitude: 73.0352, accuracy: 10 });
    await page.$$eval("button", (bs) => bs.find((b) => /Check (in|out)/.test(b.textContent)).click());
    await page.waitForSelector("[role=alert]", { timeout: T });
    let msg = await page.$eval("[role=alert]", (e) => e.textContent);
    check("phone: 7 km away is refused", /You are [\d,]+ m from Site JSW Dolvi/.test(msg), msg);
    await shot(page, "12-phone-outside");

    await page.setGeolocation({ latitude: 18.6866, longitude: 73.0355, accuracy: 12 });
    await page.$$eval("button", (bs) => bs.find((b) => /Check (in|out)/.test(b.textContent)).click());
    await page.waitForSelector("[role=status]", { timeout: T });
    msg = await page.$eval("[role=status]", (e) => e.textContent);
    check("phone: inside the radius is recorded", /Checked (in|out) at \d\d:\d\d/.test(msg), msg);

    await go(page, `${ARDEE}/m/attendance`);
    check("phone: My attendance calendar", (await text(page)).includes("Days"));
    await shot(page, "13-phone-attendance");
    await ctx.close();

    const { ctx: c2, page: p2 } = await fresh();
    await loginEmp(p2, ARDEE, "AE1001");
    check("phone: unit staff see 'face device', no button", (await text(p2)).includes("taken by the face device") && !(await text(p2)).includes("Check in"));
    await c2.close();
  }

  // ── ROQIT single sign-on ──────────────────────────────────────
  {
    const { ctx, page } = await fresh();
    const tok = ssoToken("admin@ardee.example", "ardee-engineering");
    await go(page, `${ARDEE}/api/sso?token=${encodeURIComponent(tok)}`);
    check("sso: a fresh token signs in", new URL(page.url()).pathname === "/" && (await text(page)).includes("Meera Rao"));
    await ctx.close();

    const { ctx: c2, page: p2 } = await fresh();
    await go(p2, `${ARDEE}/api/sso?token=${encodeURIComponent(tok)}`);
    check("sso: the same token twice is refused", p2.url().includes("sso=used"));
    await go(p2, `${ARDEE}/api/sso?token=${encodeURIComponent(ssoToken("admin@ardee.example", "ardee-engineering", { ttl: -5 }))}`);
    check("sso: an expired token is refused", p2.url().includes("sso=expired"));
    await go(p2, `${ARDEE}/api/sso?token=${encodeURIComponent(ssoToken("admin@demo.example", "demo"))}`);
    check("sso: a demo-tenant token on Ardee is refused", p2.url().includes("sso=invalid"));
    await go(p2, `${ARDEE}/api/sso?token=${encodeURIComponent(ssoToken("nobody@ardee.example", "ardee-engineering"))}`);
    check("sso: an email without HRMS access is refused", p2.url().includes("sso=no-access"));
    await c2.close();
  }

  // ── Tenant isolation ──────────────────────────────────────────
  {
    const { ctx, page } = await fresh();
    await loginHr(page, DEMO, "admin@demo.example");
    await go(page, `${DEMO}/employees`);
    const t = await text(page);
    check("demo tenant: sees only its own 4 employees", t.includes("DM1001") && !/AE1\d{3}/.test(t));
    await ctx.close();

    const { ctx: c2, page: p2 } = await fresh();
    await loginHr(p2, ARDEE, "admin@ardee.example");
    const cookies = await c2.cookies?.() ?? (await p2.cookies());
    const hr = cookies.find((c) => c.name === "hrms_hr");
    await p2.setCookie({ name: "hrms_hr", value: hr.value, domain: "demo.localhost", path: "/" });
    await go(p2, `${DEMO}/`);
    check("demo tenant: an Ardee session cookie doesn't work there", new URL(p2.url()).pathname === "/login");
    await c2.close();
  }
  // ── Switches: the demo company has only the phone app ─────────
  {
    const { ctx, page } = await fresh();
    await loginHr(page, DEMO, "admin@demo.example");
    const links = await page.$$eval("a", (as) => as.map((a) => a.getAttribute("href")));
    check(
      "demo: no Leave, Payslips, Overtime, Requests or Org chart in the menu",
      !links.includes("/leave") && !links.includes("/payslips") && !links.includes("/overtime") && !links.includes("/requests") && !links.includes("/people"),
    );
    const st = {};
    for (const path of ["/leave", "/leave/requests", "/payslips", "/overtime", "/settings/leave", "/settings/devices", "/requests", "/people"]) st[path] = await go(page, DEMO + path);
    st["/api/export/overtime"] = await page.evaluate(async () => (await fetch("/api/export/overtime")).status);
    check("demo: switched-off screens are not found", Object.values(st).every((x) => x === 404), JSON.stringify(st));
    await go(page, `${DEMO}/settings/features`);
    const t = await text(page);
    check("demo: Plan & features lists what ROQIT set", t.includes("Leave balances") && t.includes("Managed by ROQIT") && !/Switch (on|off)/.test(t));
    await shot(page, "20-demo-features");
    // Only ROQIT switches features: the company's HR Admin gets no controls at all.
    const controls = await page.$$eval("main form, main input[name=key], main input[name=enabled]", (els) => els.length);
    check("demo: the HR Admin has no switch controls", controls === 0, `${controls} controls`);
    await ctx.close();

    const { ctx: c2, page: p2 } = await fresh();
    await loginEmp(p2, DEMO, "DM1001");
    const ph = {};
    for (const path of ["/m/leave", "/m/payslips", "/m/documents", "/m/requests", "/m/requests/new?type=regularise", "/m/team"]) ph[path] = await go(p2, DEMO + path);
    check("demo phone: leave, payslips, documents, requests and team are not there", Object.values(ph).every((x) => x === 404), JSON.stringify(ph));
    await go(p2, `${DEMO}/m/me`);
    check("demo phone: Me has no Reports to", !/reports to/i.test(await text(p2)));
    await c2.close();

    const { ctx: c3, page: p3 } = await fresh();
    await go(p3, `${DEMO}/api/sso?token=${encodeURIComponent(ssoToken("admin@demo.example", "demo"))}`);
    check("demo: sign-in from ROQIT is off for this company", p3.url().includes("sso=off"));
    await c3.close();
  }

  // ── Leave: balances, a phone request, HR approval ─────────────
  {
    const isOff = (d) => new Date(`${d}T00:00:00Z`).getUTCDay() === 0 || d.endsWith("-12-25");
    const plus = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
    let day = plus(today, 2);
    while (isOff(day)) day = plus(day, 1);
    const sameYear = day.slice(0, 4) === today.slice(0, 4);
    const nextYear = Number(today.slice(0, 4)) + 1;

    const { ctx, page } = await fresh();
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await loginEmp(page, ARDEE, "AE1064");
    let t = await text(page);
    check("phone: home shows leave, payslips and documents tiles", /Leave balance/.test(t) && /My payslips/.test(t) && /My documents/.test(t));
    const navLinks = await page.$$eval("nav", (ns) => [...ns[ns.length - 1].querySelectorAll("a")].map((a) => a.getAttribute("href")));
    check(
      "phone: bottom nav has Requests, and no Leave, Payslips, Documents or Holidays",
      navLinks.includes("/m/requests") && !navLinks.some((h) => ["/m/leave", "/m/payslips", "/m/documents", "/m/holidays"].includes(h)),
      navLinks.join(" "),
    );
    const clRow = () =>
      page.$$eval("table tbody tr", (rs) => {
        const r = rs.find((x) => x.querySelector("td")?.textContent.trim().startsWith("CL"));
        return r ? [...r.querySelectorAll("td")].map((c) => c.textContent.trim()) : null;
      });
    await go(page, `${ARDEE}/m/leave`);
    t = await text(page);
    check("phone: leave balances for PL, CL and SL", ["PL", "CL", "SL"].every((c) => t.includes(c)));
    await shot(page, "21-phone-leave");
    const before = await clRow();

    const ask = async (from, to, note) => {
      await go(page, `${ARDEE}/m/requests/new?type=leave`);
      await page.select("select[name=leaveTypeId]", await page.$$eval("select[name=leaveTypeId] option", (os) => os.find((o) => o.textContent.startsWith("CL")).value));
      await page.$eval("input[name=from]", (el, v) => (el.value = v), from);
      await page.$eval("input[name=to]", (el, v) => (el.value = v), to);
      await page.type("textarea[name=note], input[name=note]", note);
      await page.click("form button.btn-primary");
      await waitPath(page, () => location.search.includes("ok=") || location.search.includes("err="));
      return text(page);
    };
    t = await ask(`${nextYear}-02-01`, `${nextYear}-02-20`, "Long trip home");
    check("phone: more CL than available is refused", /CL: \d+ days asked, [\d.]+ available/.test(t), t.match(/CL: [^\n]*/)?.[0]);
    t = await ask(day, day, "Smoke test: bank work");
    check("phone: a 1-day CL request goes to the reporting manager", /Leave request for 1 day sent to (?!HR)/.test(t) && /Waiting for (?!HR)\S/.test(t), t.match(/[^\n]*sent to[^\n]*/)?.[0]);
    await shot(page, "21b-phone-requests");
    await go(page, `${ARDEE}/m/leave`);
    const pendingRow = await clRow();
    if (sameYear) check("phone: the request shows as pending in the balance", Number(pendingRow[3]) === Number(before[3]) + 1, `${before[3]} → ${pendingRow[3]}`);
    await ctx.close();

    const { ctx: c2, page: p2 } = await fresh();
    await loginHr(p2, ARDEE, "admin@ardee.example");
    const reqBadge = await p2.$$eval("a[href='/requests']", (as) => as.map((a) => a.textContent).join(" "));
    check("admin: Requests in the menu with a pending count", /\d/.test(reqBadge), reqBadge.trim());
    await go(p2, `${ARDEE}/leave`);
    t = await text(p2);
    check("admin: Leave balances per employee", ["PL", "CL", "SL"].every((c) => t.includes(c)) && /AE1\d{3}/.test(t));
    await shot(p2, "22-leave-balances");
    await go(p2, `${ARDEE}/leave/requests`);
    check("admin: the old leave requests page moved to Requests", new URL(p2.url()).pathname === "/requests");
    t = await text(p2);
    check("admin: Requests shows the leave waiting for the manager", t.includes("Smoke test: bank work") && /Waiting for/.test(t));
    await shot(p2, "23-leave-requests");
    // HR is the super user: it can decide a request that waits for the manager.
    await p2.$$eval("div.card", (cs) => cs.filter((c) => c.textContent.includes("AE1064") && c.textContent.includes("Smoke test")).pop().querySelector("button.btn-primary").click());
    await waitPath(p2, () => location.search.includes("ok=") || location.search.includes("err="));
    t = await text(p2);
    check("admin: approves the phone request in the manager's place", t.includes("Leave approved."), new URL(p2.url()).searchParams.get("err") ?? "");
    await c2.close();

    const { ctx: c3, page: p3 } = await fresh();
    await loginEmp(p3, ARDEE, "AE1064");
    await go(p3, `${ARDEE}/m/requests`);
    t = await text(p3);
    check("phone: the request shows Approved", t.includes("Approved"));
    await go(p3, `${ARDEE}/m/leave`);
    const after = await p3.$$eval("table tbody tr", (rs) => {
      const r = rs.find((x) => x.querySelector("td")?.textContent.trim().startsWith("CL"));
      return [...r.querySelectorAll("td")].map((c) => c.textContent.trim());
    });
    if (sameYear) check("phone: CL balance went down by 1", Number(after[4]) === Number(before[4]) - 1 && Number(after[2]) === Number(before[2]) + 1, `balance ${before[4]} → ${after[4]}`);
    await c3.close();
  }

  // ── Reporting managers, the work timer and regularisation ─────
  {
    const phoneLogin = async (code) => {
      const { ctx, page } = await fresh();
      await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
      await loginEmp(page, ARDEE, code);
      return { ctx, page };
    };
    const after = (page) => waitPath(page, () => location.search.includes("ok=") || location.search.includes("err="));

    // AE1002 reports to AE1001 (seed)
    const { ctx, page } = await phoneLogin("AE1002");
    let t = await text(page);
    check("phone: Home shows the work timer", /working now|worked today|not checked in yet/i.test(t) && /\d\d:\d\d:\d\d/.test(t));
    await shot(page, "31-phone-home-timer");
    await go(page, `${ARDEE}/m/me`);
    t = await text(page);
    const meLinks = await page.$$eval("a", (as) => as.map((a) => a.getAttribute("href") ?? ""));
    check("phone: Me shows Reports to, and no documents or holidays", /reports to/i.test(t) && !meLinks.some((h) => /^\/m\/(documents|holidays)/.test(h)), meLinks.filter((h) => h.startsWith("/m/")).join(" "));
    await shot(page, "32-phone-me");

    await go(page, `${ARDEE}/m/requests/new?type=regularise`);
    const days = await page.$$eval("input[name=from]", (rs) => rs.map((r) => ({ date: r.value, label: r.closest("label").textContent })));
    const short = days.find((d) => d.label.includes("Out 13:30"));
    const missing = days.find((d) => d.label.includes("Out missing") && d.date !== today);
    check("phone: regularise lists the short day and the missed punch-out", !!short && !!missing, days.map((d) => d.date).join(" "));
    await shot(page, "33-phone-regularise");
    if (short && missing) {
      await page.$eval(`input[name=from][value='${short.date}']`, (r) => r.click());
      await page.type("input[name=note]", "Smoke test: left early, family emergency");
      await page.click("form button.btn-primary");
      await after(page);
      t = await text(page);
      check("phone: regularisation goes to the reporting manager", /Regularisation request sent to (?!HR)/.test(t), t.match(/[^\n]*(sent to|regularise)[^\n]*/)?.[0]);

      // The same week's other day is now over the weekly limit (1)
      await go(page, `${ARDEE}/m/requests/new?type=regularise`);
      t = await text(page);
      const other = await page.$(`input[name=from][value='${missing.date}']`);
      if (other) {
        const lbl = await page.$eval(`input[name=from][value='${missing.date}']`, (r) => ({ disabled: r.disabled, text: r.closest("label").textContent }));
        check("phone: the week's other day is blocked", lbl.disabled && lbl.text.includes("This week's limit (1) is used"), lbl.text);
        // ... and the server refuses it too, even if the page is tricked
        await page.$eval(`input[name=from][value='${missing.date}']`, (r) => { r.disabled = false; r.click(); });
        await page.type("input[name=note]", "Smoke test: second day this week");
        await page.click("form button.btn-primary");
        await after(page);
        t = await text(page);
        check("phone: a second regularisation in the same week is refused", t.includes("You can regularise 1 day a week"), new URL(page.url()).searchParams.get("err") ?? "");
      } else {
        check("phone: the week's other day is blocked", t.includes("This week's regularisations are used up"), "no form left");
      }
    }
    await ctx.close();

    // The manager approves it on the phone (Team tab)
    const { ctx: c2, page: p2 } = await phoneLogin("AE1001");
    const mNav = await p2.$$eval("nav", (ns) => [...ns[ns.length - 1].querySelectorAll("a")].map((a) => ({ href: a.getAttribute("href"), text: a.textContent })));
    const teamTab = mNav.find((a) => a.href === "/m/team");
    check("manager phone: Team tab with a waiting count", !!teamTab && /\d/.test(teamTab.text), teamTab?.text);
    await go(p2, `${ARDEE}/m/team`);
    t = await text(p2);
    check("manager phone: the regularisation waits on the Team tab", t.includes("Smoke test: left early"));
    await shot(p2, "34-phone-team");
    if (t.includes("Smoke test: left early")) {
      await p2.$$eval("li", (ls) => ls.filter((l) => l.textContent.includes("Smoke test: left early")).pop().querySelector("button.btn-primary").click());
      await after(p2);
      t = await text(p2);
      check("manager phone: approves the regularisation", t.includes("Regularisation approved."), new URL(p2.url()).searchParams.get("err") ?? "");
    }
    await c2.close();

    if (short) {
      const { ctx: c4, page: p4 } = await phoneLogin("AE1002");
      await go(p4, `${ARDEE}/m/attendance/day?d=${short.date}`);
      t = await text(p4);
      check("phone: the day is now Regularised, with full shift hours", t.includes("Regularised") && t.includes("full shift"), short.date);
      await shot(p4, "35-phone-day-regularised");
      await c4.close();
    }

    // HR: org chart, the inbox, the rule, the profile and the day
    const { ctx: c3, page: p3 } = await fresh();
    await loginHr(p3, ARDEE, "admin@ardee.example");
    const hrLinks = await p3.$$eval("a", (as) => as.map((a) => a.getAttribute("href")));
    check("admin: Requests and Org chart in the menu", hrLinks.includes("/requests") && hrLinks.includes("/people"));
    let st = await go(p3, `${ARDEE}/people`);
    t = await text(p3);
    check("admin: Org chart opens with the reporting tree", st === 200 && t.includes("AE1001") && t.includes("AE1002") && /Managers/.test(t), `status ${st}`);
    await shot(p3, "36-org-chart");
    st = await go(p3, `${ARDEE}/requests`);
    t = await text(p3);
    const decided = t.split(/recently decided/i)[1] ?? "";
    check("admin: Requests lists what the manager decided", st === 200 && decided.includes("AE1002") && decided.includes("Regularisation"), `status ${st}`);
    await shot(p3, "37-requests");
    await go(p3, `${ARDEE}/settings/rules`);
    check("admin: Rules has regularisations allowed per week", (await text(p3)).includes("Regularisations allowed per week"));
    await go(p3, `${ARDEE}/employees`);
    const empHref = await p3.$$eval("tr", (rs) => rs.find((r) => r.textContent.includes("AE1002"))?.querySelector("a.link")?.getAttribute("href"));
    await go(p3, ARDEE + empHref);
    t = await text(p3);
    check("admin: the profile shows Reports to and the reporting line", t.includes("Reports to") && t.includes("Reporting line"));
    await shot(p3, "38-employee-reporting");
    if (short) {
      await go(p3, `${ARDEE}/attendance/day?e=${empHref.split("/").pop()}&d=${short.date}`);
      check("admin: the day shows Regularised", (await text(p3)).includes("Regularised"));
    }
    await c3.close();
  }

  // ── Documents and payslips ────────────────────────────────────
  {
    const pdf = (label) => Buffer.from(`%PDF-1.4\n% ${label}\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n`, "latin1");
    const fsMod = await import("node:fs");
    const up = join(root, "out", "upload");
    fsMod.rmSync(up, { recursive: true, force: true });
    mkdirSync(up, { recursive: true });
    const docPath = join(up, "smoke-letter.pdf");
    fsMod.writeFileSync(docPath, pdf("smoke letter"));

    const { ctx, page } = await fresh();
    await loginHr(page, ARDEE, "admin@ardee.example");
    await go(page, `${ARDEE}/employees`);
    const empHref = await page.$$eval("tr", (rs) => rs.find((r) => r.textContent.includes("AE1001"))?.querySelector("a.link")?.getAttribute("href"));
    await go(page, ARDEE + empHref);
    let t = await text(page);
    check("admin: employee page shows Leave, Documents and Payslips", t.includes("Leave") && t.includes("Documents") && t.includes("Payslips"));
    await page.select("select[name=typeId]", await page.$$eval("select[name=typeId] option", (os) => os.find((o) => o.textContent.includes("appointment")).value));
    await page.type("input[name=title]", "Smoke test letter");
    const fileInputs = await page.$$("form input[type=file][name=file]");
    await fileInputs[fileInputs.length - 1].uploadFile(docPath);
    await page.$$eval("form button", (bs) => bs.find((b) => b.textContent.trim() === "Upload").click());
    await waitPath(page, () => location.search.includes("ok=") || location.search.includes("err="));
    t = await text(page);
    check("admin: document uploaded", t.includes("Smoke test letter") && !/err=/.test(page.url()), t.match(/Document[^\n]*/)?.[0]);
    await shot(page, "24-employee-documents");
    const docUrl = await page.$$eval("a", (as) => as.find((a) => a.closest("li")?.textContent.includes("Smoke test letter") && a.getAttribute("href")?.startsWith("/api/files/doc/"))?.getAttribute("href"));
    const got = await page.evaluate(async (u) => {
      const r = await fetch(u);
      return { status: r.status, type: r.headers.get("content-type") };
    }, docUrl);
    check("admin: the document opens", got.status === 200 && got.type.includes("pdf"), `${got.status} ${got.type}`);

    // Payslips: one good file, one unknown ID, one OT-category employee (no payslips)
    await go(page, `${ARDEE}/payslips?month=${lastMonth}`);
    t = await text(page);
    check("admin: Payslips shows who is still missing", /not uploaded|missing|No payslip/i.test(t));
    await shot(page, "25-payslips");
    for (const name of ["AE1001.pdf", "ZZ9999.pdf", "AE1003.pdf"]) fsMod.writeFileSync(join(up, name), pdf(name));
    const fi = await page.$("input[type=file][name=files]");
    await fi.uploadFile(join(up, "AE1001.pdf"), join(up, "ZZ9999.pdf"), join(up, "AE1003.pdf"));
    await page.$$eval("form button.btn-primary", (bs) => bs.find((b) => b.textContent.trim() === "Upload").click());
    await waitPath(page, () => location.search.includes("ok=") || location.search.includes("err="));
    t = await text(page);
    check(
      "admin: payslip upload takes the good file and lists the problems",
      /(1 payslip added|0 payslips added, 1 replaced)/.test(t) && t.includes("no employee with ID ZZ9999") && t.includes("AE1003 is in the OT category"),
      t.match(/[A-Z][a-z]+ \d{4}: [^\n]*/)?.[0],
    );
    await ctx.close();

    // Another unit's HR can't open the file
    const { ctx: c2, page: p2 } = await fresh();
    await loginHr(p2, ARDEE, "unit2.hr@ardee.example");
    const other = await p2.evaluate(async (u) => (await fetch(u)).status, docUrl);
    check("unit HR: another unit's document is refused", other === 403 || other === 404, `status ${other}`);
    await c2.close();

    // The employee sees it on the phone
    const { ctx: c3, page: p3 } = await fresh();
    await loginEmp(p3, ARDEE, "AE1001");
    await go(p3, `${ARDEE}/m/documents`);
    t = await text(p3);
    const mine = await p3.evaluate(async (u) => (await fetch(u)).status, docUrl);
    check("phone: own documents listed and open", t.includes("Smoke test letter") && mine === 200, `status ${mine}`);
    await shot(p3, "26-phone-documents");
    await go(p3, `${ARDEE}/m/payslips`);
    t = await text(p3);
    const slip = await p3.$eval("a[href^='/api/files/payslip/']", (a) => a.getAttribute("href")).catch(() => null);
    const slipSt = slip ? await p3.evaluate(async (u) => (await fetch(u)).status, slip) : 0;
    check("phone: payslips listed and open", slipSt === 200, `status ${slipSt}`);
    await shot(p3, "27-phone-payslips");
    await go(p3, `${ARDEE}/m/me`);
    check("phone: Me shows the profile and sign-out", (await text(p3)).includes("AE1001") && /Sign out/i.test(await text(p3)));
    await c3.close();
  }

  // ── Face devices (ADMS push) ──────────────────────────────────
  {
    const stamp = (min) => `${today} ${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}:07`;
    const nowMin = Math.floor(((Date.now() + 330 * 60000) % 86400000) / 60000);
    const at = Math.max(1, nowMin - 3);
    const hs = await fetch(`${ARDEE}/iclock/cdata?SN=AE-U2-FACE01&options=all`);
    const hsText = await hs.text();
    check("device: handshake answers with the push options", hs.status === 200 && hsText.includes("GET OPTION FROM: AE-U2-FACE01") && hsText.includes("TimeZone=330"));
    const body = `AE1030\t${stamp(at)}\t0\t15\t0\t0\nNOBODY\t${stamp(at)}\t0\t15\t0\t0\n`;
    const post = () => fetch(`${ARDEE}/iclock/cdata?SN=AE-U2-FACE01&table=ATTLOG&Stamp=1`, { method: "POST", body, headers: { "Content-Type": "text/plain" } });
    const p1 = await post();
    const p1Text = (await p1.text()).trim();
    const p2r = await post();
    check("device: punches taken, unknown ID acknowledged", p1.status === 200 && p1Text === "OK: 2" && p2r.status === 200, p1Text);
    const unk = await fetch(`${ARDEE}/iclock/cdata?SN=NOT-OURS-99&table=ATTLOG`, { method: "POST", body });
    check("device: an unknown serial is refused", unk.status === 404, `status ${unk.status}`);
    const gr = await fetch(`${ARDEE}/iclock/getrequest?SN=AE-U2-FACE01`);
    check("device: getrequest answers OK", gr.status === 200 && (await gr.text()).startsWith("OK"));

    const { ctx, page } = await fresh();
    await loginHr(page, ARDEE, "admin@ardee.example");
    await go(page, `${ARDEE}/employees`);
    const href = await page.$$eval("tr", (rs) => rs.find((r) => r.textContent.includes("AE1030"))?.querySelector("a.link")?.getAttribute("href"));
    await go(page, `${ARDEE}/attendance/day?e=${href.split("/").pop()}&d=${today}`);
    const t = await text(page);
    const hhmm = stamp(at).slice(11, 16);
    check("device: the pushed punch shows on the day", t.includes(hhmm), hhmm);
    await go(page, `${ARDEE}/settings/devices`);
    const dt = await text(page);
    check("device: Settings → Face devices shows the devices and the rejected line", dt.includes("Unit 1 gate") && dt.includes("NOBODY"));
    await shot(page, "28-devices");
    await ctx.close();
  }

  // ── ROQIT platform console ────────────────────────────────────
  {
    const st = await (async () => {
      const { ctx, page } = await fresh();
      const s = await go(page, `${DEMO}/platform/login`);
      await ctx.close();
      return s;
    })();
    check("platform: not on a company's address", st === 404, `status ${st}`);

    const { ctx, page } = await fresh();
    // Console sign-in by a code sent to the staff email (REQ-004): the code comes from the dev log line.
    const before = otpCodesFromLogs("platform", "platform", "ops@roqit.example").length;
    await go(page, `${ARDEE}/platform/login`);
    await page.type("input[name=email]", "ops@roqit.example");
    await page.click("form button.btn-primary");
    await waitPath(page, () => !!document.querySelector("input[name=code]") || location.search.includes("err="));
    let platformCode = null;
    for (let i = 0; i < 40 && !platformCode; i++) {
      const codes = otpCodesFromLogs("platform", "platform", "ops@roqit.example");
      if (codes.length > before) platformCode = codes[codes.length - 1];
      else await new Promise((r) => setTimeout(r, 250));
    }
    if (!platformCode) throw new Error(`no platform code was sent (${new URL(page.url()).searchParams.get("err") ?? "no message"})`);
    await page.type("input[name=code]", platformCode);
    await page.click("form button.btn-primary");
    await waitPath(page, () => location.pathname === "/platform");
    let t = await text(page);
    check("platform: lists both companies", t.includes("Ardee Engineering") && t.includes("Demo Company"));
    await shot(page, "29-platform");

    const slug = `smoke-${randomBytes(3).toString("hex")}`;
    await page.type("input[name=name]", "Smoke Test Co");
    await page.type("input[name=slug]", slug);
    await page.type("input[name=unitName]", "Main plant");
    await page.type("input[name=adminName]", "Smoke Admin");
    await page.type("input[name=adminEmail]", "admin@smoke.example");
    await page.$$eval("input[name=features]", (cs) => cs.forEach((c) => (c.checked = ["employee-app", "leave"].includes(c.value))));
    await page.$$eval("form button.btn-primary", (bs) => bs.find((b) => b.textContent.includes("Create company")).click());
    await waitPath(page, () => location.pathname.startsWith("/platform/tenants/") || location.search.includes("err="));
    t = await text(page);
    check("platform: company created", t.includes("Company created") && t.includes(slug), page.url().includes("err=") ? decodeURIComponent(page.url()) : "");
    await shot(page, "30-platform-tenant");
    const tenantPage = page.url().split("?")[0];

    const base = `http://${slug}.localhost:3100`;
    const { ctx: c2, page: p2 } = await fresh();
    await loginHr(p2, base, "admin@smoke.example");
    let links = await p2.$$eval("a", (as) => as.map((a) => a.getAttribute("href")));
    check("new company: HR Admin signs in; Leave on, Payslips off", links.includes("/leave") && !links.includes("/payslips"));
    await go(p2, `${base}/settings/leave`);
    t = await text(p2);
    check("new company: starts with PL, CL and SL", ["PL", "CL", "SL"].every((c) => t.includes(c)));

    await page.$eval("button[aria-label='Payslips: on']", (b) => b.click());
    await waitPath(page, () => location.search.includes("ok=") || location.search.includes("err="));
    await go(p2, `${base}/`);
    links = await p2.$$eval("a", (as) => as.map((a) => a.getAttribute("href")));
    check("platform: switching Payslips on shows it to the company", links.includes("/payslips"));

    // Devices off for Ardee: its device is refused, then on again
    await go(page, `${ARDEE}/platform`);
    const ardeePage = await page.$$eval("a", (as) => as.find((a) => a.textContent.includes("Ardee Engineering"))?.getAttribute("href"));
    await go(page, ARDEE + ardeePage);
    t = await text(page);
    check("platform: lists the new switches", ["Reporting managers", "Comp-off", "On-duty requests", "Regularisation"].every((x) => t.includes(x)));
    await page.$eval("button[aria-label='Face devices: off']", (b) => b.click());
    await waitPath(page, () => location.search.includes("ok=") || location.search.includes("err="));
    const off = await fetch(`${ARDEE}/iclock/cdata?SN=AE-U2-FACE01&options=all`);
    check("platform: with Face devices off, the device is refused", off.status === 403, `status ${off.status}`);
    await page.$eval("button[aria-label='Face devices: on']", (b) => b.click());
    await waitPath(page, () => location.search.includes("ok=") || location.search.includes("err="));
    const on = await fetch(`${ARDEE}/iclock/cdata?SN=AE-U2-FACE01&options=all`);
    check("platform: Face devices on again, the device is taken", on.status === 200, `status ${on.status}`);

    // Suspend the test company: its HR can't sign in
    await go(page, tenantPage);
    await page.type("form input[name=reason]", "Smoke test company");
    await page.$$eval("form button.btn-danger", (bs) => bs.find((b) => /Suspend/.test(b.textContent)).click());
    await waitPath(page, () => location.search.includes("ok=") || location.search.includes("err="));
    await c2.close();
    const { ctx: c3, page: p3 } = await fresh();
    await go(p3, `${base}/login`);
    await p3.type("input[name=identifier]", "admin@smoke.example");
    await p3.click("form button.btn-primary");
    await waitPath(p3, () => location.search.includes("err=") || location.pathname === "/");
    check(
      "platform: a suspended company's HR can't sign in (no code)",
      new URL(p3.url()).pathname === "/login" && (await text(p3)).includes("suspended") && !(await p3.$("input[name=code]")),
    );
    await c3.close();
    await ctx.close();
  }

} catch (e) {
  check("smoke run finished without a crash", false, String(e?.stack ?? e).split("\n").slice(0, 3).join(" | "));
} finally {
  await browser.close();
}

console.log(results.join("\n"));
console.log(`\n${results.length - failures}/${results.length} passed. Screenshots: out/screens/`);
process.exit(failures ? 1 : 0);
