# ROQIT HRMS (simple): local prototype

A small attendance and HR app: one Next.js app with its own Postgres. It follows [simple-hrms-plan.md](../simple-hrms-plan.md). It is multi-tenant, and every feature is behind a per-tenant switch. Ardee Engineering is the first tenant.

**Local only, sample data only.** It doesn't touch the ROQIT repos, the dev database or AWS. All names are made up, and mobiles are `900000xxxx`.

## Run it

You need Docker Desktop. Node on Windows is blocked by Smart App Control, so everything runs in containers.

```bash
node tools/setup-env.mjs      # once: writes .env with random local secrets (never print or commit it)
docker compose up -d          # Postgres 18 + the app; migrates and seeds on first start
```

Sign-in is by one-time code only. `.env` holds `OTP_PEPPER`, which keys the hash of every code (`setup-env.mjs` adds it to an existing `.env` too). `compose.yml` passes it to the app with `OTP_DELIVERY` (default `console`: codes are written to the app log, for local dev only) and `HRMS_ENV`. The app refuses to start with `OTP_DELIVERY=console` when `HRMS_ENV=production` or `COOKIE_SECURE=1`; real email and SMS providers come before any deploy.

1. Open:
   - **http://127.0.0.1:3100**: HR (Ardee Engineering, every switch on);
   - **http://127.0.0.1:3100/m**: the employee phone app;
   - **http://demo.localhost:3100**: a second tenant, "Demo Company", with only the phone app on;
   - **http://127.0.0.1:3100/platform** (or http://admin.localhost:3100/platform): the ROQIT platform console.
2. Sign in with a code. `out/demo-logins.txt` lists who to sign in as (the platform email, HR emails and mobiles, employee mobiles); the seed writes it there and it is never printed. Enter the email or mobile, then the 6-digit code. In dev the code is in the app log: `docker logs roqit-hrms-app 2>&1 | grep otp-dev` shows one `[otp-dev] audience=… tenant=… channel=… to=…` line per code.

| To | Run |
|---|---|
| Follow the logs | `docker logs -f roqit-hrms-app` |
| Stop | `docker compose down` |
| Start again with fresh sample data | `docker exec roqit-hrms-app npm run db:reset` (also deletes stored files) |
| Unit tests (rules, switches, leave, requests, devices, geofence, SSO, scope, OTP sign-in) | `docker exec roqit-hrms-app npx vitest run` |
| Typecheck | `docker exec roqit-hrms-app npx tsc --noEmit` |
| End-to-end check in Chrome | `node tools/smoke.mjs`, from the host, with the stack up; screenshots go to `out/screens/`. It changes data: run `db:reset` afterwards. |
| New migration after changing `src/db/schema.ts` | `docker exec roqit-hrms-app npx drizzle-kit generate`, then restart |

The dev server (`HRMS_DEV=1 docker compose up -d`) polls for file changes, because Windows bind mounts send no file events. If a change doesn't show, run `docker restart roqit-hrms-app`.

## Tenants and switches

- **One client = one tenant.** The tenant comes from the host name: `<slug>.localhost` here, `<slug>.hrms.<domain>` later. Every query filters on `tenant_id`, and a session cookie is valid only for its own tenant.
- The host is read from `x-forwarded-host` first (`requestHost` in `src/lib/tenant-host.ts`). Next.js renders a form's redirect target through an internal request to `localhost`, so the plain `Host` header would name the wrong tenant there.
- **Switches work like ROQIT's entitlements** (`src/lib/features.ts`):
  - every switch is a dotted key with a default;
  - a tenant's `entitlements` row overrides the default, so a default-on switch can be turned off;
  - a key is on only if every level of its chain is on (`leave.requests` needs `leave`);
  - an unknown key is off;
  - a new tenant gets an explicit row for every switch.

Only ROQIT staff set switches, on the platform console. A tenant's HR Admin sees them read-only under Settings → Plan & features, and nothing in the tenant app can change them.

| Switch | Default | What it turns on |
|---|---|---|
| `employee-app` | on | Phone app sign-in |
| `employee-app.checkin` | off | Phone check-in with the site radius |
| `devices` | off | Face devices (ADMS push) |
| `overtime` | off | Overtime screen, report and Excel |
| `leave` | off | Leave types and balances (leave requests work without it: plain leave, no balance kept) |
| `leave.requests` | off | No longer changes anything: every company's employees ask for leave on the phone, and HR on the web. Kept so existing settings stay valid |
| `employee-app.on-duty` | off | On-duty requests from the phone |
| `employee-app.regularise` | off | Regularisation requests from the phone; the weekly limit is in Rules |
| `employee-app.punch-fix` | off | Missed-punch fix requests from the phone (a forgotten check-in or check-out, at the real time); the weekly limit is in Rules |
| `managers` | off | Reporting managers: requests go to the manager, the org chart, and the Team tab on the phone |
| `comp-off` | off | Comp-off claims for a worked off day, and a comp-off balance |
| `documents` | off | Employee documents |
| `documents.employee-view` | off | Employees see their own documents on the phone |
| `payslips` | off | Payslip upload, and payslips on the phone |
| `sso` | off | Sign-in from the ROQIT header button |

Ardee has all of these on. The demo tenant has none of the four new ones (`employee-app.on-duty`, `employee-app.regularise`, `managers`, `comp-off`).

- **Categories** (per tenant, Settings → Categories) decide what each group of employees gets: OT, payslips, documents, leave. On the phone an employee sees a feature only when the switch **and** their category allow it. Leave *requests* are open to every category; leave *balances* follow the category (others ask for plain leave, with no type and no balance kept).
- **Rules** (per tenant, Settings → Rules): when OT starts and its step, the month the leave year starts, how many days a week an employee may regularise (1 to 7, default 1), how many missed punches a week they may ask to fix (1 to 7, default 2, shown with `employee-app.punch-fix` on), and the grace for late and early marks (0 to 120 minutes, default 10).
- **Platform console** (`/platform`, ROQIT staff only): create a company with its first unit and HR Admin, set any switch On, Off or Default, add an HR Admin, and suspend a company. It answers only on a host that isn't a tenant's (`admin.localhost`, `admin.hrms.<domain>`, or a bare address such as `127.0.0.1`). It has its own cookie, `hrms_platform`.

## What's in it

**HR screens.**
- **Today:** counts, missing punches, who isn't in yet, and last month's state per unit.
- **Employees:** list, form, Excel import (all or nothing). The employee page shows details, who they report to and their team, leave balances (with an opening-balance form for HR Admins), documents, payslips and the history. The reporting manager is set on the form, or in the import's optional "Reporting manager ID" column.
- **Attendance:** one unit and one day. The day page fixes a day: add or remove a punch, with a reason, or add Leave (PL, CL, SL …), Comp-Off or On-Duty. It also shows the day's requests and a regularised day.
- **Month register:** employee × day grid. Unit HR verifies; HR Admin locks or reopens, with a reason. Excel export. A regularised day shows RG.
- **Overtime** (switch): categories that earn OT. Excel export.
- **Leave** (switch): balances per employee, with a comp-off balance column when `comp-off` is on.
- **Requests**: one inbox for leave, comp-off, on-duty, regularisation and missed-punch fixes, with a tab for each. Each request shows who it waits for (the manager or HR) and is flagged after 48 hours. HR can approve or reject any request in its units, for example when the manager is away. "Recently decided" shows who decided each one. "Apply leave for someone" (also on the employee page) enters leave for an employee in your units with the phone's checks; it is approved at once. Your own request shows "Your request": another HR user or your manager decides it. An HR user linked to their own employee record (Settings → HR users) can't decide, enter or remove their own leave, punches or opening balance.
- **Org chart** (`managers`): the reporting tree per unit, with counts, and the people who have no reporting manager yet.
- **Payslips** (switch): bulk upload of PDFs named by Employee ID, the list of who is still missing, and what was uploaded.
- **Settings** (HR Admin): units and shifts, holidays, HR users, categories, leave types, document types, face devices, rules, and the switches the tenant may set.

**Employee phone app** (`/m`, installable with "Add to Home Screen"):
- Bottom bar: Home, Attendance, Requests, Team (managers only) and Me. Leave, payslips, documents and holidays open from the Home tiles only, so nothing is in two places.
- Home: today's card: a work timer (time worked across today's check-in/check-out pairs against the shift, e.g. "7h 42m of 8h 30m", and the time left, the extra or today's OT), the check-in and check-out counts, breaks, every punch as an In/Out chip with its source (Device, Phone, Manual, Web), and late / left-early marks; then the check-in button (or the face-device note), the requests waiting for a manager, and tiles for the month, OT, leave balance, payslips, documents and the next holiday.
- My attendance: the month, and each day's punches. A day with a missed punch-out, or one that is 30+ minutes short, offers "Regularise this day". With `employee-app.punch-fix`, a day also offers "Fix a missed punch", and the Home card shows "Missed a punch? Fix it" when a day in the last week is missing a punch (or today has none after the shift start).
- Requests: who approves my requests, new requests (leave, take a comp-off, claim a comp-off, on-duty, regularise, fix a missed punch), and my requests with their status and who decided (cancel while waiting).
- Team (managers): requests waiting for me (approve or reject), my team today with a call button, and what I decided.
- Leave: balance per type and the comp-off balance, with buttons to new requests.
- Me: profile, who I report to (with a call button), my reporting line and team, and sign-out.

**Sign-in:**
Everyone signs in with a 6-digit code (`src/lib/otp.ts`, `src/lib/ops-otp.ts`). A code lasts 5 minutes and allows 5 tries; a new one can be asked for after 60 seconds, and at most 5 per email or mobile in 15 minutes. Only a hash of the code is stored. An unknown email or mobile gets the same "We sent a code" step as a real one, but no code is sent.
- **HR** (`/login`): work email or mobile; the code goes by email or SMS. An HR user linked to an employee record asks for their own leave and checks in on the phone app (`/m`), signed in with that employee's mobile, like any employee (needs `employee-app`). The HR web app is for managing others.
- **Employees** (`/m/login`, needs `employee-app`): the mobile HR has on record; the code goes by SMS. With no usable mobile they can't sign in, so the employee page and the Employees list ("Missing mobile") point that out.
- **ROQIT staff** (`/platform/login`): email; each sign-in goes to `platform_audit`.
- In dev (`OTP_DELIVERY=console`) no email or SMS is sent: read the code from `docker logs roqit-hrms-app` (the `[otp-dev]` lines).
- **ROQIT header button** (`sso` switch, off by default): HR can also open HRMS through `GET /api/sso?token=…`. The token lasts 60 seconds, is used once, and is checked for the tenant.
- A suspended tenant can't sign in at all.

## The rules

**Attendance** (`src/lib/rules.ts`):
1. **In and out, in pairs:** punches come from a face device (`device`), the phone (`phone`), HR's manual add (`manual`), or `web` (only from the earlier HR web check-in, which is no longer offered). Phone and web punches are geofenced and need no audit row: the punch keeps its location and accuracy. A second punch within 2 minutes is a double read and is ignored. The remaining punches are labelled In, Out, In, Out … by order, and worked time is the sum of the In→Out pairs, so breaks don't count. The day's in is its first punch and its out is the last Out. An odd count today means "still in"; an odd count on a past day is a missing punch, and its open In counts for nothing. Locked months keep the values they were frozen with until they are reopened.
2. **Status, checked in this order:**
   1. An approved Leave, Comp-Off or On-Duty entry: that status. A leave day shows its code (CL, PL …).
   2. An approved regularisation: Present (RG), with worked hours equal to the shift's hours and no OT.
   3. Any punch: Present. On a weekly off or holiday this is "worked on off day".
   4. Weekly off or holiday: Off (WO / H).
   5. Otherwise: Absent.
3. **Missing punch:** an odd number of punches on a past day (for example one punch, or a check-in after lunch with no check-out). It still counts as Present, but the month can't be verified until it is fixed.
4. **Late and early:** late = in − shift start, and early = shift end − out, marked only past the tenant's grace (default 10 minutes); once marked, the minutes count from the shift edge (a 09:11 in on a 09:00 shift with 10 minutes' grace is 11 minutes late). An employee with no shift is measured against 09:00–17:30. Not measured on leave, comp-off, on-duty, regularised, off-day-work or night-shift (crossing midnight) days. A missing punch gets late only; today, early waits until the shift is over and nobody is still in.
5. **OT:** for categories that earn OT, worked minus shift minutes, counted from the tenant's minimum (default 30 minutes) in its steps (default 30). A day with a missing punch gives no OT.
6. **Months:**
   - Changes are allowed only while the month is open.
   - Verifying needs the month to be over and to have no missing punches.
   - Locking freezes the month into `attendance_days` (late and early included), and is refused while missing punches remain.
   - Reopening needs a reason.

**Leave balances** (`src/lib/leave.ts`), per employee, leave type and leave year:
- **opening** = HR's opening balance for that year, else the carry-forward from last year, up to the type's maximum;
- **credited:**
  - yearly types get the full year at the start, or a part of it, in half days, if the employee joined during the year;
  - monthly types get a twelfth for each month started, up to today;
- **taken** = approved leave, counting working days only (weekly offs and holidays inside a leave don't count);
- **pending** = phone requests waiting for a decision;
- **balance** = opening + credited − taken, and **available** = balance − pending;
- a type with 0 days a year keeps no balance and is never refused;
- one leave can't cross the start of a new leave year, and a request or approval that doesn't fit the available days is refused.

New tenants start with PL 15 days a year (monthly, carry up to 30), CL 7 and SL 7 (yearly) for the Regular category. These are sample values to confirm with each client.

**Requests and approvals** (`src/lib/requests.ts`):
- **Who approves:** the employee's reporting manager at the time of the decision, if `managers` is on and the manager is active; otherwise HR. HR is the super user: an HR Admin, or a Unit HR for its unit, can decide any request. The decision stores who made it.
- **Window:** a request can go back 30 days, and only into open months.
- **Regularisation:** for a working day with an in-punch where the punch-out is missing, or the day is 30 or more minutes short of the shift (today counts while still in). Each employee may regularise the number of days a week set in Rules (default 1), Monday to Sunday, counting approved and waiting requests. Once approved, the day is Present with the shift's hours, no OT, and RG in the register.
- **Missed-punch fix** (`employee-app.punch-fix`): the employee gives the day, the real time of a forgotten check-in or check-out, and a reason. It works on absent and off days too, but not on a Leave, Comp-Off, On-Duty or regularised day, nor within 2 minutes of an existing punch. Each employee may ask for the number set in Rules (default 2) a week, Monday to Sunday. Nothing changes while it waits; an approved fix adds a manual punch at the given time (noted "Missed punch fixed: <reason>"), so worked hours, late, early and OT come from it. Whether it is an In or an Out follows from its position among the day's punches.
- **Comp-off** (`comp-off`, categories with leave only; OT categories get OT instead): a claim earns 1 day for a weekly off or holiday worked with an in and an out punch. **balance** = approved claims − comp-off days taken, and **available** = balance − waiting requests. A comp-off that doesn't fit the available days is refused. Comp-off days don't expire yet.

**Files** (`src/lib/storage.ts`): PDF, JPG or PNG up to 5 MB, checked by the file's first bytes. Files are stored under `STORAGE_DIR` (a Docker volume; a private, encrypted S3 bucket on AWS) and only go out through `/api/files/…`, which checks the tenant, the switch, the unit and, for employees, that the file is their own.

**Face devices** (`src/lib/devices.ts`): ADMS cloud push (eSSL / ZKTeco and similar). Settings → Face devices links each serial to a unit; the Employee ID is the PIN enrolled on the device. A punch is taken only from a registered, active device of a tenant with `devices` on, for an active employee, in an open month. A resent log is stored once. Everything refused is listed in Settings → Face devices. The vendor must still confirm the protocol.

Every change goes to `audit_log`, with who did it (HR user, employee, ROQIT staff or device).

## How it is built
- **Look:** Inter Variable font and `lucide-react` icons. The tokens (colours, radius, shadows) and the shared classes (`.btn`, `.input`, `.card`, `.table`, `.chip`) are in `src/app/globals.css`. The shared pieces (`PageHeader`, `Card`, `Kpi`, `Avatar`, `Person`, `Badge`, `Facts`) are in `src/components/ui.tsx`, the menus (`SideNav`, `TabNav`, `PhoneNav`) in `src/components/nav.tsx`.

| Path | What |
|---|---|
| `src/db/schema.ts` | 24 tables (including `otp_codes` and `platform_audit`), each tenant table with `tenant_id`. Migrations in `drizzle/`. |
| `src/lib/features.ts`, `tenant-settings.ts` | Switches and per-tenant rules |
| `src/lib/rules.ts` | The attendance rules: pure functions, unit-tested |
| `src/lib/attendance.ts` | Builds the employee × day sheet: live for open months, frozen for locked ones |
| `src/lib/leave.ts` | Leave years, credits, carry-forward and balances |
| `src/lib/months.ts` | Verify, lock and reopen |
| `src/lib/requests.ts` | Phone requests: who may ask, who approves, the weekly regularisation limit, eligible days |
| `src/lib/people.ts`, `src/lib/compoff.ts` | Reporting lines and the org tree (no cycles); comp-off balances |
| `src/lib/ops-*.ts` | Every write, with switch, unit and month checks plus an audit row |
| `src/lib/devices.ts`, `src/app/iclock/*` | Face-device push |
| `src/lib/storage.ts`, `src/app/api/files/*` | Stored files and their downloads |
| `src/lib/platform.ts`, `src/app/platform/*` | ROQIT platform console: tenants and switches |
| `src/lib/scope.ts` | Who may see which unit. HR Admin sees all units; Unit HR sees one. |
| `src/lib/session.ts` | Signed cookies (`hrms_hr`, `hrms_emp`, `hrms_platform`, and the short-lived `hrms_otp_hr`, `hrms_otp_emp`, `hrms_otp_platform` "code sent" cookies), the tenant's switches, settings and categories |
| `src/app/(hr)/…`, `src/app/m/…` | The screens |
| `src/app/api/sso`, `src/app/api/export/*` | SSO entry, Excel downloads |
