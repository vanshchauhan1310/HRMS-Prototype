# HRMS-Prototype: prompt log

Every user prompt about HRMS work, word for word, with req-interpreter's interpretation. Append-only, newest at the bottom. When two prompts disagree, the latest one wins.

## P-001 (2026-12-15)

> https://github.com/vanshchauhan1310/HRMS-Prototype.git
> do one thing use this repo insead of making

Answer to the follow-up question "How should we use it?":

> Switch to it, add OTP

**Interpretation** (logged by the main session)

- **Intent:** Make HRMS-Prototype the main HRMS codebase, instead of continuing to build `roqit-hrms` (Fastify + Next.js monorepo). Keep the earlier decision that sign-in is OTP only, so the first work here replaces the prototype's password sign-in (HR email + password, employee ID + password, platform console password) with OTP by email or SMS.
- **Type:** reversal of an earlier direction (the separate `roqit-hrms` repo), plus a change to this repo's sign-in.
- **Touches:** `src/app/actions/auth.ts`, `src/app/login/page.tsx`, `src/app/m/login/page.tsx`, `src/app/platform/login/page.tsx`, `src/lib/password.ts`, `src/lib/session.ts`, the `password_hash` columns in `src/db/schema.ts` (users, employees, platform staff), the HR "phone password" / "reset password" screens, and the seed's `out/demo-logins.txt`.
- **Related:**
  - The `roqit-hrms` decisions carried over: D5 (OTP only, no passwords), D6 (no Keycloak), and D1 (TypeScript, which this repo already is).
  - `roqit-hrms`'s leave REQ-001 to REQ-010 are **parked**. This repo already has leave types, balances, phone leave requests and a manager → HR approval inbox.
- **Ambiguities:**
  1. *Roqit SSO button (`sso` switch, `/api/sso`).* `roqit-hrms` D4 said no SSO hand-over from Roqit for now. The user only asked for OTP. ASSUMED: leave the SSO code as is (the switch is off by default) and raise it as a question.
  2. *Who gets OTP.* ASSUMED: all three sign-ins. HR users by work email or mobile, employees by their mobile on record, and platform (ROQIT) staff by email.
  3. *Delivery.* ASSUMED: same as Roqit. Email or SMS, and with no provider configured in dev, the code is written to the app log.
  4. *Ports.* This repo uses 127.0.0.1:5442 (Postgres) and 3100 (app), the same as the running `roqit-hrms` dev stack. Both can't run at once. To be settled with the user before running it.

## P-002 (2026-12-15)

Answers to two follow-up questions:

> Ports: "Stop roqit-hrms, use its ports"
> Roqit SSO: "Keep it, switched off"

**Interpretation** (logged by the main session)

- **Intent:**
  1. Run this repo on its own ports (5442 / 3100). Before starting it, stop the `roqit-hrms` dev stack, keeping its data. No compose or port changes.
  2. Keep the Roqit SSO route, button and `sso` switch as they are, off by default. OTP is the only active sign-in. SSO is not removed.
- **Type:** confirms P-001 #1 and settles P-001 #4. Ops decision only; no new feature.
- **Related:** P-001 #1 (now confirmed) and #4 (settled). No REQ should remove or change SSO.

## P-003 (2026-12-15)

Answers to four questions about the OTP REQs (REQ-001 to REQ-005):

> OTP limits: "Keep these"
> No mobile: "Reminder + list"
> Providers: "Later, before deploy"
> Audit: "New platform_audit table"

**Interpretation** (logged by the main session)

- **Intent:**
  1. Confirm the OTP numbers: 6 digits, 5 minutes, 5 tries, 60 s resend, 5 codes per 15 minutes.
  2. Employees with no mobile get a reminder on the employee page **and** a "Missing mobile" filter on the HR Employees list.
  3. Build with the dev log fallback now. Real email and SMS providers come in a separate REQ before deploy, e.g. Resend or SES for email and MSG91 for SMS, like Roqit.
  4. Confirm the separate `platform_audit` table for ROQIT-staff logins.
- **Type:** confirms gatherer defaults (1, 4); adds a small feature (2); records a deferred requirement (3).
- **Related:** REQ-001 (constants, delivery), REQ-003 (no-mobile reminder and list), REQ-004 (`platform_audit`), and a new provider REQ, which stays `draft` until providers are chosen.

## P-004 (2026-12-15)

_(P-005 below answers this entry's questions.)_

> add the aplly leave for all and give admin acess to define roles and update treede based on those roles based on that

**Interpretation** (req-interpreter)

- **Intent:** Two features.
  1. **"Apply leave for all":** anyone who works for the tenant can apply for leave, not only phone-app employees whose category has leave on.
  2. **"Define roles, update the tree":** an HR Admin can create the tenant's own roles (job roles such as Plant Head → Supervisor → Operator, each reporting to a parent role), assign them to employees, and have the org chart and the approval chain follow those roles.
- **Type:** two new features. (a) widens an existing rule (`requestRights`); (b) changes how the `managers` hierarchy is built. No earlier REQ in this repo covers either, and neither touches OTP sign-in.

### What the code does today (checked)

**(a) Who can apply for leave**
- Only employees apply, and only on the phone: `/m/requests/new` → `submitRequest` in `src/lib/requests.ts`.
- `requestRights(f, category)` allows leave only when all of these hold: `leave.requests` is on, `leave` is on, and the employee's category has `leave = true`.
- Default categories come from `provisionDefaults` in `src/lib/platform.ts`. Only **Regular** has leave. **Contractual** and **OT** have none, so they can't ask for leave on the phone at all. `checkKind` already supports plain leave with no leave type; `requestRights` blocks it before it gets there.
- The phone app itself needs `employee-app`. The demo tenant has only `employee-app` on, so nobody there can apply. Ardee has every switch on.
- **HR users are not employees.** The `users` table (email, name, role, unit_id, mobile) has no link to `employees`, so an HR Admin or Unit HR has no leave balance and can't apply.
- **On someone's behalf:** HR can already enter leave for an employee, but only on the attendance day page (`/attendance/day`, `addEntryAction` → `addEntry` in `src/lib/ops-attendance.ts`). That entry is approved at once (`source: "hr"`), skips the request flow, and is buried in a one-unit, one-day screen. There is no "apply leave" form in the HR web app, and no way for HR users to apply for themselves.

**(b) Roles and the hierarchy**
- **Access roles** are a fixed enum, `hr_role` = `hr_admin` | `unit_hr` (`src/db/schema.ts`, `src/lib/scope.ts`). HR Admin sees all units; Unit HR sees one. Checks are `assertAdmin` and `allowedUnitIds`, spread over `ops-settings.ts`, `ops-config.ts`, `actions/hr.ts`, the `(hr)` layout and `session.ts`. There is no permission table and no custom role.
- **The hierarchy** is per person: `employees.manager_id` points at another employee (`src/lib/people.ts`: `assertManager` blocks loops, `buildOrgTree`, `reportingChain`). It is set on the employee form or the import's "Reporting manager ID" column. `/people` draws the tree per unit behind the `managers` switch.
- `employees.designation` is free text, shown on cards only. It plays no part in the tree.
- **Approvals** (`src/lib/requests.ts`, `activeManagerOf`): the employee's active reporting manager when `managers` is on, else HR. HR (HR Admin anywhere, Unit HR in its unit) can decide anything. There is one approval step, not a chain.
- **Switches** are set only by ROQIT staff on the platform console (`setFeatureForTenant` in `src/lib/platform.ts`). Tenant HR sees them read-only.

**Frappe HR, for reference** (`../reference/hrms`)
- Every user who works there is also an Employee (`Employee.user_id`), so HR staff apply for leave like anyone else.
- The hierarchy is per person (`Employee.reports_to`). Leave approvers come from the employee's `leave_approver`, else the Department's approver list (`department_approver`).
- `Designation` is a flat list with no parent. Access roles (Employee, Leave Approver, HR User, HR Manager) are Frappe system roles with per-doctype permissions, which an admin can add to.
- So Frappe keeps **job title**, **reporting line** and **access role** as three separate things, and builds no tree from roles.

### Touches
- **(a)**
  - `src/lib/requests.ts` (`requestRights`, `submitRequest`).
  - `src/app/m/requests/new/page.tsx`, `src/app/m/leave/page.tsx`.
  - `src/lib/leave.ts` (`leaveTypesForEmployee`, balances), `src/lib/compoff.ts` (`compOffTracked` uses the same category flag).
  - `categories.leave` and `leave_types.category_ids` in `src/db/schema.ts`; Settings → Categories and Leave types.
  - An HR web "apply leave" form is **new**, e.g. on the employee page or in the Requests inbox, reusing `addEntry` / `submitRequest`.
  - If HR users must apply for themselves, a `users.employee_id` link is **new**.
  - Switches: `leave`, `leave.requests`, `employee-app`.
- **(b)**
  - A roles table is **new** (e.g. `roles`: tenant, name, parent role, sort), plus `employees.role_id` (**new**), alongside or replacing free-text `designation`.
  - A Settings → Roles screen is **new** (HR Admin only, `assertAdmin`), with actions in `src/app/actions/hr.ts` and a new `src/lib/ops-roles.ts`.
  - `src/lib/people.ts` (`buildOrgTree`, `activeManagerOf`, `reportingChain`), `src/app/(hr)/people/page.tsx`, the employee form and import (`src/lib/ops-employees.ts`).
  - `src/lib/requests.ts` (who approves). The `managers` switch, or possibly a new child switch.
  - If (b) means access roles (RBAC): `hr_role` enum, `src/lib/scope.ts`, `src/lib/hrctx.ts`, `src/lib/session.ts`, `src/app/(hr)/settings/users/page.tsx`, `src/lib/ops-settings.ts` (`saveUser`), and a new permissions model.

### Related
- No existing REQ covers leave scope or roles. REQ-001 to REQ-006 are OTP only.
- **Order:**
  - REQ-004 is being coded now and REQ-005 is `ready`.
  - REQ-005 edits `src/app/(hr)/settings/users/page.tsx`, `src/lib/ops-settings.ts`, `src/lib/platform.ts`, `src/db/schema.ts` (migration `0005`), `src/db/seed.ts`, `README.md` and `tools/smoke.mjs`. All of these are files (b) would touch, so P-004 work should be built after REQ-005, with migrations from `0006`.
  - REQ-002 signs HR users in by the `users` row and stores its `role` in the `hrms_hr` cookie. Replacing `hr_role` with custom roles would reopen REQ-002's session code. That is one more reason to read "define roles" as job roles, not access roles (ambiguity 4).
  - If HR users become employees too (ambiguity 2), the same person would sign in at `/login` with their work email or mobile **and** at `/m/login` with their employee mobile (REQ-003). These are separate tables, so this is allowed, but the gatherer should state it.
- **Earlier decisions:**
  - Contradicts none. It extends the README rules "categories decide what each group gets: … leave" and "Who approves: the employee's reporting manager … otherwise HR".
  - Switches stay ROQIT-only: "admin access" here means the tenant's HR Admin managing roles inside the tenant app, not turning switches on. Nothing here needs passwords, Keycloak or Python.
- `roqit-hrms` leave REQ-001 to REQ-010 stay parked (P-001).

### Ambiguities
1. **What "for all" means.** ASSUMED: every active employee can apply for leave on the phone whatever their category. A category with no leave types (Contractual, OT) gets plain leave without pay, with no balance kept, as `checkKind` already allows. Categories with leave types keep their balance checks. The `leave` / `leave.requests` switches still apply: a tenant with them off (e.g. demo) stays off, because only ROQIT sets switches.
2. **HR staff applying for themselves.** ASSUMED: yes, by linking an HR user to their employee record (optional `users.employee_id`). They then apply like any employee, and their requests go to their reporting manager or to another HR user. Nobody may approve their own request. An HR user with no employee record can't apply.
3. **Applying from the web, and on behalf.** ASSUMED: add an "Apply leave" form in the HR web app, on the employee page and in the Requests inbox. With it, HR enters leave for any employee in its units with the same checks as the phone (balance, window, open month), recorded as `source: "hr"` and approved at once, as `addEntry` does today. The day-page form stays.
4. **What "define roles" means.** ASSUMED: tenant-defined **job roles / designations** in a hierarchy, not access permissions (RBAC). The HR Admin creates roles in Settings → Roles (name, parent role), assigns one per employee, and the role replaces the free-text designation. HR Admin / Unit HR access stays as it is. RBAC is far larger: it reopens every `assertAdmin` check and REQ-002's session. The prompt is about the tree, not about who may open which screen.
5. **What "update tree based on those roles" means.** ASSUMED: roles suggest the tree; they don't replace per-person managers.
   - When an employee's role is set or changed, their reporting manager defaults to the active holder of the parent role in the same unit. If there is exactly one, it is filled in; if there are several or none, HR picks.
   - HR can still override a reporting manager, and `/people` and approvals keep reading `manager_id`.
   - Deriving the tree purely from roles breaks when a role has several holders (whom does an Operator report to when there are three Supervisors?). Frappe also keeps `reports_to` per person.
   - The org chart can also group or label nodes by role.
6. **Re-parenting a role.** ASSUMED: changing a role's parent shows the employees it would affect and asks HR to confirm before updating their reporting managers. Loops are blocked at role level as `wouldCycle` does for people.
7. **Approval chain.** ASSUMED: still one step (manager, else HR), now with the manager coming from the role tree. Multi-level approval is not asked for.
8. **Switch.** ASSUMED: roles sit under the existing `managers` switch, with no new switch. "Apply leave for all" needs no new switch.

### Questions that most change what gets built
1. "Define roles": job roles in a reporting hierarchy (recommended), or access roles with permissions that replace HR Admin / Unit HR (RBAC)?
2. "Update the tree": roles fill in each person's reporting manager, which HR can still override (recommended), or the tree is built from roles alone, with no per-person manager?
3. "Leave for all": every employee category may apply, with plain unpaid leave where no leave type applies (recommended)? And should HR / admin staff be linked to an employee record so they can apply too?
4. Should HR also get an "Apply leave on behalf" form in the web app (recommended: yes, approved at once with the same balance checks), or should leave stay phone-only?

## P-005 (2026-12-15)

Answers to the four P-004 questions:

> Role type: "Job roles in a hierarchy"
> Tree: "Suggest, HR can change"
> Who applies: "All employee categories", "HR staff too", "Every tenant, ignoring switches"
> HR form: "Yes"

**Interpretation** (logged by the main session)

- **Intent:**
  1. **Job roles.** HR Admin defines job roles in a hierarchy in a new Settings → Roles screen. Each role has a parent role, and each employee gets one role, which replaces the free-text designation. HR Admin / Unit HR access stays unchanged; this is not permission roles.
  2. **Tree.** When an employee is given a role, their reporting manager is pre-filled from whoever holds the parent role in the same unit, if exactly one person does. HR can override it. The org chart and approvals stay per person, with one approval step as today.
  3. **Who applies.**
     - Every active employee can apply for leave, whatever their category. Contractual and OT staff get plain leave with no balance kept.
     - HR users can be linked to their employee record so they can apply for themselves, and nobody approves their own request.
     - **Applying for leave is no longer gated by the tenant's leave switches.** It works in every tenant, including Demo Company, even where ROQIT hasn't turned on `leave` / `leave.requests`. The user chose this explicitly, over the recommendation to keep the switch gating.
  4. **HR web form.** HR gets an "Apply leave" form in the web app, on the employee page and in the Requests inbox, including on someone's behalf. It runs the same checks as the phone (balance, 30-day window, open month) and is approved at once.
- **Type:** confirms P-004 #1, #2 and #4. Widens P-004 #3, and that change goes against the README rule that switches decide what a tenant gets.
- **Open points for the gatherer to settle and record:**
  - What "ignoring switches" covers: leave *requests* only, or balances and the Leave screens too.
  - Whether employees in a tenant without `employee-app` (the phone app) still apply only through HR's web form.
  - What happens to the `leave.requests` switch: removed, or kept with no effect on applying.
- **Build order:** after the OTP work (REQ-004, REQ-005). Migrations start at 0006.

## P-006 (2026-12-15)

> and what about emplyee in out time in a perticular day hour ?

Answers to the follow-up questions:

> In/out views: "Who was in at an hour", "One employee over a range", "Late / early vs shift", "In/out in Excel export"
> Grace: "Per-tenant setting, default 10 min"
> Breaks: "Keep first-to-last"

**Interpretation** (logged by the main session, after a read-only check of the code)

- **Intent:** HR should be able to see employees' in and out times by day and by hour. Today the app stores every punch (`punches.at`, source device, phone or manual). `computeDay()` in `src/lib/rules.ts` takes in = first punch, out = last punch and worked = out − in. HR sees in, out and worked for one unit on one day (`src/app/(hr)/attendance/page.tsx`), and every punch for one employee on one day (`attendance/day/page.tsx`). Add:
  1. **Who was in at a given hour.** Pick a unit, a date and a time, see who was on site, with a 24-hour headcount strip for the day, plus an "Inside now" KPI on Today.
  2. **One employee over a date range.** A table on the employee page with each day's in, out, worked, late, early, OT and punch times.
  3. **Late arrival and early leaving against the employee's shift** (`shifts.startMin` / `endMin`). Grace is a per-tenant setting in Settings → Rules, default 10 minutes. Shown on the day sheet (with filters), the day page, the register and the phone.
  4. **In and out times in the register's Excel export**, as a new "In-Out" sheet.
- **Type:** new feature.
- **Decisions:** worked hours stay first punch to last punch, with no break pairing. Out of scope: night shifts that cross midnight (punches are grouped by India calendar day), and reading the device's in/out direction flag.
- **Touches:** `src/lib/rules.ts`, `src/lib/attendance.ts`, `src/lib/tenant-settings.ts`, `src/lib/months.ts` (frozen `attendance_days` needs `late_min` and `early_min`), `src/lib/excel.ts`, the HR attendance, Today, register and employee pages, Settings → Rules, and the phone attendance pages.
- **Build order:** after REQ-005 and REQ-007 to REQ-011. Migrations use the next free number after theirs.

## P-007 (2026-12-15)

Answers to the gatherer's three questions on REQ-007 to REQ-011:

> Leave off: "Plain leave, no balance"
> Re-parent: "Nothing changes"
> Roles switch: "Every company"

**Interpretation** (logged by the main session): the user confirmed all three gatherer defaults.
1. Where `leave` is off, staff apply for plain leave with no type and no balance.
2. Changing a role's parent changes no one's existing manager; it only affects future suggestions.
3. Settings → Roles is available in every company; only the manager suggestion needs `managers`.

Type: confirmation. The REQ-007 to REQ-011 entries should mark these "(confirmed, P-007)".

## P-008 (2026-12-15)

Answers to two questions on REQ-012 (late and early):

> Late count: "Late 11 min"
> No shift: "Default 09:00–17:30"

**Interpretation** (logged by the main session)

1. **Late count changes.** Grace only decides *whether* someone is marked. Once past grace, minutes count from the shift edge:
   - late = in − shift start, when in > shift start + grace;
   - early = shift end − out, when out < shift end − grace.

   Example: a 09:00 shift with 10 minutes' grace and a punch at 09:11 shows as late 11 minutes. This changes REQ-012 #2 and #3, which counted from the end of grace.
2. **No shift.** Employees without a shift are measured against 09:00–17:30. This confirms the gatherer default.

Type: change to REQ-012, plus a confirmation.

## P-009 (2026-12-15)

Answers to the REQ-007 to REQ-011 verifier's two questions:

> No phone app: "HR applies for them"
> Self-edits: "Yes, block those too"

**Interpretation** (logged by the main session)

1. In tenants without `employee-app`, employees don't get a self-service way to apply. HR applies for them through the web form (REQ-011). This confirms the default.
2. A linked HR user can't set their own opening balance or add or remove manual punches on their own record. This is added to REQ-010 as #13.

Type: confirmation (1), change to REQ-010 (2).

## P-010 (2026-12-15)

> Drop column: "Yes, apply it locally"
> Reseed: "No, keep current data"

**Interpretation** (logged by the main session)

- The user approved applying `drizzle/0005_drop_password_hash.sql` to the **local** prototype DB only. The main session applied it with `docker exec roqit-hrms-app npm run db:migrate`.
  - No `password_hash` column remains, and the journal holds 6 migrations.
  - `/login` still returns 200.
  - Any shared or real database still needs its own OK.
- No `db:reset`. The seed output stays as the idempotent backfills left it.
- Also logged: missing-punch days keep their late mark (verifier default in REQ-012). The user didn't object when it was raised.

## P-011 (2026-12-16)

> we neet to do some updated  like have leveve applingin module for all types of employee hr even the admin with the if have then ok other wise have it then also back button looping where we can go on lasr page from each page inted of hovering from one tab to another and self check button long eith the limeline count and bas and cekin cheout count and hourfixes  and remember to have the best time complexithand space complexity

Answers to the follow-up questions:

> "hourfixes" on the self check-in card: all of them. Hours worked today (total between ins and outs, plus a timeline of today's punches and in/out counts); worked vs shift hours (e.g. 7h 42m of 9h, with late / early flags and overtime); and a way to fix missing punches (the employee requests a correction when they forgot to check in or out).
> Back button: "Previous page". It goes to the page you actually came from (browser history); if the page was opened directly, it falls back to the parent page.
> Codebase: this work belongs in HRMS-Prototype, not roqit-hrms.

**Interpretation** (req-interpreter)

- **Intent:** Four things.
  1. **Leave for everyone, HR and admins included** ("if have then ok other wise have it"): make sure every kind of employee, and HR users up to the HR Admin, can apply for leave. Keep it where it already exists; add it where it doesn't.
  2. **A Back button on every page** that returns to the page the user actually came from (browser history), falling back to the parent page when the page was opened directly, so users don't have to go back through the sidebar or tabs. "looping" is read as "step back through the pages visited", not a loop.
  3. **A richer self check-in card** ("self check button long eith the limeline count and bas and cekin cheout count and hourfixes"): next to the Check in / Check out button, show today's punch timeline, how many check-ins and check-outs, hours worked today, worked vs shift (e.g. 7h 42m of 9h) with late / early flags and overtime, and a way to ask for a fix when a punch was missed.
  4. **Performance:** the new work should use as little time and memory as it can ("best time complexity and space complexity").
- **Type:** (1) is mostly already specified. It confirms REQ-009, REQ-010 and REQ-011 (all `ready`, not built yet) and may widen REQ-010 (ambiguity 1). (2), (3) and the missing-punch fix are new features. (4) is a non-functional rule for the new REQs. Nothing here touches OTP sign-in, Keycloak or Python.

### What the code does today (checked)

**(1) Leave**
- Not built yet. `requestRights` in `src/lib/requests.ts` still gates leave on `leave.requests` + `leave` + the category. There is no `/my-leave` page, no `users.employee_id` link and no HR "Apply leave" form. REQ-009 (every category, every tenant), REQ-010 (linked HR users, HR Admin included, apply for themselves) and REQ-011 (HR applies on someone's behalf) specify exactly these.
- The remaining gap: REQ-010 lets an HR user apply only once they are linked to an employee record. An HR user with no record can't (P-004 #2, REQ-010 out of scope).

**(2) Back navigation**
- Phone: `PhoneHeader` (`src/components/phone.tsx`) shows a "Back" link, but it goes to a **fixed** `back` href per page (e.g. `/m`, `/m/requests`, `/m/attendance?month=…`), not to where the user came from. The phone home has none.
- HR web: there is no generic back. `PageHeader` (`src/components/ui.tsx`) has no back control. There are only one-off links, such as "Back to the day list" on `src/app/(hr)/attendance/day/page.tsx` (and REQ-014's planned "Back to <name>"). The `back` hidden inputs on the day page, register and requests pages are redirect targets after a form post, not navigation.
- Platform console (`src/app/platform/(console)`): no back either.

**(3) Self check-in card (phone home, `src/app/m/page.tsx`)**
- Already there:
  - `WorkTimer` (`src/components/client.tsx`) with a ring of worked vs shift and the lines "Working now · Xh left in your shift", "Shift done · Xh extra" and "Xh short of your shift".
  - In = first punch, Out = last punch, and today's status pill.
  - `CheckInButton` ("Check in" / "Check out"), shown only when `can.checkin` is true (the `employee-app.checkin` switch plus `employees.phone_checkin`). Device staff see the card without the button.
- `todaysPunches` (`src/lib/phone.ts`) already loads every punch of today in one indexed query (`punches_tenant_employee_at`), but the card shows only the first and last.
- Missing:
  - the full timeline of today's punches;
  - the count of check-ins and check-outs;
  - late / early flags (REQ-012 adds them to the phone month and day views, not to this card);
  - today's overtime (there is only a monthly "Overtime this month" tile).
- Worked today is first punch to last punch (`computeDay` in `src/lib/rules.ts`; confirmed in P-006: no break pairing).

**(3b) Fixing a missed punch**
- This partly exists as **regularisation**: the `employee-app.regularise` switch, the `regularise` request kind in `src/lib/requests.ts`, a weekly limit in Settings → Rules, and `regulariseProblem` in `src/lib/rules.ts`. Once approved, the day counts as present with the full shift's hours, and no real time is recorded.
- It covers a missed **check-out** (one punch) and a short day. It does not cover a missed **check-in** on a day with no punch ("There is no punch on this day. Ask for leave or on-duty instead."), and it never stores the time the employee actually came or left. The phone home's "regularise" link shows only when there are 2 or more punches.
- HR can already add a manual punch on the attendance day page (`addManualPunch`, source `manual`). An approved correction would naturally do the same.

### Touches
- **(1)** As listed in REQ-009, REQ-010 and REQ-011. If ambiguity 1 widens it: `src/db/schema.ts` (`users`, `employees`), `src/lib/ops-settings.ts` (`saveUser`), Settings → HR users.
- **(2)**
  - `src/components/phone.tsx` (`PhoneHeader`) and `src/components/ui.tsx` (`PageHeader`).
  - A **new** small client component (e.g. `BackButton` in `src/components/client.tsx`) that uses history when the previous page is in the same app, and otherwise goes to the parent href.
  - Every page under `src/app/(hr)` and `src/app/m`, and (ASSUMED) `src/app/platform/(console)`; plus the header in `src/app/(hr)/layout.tsx`.
  - No server state and no schema change.
- **(3)**
  - `src/app/m/page.tsx` and `src/components/client.tsx` (`WorkTimer`).
  - `src/lib/phone.ts` (`todaysPunches`, reused).
  - `src/lib/rules.ts` (`computeDay`, and `lateEarly` from REQ-012).
  - `src/lib/attendance.ts` (`loadSheet` / `DayCell` give OT and, after REQ-012, late/early).
  - OT is shown only with the `overtime` switch.
- **(3b)**
  - `src/lib/requests.ts`: a **new** request kind (e.g. `punch_fix`) next to `regularise`, in `submitRequest`, `decideRequest` and `eligibleDays`.
  - `src/lib/ops-attendance.ts` (`addManualPunch`, reused on approval).
  - `src/db/schema.ts`: the `entries` type enum plus a column for the requested time (**new**, so a migration after `0008`).
  - Screens: `src/app/m/requests/new/page.tsx`, `src/app/m/attendance/day/page.tsx`, `src/app/(hr)/requests/page.tsx`.
  - `src/lib/features.ts` (switch, see ambiguity 5), and Settings → Rules if it gets a limit.
- **(4)** Every new REQ above.

### Related
- **REQ-009, REQ-010, REQ-011:** confirmed by (1). They stay `ready`; build them as specified. REQ-010 may change (ambiguity 1).
- **REQ-012:** the card's late / early flags reuse `lateEarly`, so the card work comes after REQ-012. REQ-012 lists only the phone month and day views; the home card is new.
- **REQ-013:** "Inside now" and presence use first-to-last in/out. Any change in (3) to how worked hours are counted would also change presence.
- **P-006 decision "worked hours stay first punch to last punch, no break pairing":** the user's answer "total between ins and outs" may **contradict** it (ambiguity 2). If the user confirms, it changes P-006 and the working decisions of REQ-012, REQ-013 and REQ-014; the latest prompt wins.
- **REQ-010 out of scope "Other self-service in the web app (own punches …)":** a check-in button for HR users on the web would reverse that (ambiguity 3).
- **P-005 "every tenant, ignoring switches"** applied to leave only. Check-in and regularisation still follow their switches unless the user says otherwise.
- **Build order:** after REQ-011 and REQ-012, and after REQ-013 to REQ-015 where they share files (`src/app/m/attendance/*`, the requests code). Migrations come after `0008`.

### Ambiguities
1. **HR users with no employee record ("other wise have it").** ASSUMED: unchanged from REQ-010. An HR user (HR Admin or Unit HR) can apply once an HR Admin links them to their employee record. The prompt asks to make sure this exists, and REQ-010 provides it. The user might instead mean that HR can create an employee record for an HR user who has none, from Settings → HR users. That is not assumed.
2. **"Total between ins and outs."** ASSUMED:
   - Worked today stays first punch to last punch (P-006).
   - The timeline lists every punch, labelled In / Out alternately by order, for display only (the device's direction flag stays unused), with "N check-ins · M check-outs".
   - The card can also show the time out between punches, for information.
   - Pairing punches into in→out intervals and summing them would change worked hours, OT, late/early and presence everywhere. That reverses P-006 and needs the user's explicit yes.
3. **Who gets the self check-in card and button.** ASSUMED:
   - The richer card is for every employee on the phone home (`/m`).
   - The Check in / Check out button still shows only where `employee-app.checkin` is on and the employee has `phone_checkin`. Device staff see their device punches on the same card.
   - HR users see the card on the phone too, when they sign in there as their linked employee.
   - There is no check-in button in the HR web app (REQ-010 kept that out). "for all types of employee hr even the admin" is read as applying to leave, not to check-in.
4. **Worked vs shift and overtime on the card.** ASSUMED:
   - "7h 42m of 9h" uses the employee's shift length (`shiftMinutes`, default 09:00–17:30).
   - Late / early come from REQ-012's `lateEarly` with the tenant's grace.
   - "Overtime today" is the day cell's `otMin`, shown only when the `overtime` switch is on and the category earns OT. Otherwise the card keeps today's "extra" line.
5. **Missed-punch fix.** ASSUMED:
   - A new phone request, "Fix a missed punch". The employee picks a day (within the existing 30 days back, open month), says whether the missing punch is an In or an Out, and gives the time and a reason (3+ letters).
   - It goes to the reporting manager or HR like other requests. Nothing changes while it waits.
   - On approval, a `manual` punch is added at that time (as `addManualPunch` does), so worked, late, early and OT are computed from the real time.
   - It sits beside regularisation, which stays as it is.
   - Switch: it follows the existing `employee-app.regularise` switch (no new switch), with the same weekly limit counting both kinds. The user can still change both the switch and the shared limit.
   - The card shows "Missed a punch? Fix it" when today or a recent day has a missing punch.
6. **Back button scope.** ASSUMED:
   - Every page except the app home pages (`/`, `/m`, the platform console home) gets one Back control at the top, in the HR web, phone and platform apps.
   - It goes back in browser history only when the previous page is in the same app (same origin and same area).
   - Otherwise (opened directly, from a bookmark, from a new tab or from another app area) it goes to the page's parent, e.g. `/attendance/day` → `/attendance`, `/employees/<id>` → `/employees`, `/m/leave` → `/m`. The phone's fixed `back` hrefs become these fallback parents.
   - After a form post (redirect with `?ok=`), Back goes to where the user was before the form, not to the same page again.
7. **Time and space complexity.** ASSUMED: this is a rule on every new REQ, not a separate feature:
   - Each page loads its data in a fixed number of queries (no query per employee or per day), using the existing indexes (`punches_tenant_employee_at`, `entries_tenant_employee`, `employees_tenant_unit`).
   - The card works in O(p) time and space over today's punches (p is small). It reuses the `todaysPunches` query and computes the counts, the timeline and worked hours in one pass.
   - The Back button is client-side and O(1), with no server state and no stored history.
   - No new chart or UI library.

   The gatherer turns these into checkable criteria (e.g. "the phone home adds no query beyond …").

### Questions that most change what gets built
1. "Total between ins and outs": keep first-to-last worked hours and only show the timeline and counts (recommended)? Or pair in/out punches and sum them, which changes worked hours, OT, late/early and presence everywhere (reverses P-006)?
2. Missed-punch fix: a new request kind that adds the real punch on approval (recommended), behind the existing regularisation switch and weekly limit? Or with its own switch and limit?
3. Should HR users with no employee record be able to apply for leave some other way (e.g. HR creates a record for them), or is REQ-010's link to an employee record enough?
4. Should HR users get a Check in / Check out button in the HR web app, or is check-in phone-only (recommended)?

## P-012 (2026-12-16)

Answers to P-011's four questions (multiple-choice dialog):

> Worked hours: "Sum in→out pairs" (offered alternative was "Keep first to last (Recommended)")
> Missed-punch fix switch/limit: "all" (the options were "Share regularisation (Recommended)" — same switch and weekly limit — and "Its own switch and limit")
> HR users with no employee record: "Link existing record (Recommended)"
> Where can people check in: "Phone and HR web"

**Interpretation** (req-interpreter, with the main session's guidance)

- **Intent:**
  1. **Worked hours = the sum of in→out pairs.** Breaks (the time between an Out and the next In) are not counted.
  2. **The missed-punch fix gets its own switch and its own weekly limit** in settings (ASSUMED reading of "all", see ambiguity 2).
  3. **HR users with no employee record:** REQ-010 as written. An HR Admin links the HR user to an existing employee record. No creating employee records for HR users.
  4. **Check-in on the phone and in the HR web app.** HR users (and any web user linked to an employee record) get a Check in / Check out card in the HR web app, with the same rules as the phone.
- **Type:** (1) **reversal of an earlier decision** (P-006). (2) answers P-011 Q2, against the recommendation. (3) confirms REQ-010 and P-011 ambiguity 1. (4) **reversal** of REQ-010's out-of-scope line and of P-011 ambiguity 3. Nothing here touches OTP sign-in, Keycloak or Python.

### Superseded decisions
- **P-006 "worked hours stay first punch to last punch, with no break pairing"** is reversed. In REQUIREMENTS.md "Working decisions for in/out times", the bullets "Worked hours stay first punch to last punch (confirmed, P-006)" and "Presence follows the same first-to-last rule … break pairing, which is out of scope" no longer hold. REQ-013's out-of-scope line "Break pairing" goes too.
- **P-011 ambiguity 2** (keep first-to-last; In/Out labels for display only) is replaced: the alternating In/Out labels now drive the calculation.
- **P-011 ambiguity 5** (the fix follows `employee-app.regularise` with a shared weekly limit) is replaced by its own switch and limit.
- **P-011 ambiguity 3** and **REQ-010 out of scope "Other self-service in the web app (own punches, …)"**: own check-in / check-out in the web app is now in scope. Documents, payslips and opening balances stay out.

### What depends on worked hours (checked; the gatherer must update each)
- `computeDay()` in `src/lib/rules.ts` (line 82: `workedMin = outAt − inAt`). `inAt` / `outAt` can stay the first and last punch for display and late/early; only `workedMin` changes. `dedupePunches` still runs first.
- **Overtime:** `otMin = otFromExtra(workedMin − shiftMinutes)` (line 131) shrinks by the break time. Affects `/overtime`, the "Overtime this month" tiles, and comp-off where it reads OT (`src/lib/compoff.ts`).
- **Regularisation eligibility:** `regulariseProblem` compares `workedMin` with the shift minus `REGULARISE_SHORT_MINUTES` (line 159), so more days become "short" and can be regularised.
- **REQ-012 late/early:** uses first in / last out against the shift. Not changed by pairing, but the REQ should say so.
- **REQ-013 presence, hourly headcount, "Inside now":** must use the pairs (someone out at lunch counts as out, then in again), not first-to-last.
- **REQ-014 range view** worked and OT columns; **REQ-015 In-Out sheet** and the register's worked totals (`src/lib/excel.ts`).
- **Month totals and payroll inputs:** `src/lib/months.ts` freezes `attendance_days.worked_min` and `ot_min` (`src/db/schema.ts` lines 358–359). See ambiguity 6 for months already frozen.
- **Phone:** the `WorkTimer` ring and "Xh left / Xh extra / Xh short" lines (`src/components/client.tsx`, `src/app/m/page.tsx`), the phone month and day views (`src/app/m/attendance/*`), the team page (`src/app/m/team/page.tsx`).
- **HR web:** the day sheet and day page (`src/app/(hr)/attendance/*`), Today (`src/app/(hr)/page.tsx`), the employee page, the requests page (shows worked on regularise rows).
- **Tests:** `src/lib/rules.test.ts`, `src/lib/requests.test.ts`, `src/lib/switches.test.ts` where they assert `workedMin`.

### Touches
- **(1)** As listed above, plus a pure pairing helper (new, e.g. `pairedMinutes(punches, now?)`) in `src/lib/rules.ts`, O(p) time and space.
- **(2)** `src/lib/features.ts` (new switch, e.g. `employee-app.punch-fix`, under `employee-app`); `src/lib/tenant-settings.ts` and Settings → Rules (`src/app/(hr)/settings/rules/page.tsx`, a new weekly limit beside regularisation's); plus the P-011 (3b) touches (`src/lib/requests.ts`, the `entry_type` enum and a requested-time column in `src/db/schema.ts`, a migration after `0008`).
- **(3)** Nothing beyond REQ-010.
- **(4)** A new web check-in card in the HR app (new; where it sits is for the gatherer, e.g. the Today page `src/app/(hr)/page.tsx`); a new HR action beside `src/app/actions/phone.ts`; reuse of `phonePunch`, `checkFence` (unit geofence: `units.lat`, `lng`, `radiusM`) and `todaysPunches` in `src/lib/phone.ts`; `src/lib/session.ts` (`can.checkin` = the `employee-app.checkin` switch + `employees.phone_checkin`) applied to the linked employee; the `punch_source` enum (`device`, `phone`, `manual`) in `src/db/schema.ts` (ambiguity 5). REQ-010 #13 blocks *manual* punches on one's own record; a self check-in is not a manual punch and is allowed.

### Related
- REQ-010 (confirmed by #3; its out-of-scope line changed by #4); REQ-012, REQ-013, REQ-014, REQ-015 and the in/out working decisions (changed by #1); P-006 (reversed); P-011 ambiguities 2, 3 and 5 (replaced) and Q1–Q4 (answered).

### Ambiguities (gatherer to settle with defaults)
1. **Pairing edge cases.** ASSUMED: after `dedupePunches`, punches are labelled In, Out, In, Out … by order (the device direction flag stays unused, P-006). Then:
   - **Unpaired trailing In, today (live):** counts up to now; the card and "Inside now" show the person as in.
   - **Unpaired trailing In, past day:** a missing punch; the open interval is not counted. A one-punch past day stays "missing punch" with 0 worked, as today.
   - **Two Ins or two Outs in a row (device duplicates):** beyond the dedupe window these can't be told apart with order-based labels, and a stray extra punch flips the pairing. ASSUMED: accept that, and correct it with the missed-punch fix or an HR manual punch. The gatherer may instead propose reading the device direction flag, which P-006 kept out of scope.
   - **Night shifts:** still out of scope (punches grouped by India calendar day); a pair never crosses midnight.
   - **Regularised days** keep worked = the shift.
2. **"all" for the missed-punch fix.** The two options were mutually exclusive. ASSUMED (confirm with the user): the superset, i.e. the fix gets **its own switch and its own weekly limit**, which HR can set to match regularisation. Other possible readings: the shared switch plus its own limit, or one combined limit across both kinds.
3. **Who sets the new switch.** ASSUMED: like every switch, ROQIT staff on the platform console. The weekly limit is a tenant setting the HR Admin edits in Settings → Rules.
4. **Web check-in rules.** ASSUMED: the same as the phone. Only for a web user linked to an employee record (REQ-010) whose tenant has `employee-app.checkin` on and whose employee has `phone_checkin`. The browser's location must be inside the unit's geofence (`checkFence`), and the month must be open. Unlinked HR users see no card. The card shows the same timeline, counts and worked-vs-shift as the phone card (P-011 #3).
5. **Punch source for web check-ins.** ASSUMED: a new `web` value in `punch_source` (a migration), so HR can tell web punches from phone punches. The gatherer may instead reuse `phone` with no migration.
6. **Frozen months.** ASSUMED: verified and locked months keep their stored first-to-last `worked_min` / `ot_min`; only open months and new days use pairs. The REQ must state this.

## P-013 (2026-12-16)

> hrms don't require checkin check out its only for managing pupose all things will be in .m app mwns pwb and those changes should be done there insted ?

Answer to the follow-up question (multiple-choice dialog):

> Q: "…Should HR users' own leave move to /m as well?" Answer: "Move own leave to /m too (Recommended)": "HR web is purely for managing others: remove the web check-in card AND the HR 'My leave' page. HR users apply for their own leave and punch in the /m app like every employee. HR still applies leave on others' behalf in the web."

**Interpretation** (req-interpreter, with the main session's guidance)

- **Intent:** The HR web app is only for managing other people. Everything an HR user does *for themselves* happens in the `/m` phone app (PWA; ".m app mwns pwb" = "/m app means PWA"), like every other employee:
  1. **No check-in / check-out in the HR web app.** Remove the "My attendance today" card and its Check in / Check out button from the HR Today page, and the `webPunchAction` server action.
  2. **No "My leave" in the HR web app.** Remove `/my-leave` and its sidebar item. A linked HR user signs in to `/m` with their employee mobile and applies for or cancels their own leave there.
  3. **Managing stays on the web:** HR applying leave on others' behalf (REQ-011), approving missed-punch fixes and leave in the Requests inbox (REQ-019, REQ-009), and the punch source labels on HR pages.
- **Type:** **reversal of an earlier decision** (P-012 #4, "Phone and HR web"), a **change to REQ-010** (its web self-service part) and the **withdrawal of REQ-020** as a feature. Nothing here touches OTP sign-in, Keycloak or Python.

### Superseded decisions
- **P-012 #4 "Check-in on the phone and in the HR web app"** is reversed. Check-in is phone-only again, as P-011 ambiguity 3 first assumed. **REQ-020** (verified) loses its card, button and action. Its #1/#2 (the `web` value in `punch_source`, `phonePunch`'s `source` argument) and the "Web" source label (#6) can stay; see ambiguity 2.
- **REQ-010's out-of-scope line** "~~own punches~~: P-012 #4 moved the user's own check-in / check-out in the web app into scope, in REQ-020" is reversed: own check-in / check-out is out of the HR web app again.
- **REQ-010 #3, #4, #5 and the `/my-leave` scope** (P-004, P-005: a linked HR user asks for leave in the HR web app) are reversed. Own leave moves to `/m`.
- **P-012 ambiguities 4 and 5** (web check-in rules, `web` punch source) no longer drive anything new.

### What the code has today (checked)
- **Web check-in:** `src/app/(hr)/page.tsx` (`myToday`, the "My attendance today" card at line ~124, `CheckInButton` with `webPunchAction` at line ~134); `webPunchAction` in `src/app/actions/hr.ts:247`; `CheckInButton` in `src/components/client.tsx` takes `action` and `device` ("phone" | "web"); `phonePunch(..., source = "phone")` in `src/lib/phone.ts`; `TodayCard variant="web"` in `src/components/today-card.tsx`.
- **My leave:** `src/app/(hr)/my-leave/page.tsx`; nav item in `src/app/(hr)/layout.tsx:33` (shown when `ctx.self`); `submitOwnLeaveAction` and `cancelOwnRequestAction` in `src/app/actions/hr.ts:82-100`; the "My leave" mode of `src/components/apply-leave.tsx:21`; `submitRequest`'s `by`/`via` and `cancelRequest`'s `by` (`src/lib/requests.ts`); the `/my-leave` → `/` case in `src/lib/back.test.ts:37`.
- **Text that names My leave or web check-in:** `OWN_ADD` in `src/lib/scope.ts:53` ("…or use My leave.") and its copy in `src/app/(hr)/requests/page.tsx:116`; the Settings → HR users field hint (`src/app/(hr)/settings/users/page.tsx:37`, "for My leave"); comments in `src/db/schema.ts:185`, `src/lib/session.ts:95`, `src/lib/requests.ts:170,284`, `src/components/client.tsx:35`; `README.md:77` (Today), `:84` (My leave) and the Sign-in / HR section; `src/db/seed.ts:69-79, 589, 705` (`LINK_LINE`, the admin link line, the summary log) and the matching lines in `out/demo-logins.txt`.
- **`/m` for HR users already works:** `/m` sign-in is by the employee's mobile (`src/app/actions/auth.ts:114`), gated only by the tenant's `employee-app` switch (`src/lib/session.ts:180`). On `/m` the linked employee applies for and cancels leave (REQ-009), punches (REQ-018, `employee-app.checkin` + `phone_checkin`) and asks for punch fixes (REQ-019). Demo: admin@ardee.example's employee AE1071 (Meera Rao) via mobile 9000009001; unit1.hr's AE1004 via its employee mobile.

### Touches
- Remove: `src/app/(hr)/my-leave/page.tsx`; the nav item in `src/app/(hr)/layout.tsx`; `submitOwnLeaveAction`, `cancelOwnRequestAction` and `webPunchAction` in `src/app/actions/hr.ts`; `myToday` and the card in `src/app/(hr)/page.tsx`; the "My leave" mode of `src/components/apply-leave.tsx` if nothing else uses it; the `/my-leave` case in `src/lib/back.test.ts`.
- Reword: `OWN_ADD` (`src/lib/scope.ts`) and `src/app/(hr)/requests/page.tsx:116`; the Settings → HR users hint; `README.md` (Today, My leave, Sign-in / HR); the comments listed above; the `src/db/seed.ts` demo-logins lines (ambiguity 4).
- Keep: `users.employee_id` and the linking in Settings → HR users (REQ-010 #1, #2); `isOwnRecord` / `assertNotOwnRecord` (`src/lib/scope.ts`) and every self-check (REQ-010 #6–#9, #13: no deciding, adding/removing entries, manual punches or opening balance on one's own record; "Your request" in the inbox); REQ-011's on-behalf form and its own-record exclusion; REQ-018's phone card; REQ-019 fixes on `/m` with web approval; the `web` value in `punch_source`; the "Web" label on the HR day page and the REQ-014 range view; `phonePunch`'s `source` argument (ambiguity 2).
- No schema change, no migration, no switch change.

### Related
- **REQ-010** (verified): changes. The link and self-checks stay; #3, #4, #5 (the `/my-leave` page and form) go; #8's message changes; #11's demo note changes; the out-of-scope line about own punches reverts.
- **REQ-020** (verified): withdrawn as a feature (card, button, action, README line). Its migration `0008` stays applied.
- **REQ-011** (verified): unchanged in behaviour; #4's "REQ-010 `/my-leave` is their route" becomes "`/m` is their route".
- **REQ-009** (verified): unchanged; it is now the only self-apply route for linked HR users too. The open note near line 1148 ("linked HR users use `/my-leave`") changes.
- **REQ-018, REQ-019** (verified): unchanged. **REQ-016** (Back button): the `/my-leave` example goes.
- **P-012 #4** reversed; P-011 ambiguity 3 (no web check-in) restored; P-004/P-005 web self-apply for HR users reversed.

### Ambiguities
1. **HR users who can't use `/m`.** ASSUMED: an HR user applies for their own leave only through `/m`. That needs an active employee record with a mobile number, and the tenant's `employee-app` switch on. HR users with no employee record still can't apply (REQ-010 out of scope, P-012 #3). **New gap:** in a tenant without `employee-app`, a linked HR user used to have `/my-leave` and now has no self-service route. Another HR user applies on their behalf with REQ-011 (approved at once). Worth confirming with the user.
2. **What stays of REQ-020.** ASSUMED: keep the `web` enum value (removing an enum value is destructive), `phonePunch`'s `source` parameter (harmless; the phone passes `"phone"`) and the "Web" labels, so any existing web punches still display. `CheckInButton`'s `device="web"` wording and `TodayCard variant="web"` may be removed if nothing else uses them. No new web punches can be created.
3. **The `users.employee_id` link.** ASSUMED: it stays. It no longer gives the HR user anything in the web app, but it powers "You can't decide your own request" and the other self-checks. The Settings → HR users hint should say so (e.g. "Their own Employee ID, so they can't approve or change their own record.").
4. **Seed and demo-logins.** ASSUMED: the admin → AE1071 and unit1.hr → AE1004 links stay, and so do AE1071 and AE1004's `phone_checkin`. The `out/demo-logins.txt` lines change to "sign in to `/m` with the employee mobile for own leave and check-in". Caution: per REQ-020's history, the demo-logins line is the backfill's marker ("so turning it off later sticks"). Changing its text must not make the idempotent backfill run again or turn `phone_checkin` back on.
5. **Pending requests made on `/my-leave`.** ASSUMED: nothing to migrate. They are ordinary `pending` entries with `source: "employee"`, cancelled on `/m` or decided in the inbox as usual. Their audit rows keep `via = "web"`.
6. **Status changes.** ASSUMED: REQ-010 goes back to `ready` (changed criteria). REQ-020 is marked withdrawn (or `ready` with removal criteria), at the gatherer's choice.

## P-014 (2026-12-16)

> now make employee site responsive with all types of devices laptop tab mobile ios , anroid windows

**Interpretation** (req-interpreter)

- **Intent:** The employee app (`/m`, the PWA; per P-013 the only place employees and HR users do things for themselves) must look and work well on every device class: phone, tablet (portrait and landscape) and laptop/desktop, on iOS, Android and Windows browsers, both in the browser and installed to the home screen. ("anroid" = Android, "tab" = tablet, "employee site" = `/m`.)
- **Type:** change to existing screens (UI/layout only). No new feature, no data or rule change. Nothing touches OTP sign-in, Keycloak or Python.

### What the code has today (checked)
- **One fixed narrow column everywhere.** `src/app/m/layout.tsx` wraps every page in `mx-auto min-h-screen max-w-md` (448 px) with `pb-28`; on a tablet or laptop the app is a 448 px strip in the middle of the screen. The comment says "phone-sized, a floating bottom bar instead of a sidebar".
- **Bottom bar only.** `PhoneNav` (`src/components/nav.tsx:124`) is `fixed inset-x-0 bottom-0 mx-auto max-w-md`, labels `text-[10.5px]`, and already pads with `env(safe-area-inset-bottom)`. There is no side nav for wide screens.
- **No breakpoints in `/m`.** No `sm:`/`md:`/`lg:` classes in `src/app/m/*`, `src/components/phone.tsx` or `src/components/today-card.tsx`. Fixed grids: Home tiles `grid-cols-2` (`src/app/m/page.tsx:165`), TodayCard stats `grid-cols-3` (`:106`), attendance month `grid-cols-7` calendar (`src/app/m/attendance/page.tsx:42`) and `grid-cols-3` totals, leave `grid-cols-3`/`grid-cols-2` (`src/app/m/leave/page.tsx`), requests `grid-cols-2` (`src/app/m/requests/page.tsx:59`, `requests/new/page.tsx:50,88`).
- **Login** (`src/app/m/login/page.tsx`) uses `AuthShell` (`src/components/auth.tsx`), which already has a `lg:` two-panel layout (brand panel hidden below `lg`).
- **iOS gaps:**
  - The root `viewport` (`src/app/layout.tsx`) has no `viewportFit: "cover"`, so `env(safe-area-inset-*)` is 0 and the existing bottom-bar padding does nothing for the home indicator / notch.
  - There is no `appleWebApp` metadata (standalone capable, status-bar style, title). `icons.apple` is `/roqit-logo.png` only.
  - `min-h-screen` is `100vh`, which is taller than the visible area under the iOS Safari toolbar (`dvh`/`svh` not used).
  - Inputs are `text-[13.5px]` (`.input` in `src/app/globals.css:119`; body is 14 px), so iOS Safari zooms the page on focus. This hits the date and time inputs in `src/app/m/requests/new/page.tsx:52,55,177` and the mobile/OTP fields on login.
- **Android/PWA gaps:**
  - `src/app/manifest.ts` has one icon (`/roqit-logo.png`, `sizes: "any"`). There are no 192/512 or maskable icons, which the Chrome install prompt and adaptive icons want.
  - `theme_color` `#3b4fd0` (manifest) differs from the viewport `themeColor` `#2b2f6b`.
  - `scope: "/"` while `start_url: "/m"`, so HR pages open inside the installed app.
  - There is no service worker (none in `src/` or `public/`).
- **Windows/desktop:** `.btn` and `.input` already have `focus-visible` rings and hover states. `PhoneNav` links and `Tile` have no visible keyboard focus style. Nothing handles mouse/scrollbar specifics. There is no dark mode anywhere (`globals.css` has only `prefers-reduced-motion`).
- **Touch targets:** `.btn` and `.input` are `h-9` (36 px) by default; `/m` forms already use `h-11` in places.
- **Geolocation:** check-in uses `navigator.geolocation` (`src/components/client.tsx:39-44`); there is already a "not supported" branch.
- **No device testing tooling:** no Playwright or Puppeteer in `package.json` (tests are vitest).

### Pages in scope (every `/m` route)
`/m/login`, `/m` (Home: TodayCard with Check in / Check out, WorkTimer, tiles), `/m/attendance` (month), `/m/attendance/day`, `/m/leave`, `/m/requests` (list, incl. punch fixes), `/m/requests/new` (leave, on duty, punch fix), `/m/team` (managers), `/m/payslips`, `/m/documents`, `/m/holidays`, `/m/me`, plus the shared layout, Back button (REQ-017) and bottom bar.

### Touches
- `src/app/m/layout.tsx`, `src/components/nav.tsx` (`PhoneNav`, likely a new wide-screen nav variant), `src/components/phone.tsx` (`PhoneHeader`, `Tile`), `src/components/today-card.tsx`, `src/components/client.tsx` (CheckInButton, WorkTimer, BackButton sizing), and every page under `src/app/m/*`.
- `src/app/layout.tsx` (`viewport`, `metadata.appleWebApp`), `src/app/manifest.ts` (icons, theme colour), `src/app/globals.css` (input font size on small screens, `dvh`, focus styles), `public/` (new icon sizes: new files).
- `src/components/auth.tsx` only if the login needs fixes at tablet widths (it is shared with HR login, so it must not regress HR).
- No server actions, no `src/lib/*` logic, no schema, no migration, no switch.

### Related
- **P-013 / REQ-021:** `/m` is the employee's (and linked HR user's) only self-service surface, which is why it now has to work on laptops too.
- **REQ-018** (phone check-in card), **REQ-019** (punch-fix form), **REQ-009** (leave on `/m`), **REQ-017** (Back button), **REQ-003** (`/m` OTP sign-in): their screens change layout only; their acceptance criteria must still pass at every viewport.
- No contradiction with earlier decisions. It replaces the implicit "phone-sized" design in the `/m` layout comment.

### Ambiguities (ASSUMED defaults)
1. **Breakpoints.** ASSUMED: Tailwind defaults. Phone is under 640 px (`sm`). Tablet is 640–1023 px, portrait and landscape (`sm`/`md`). Laptop/desktop is 1024 px and up (`lg`). Test widths: 360, 390, 430 (phones), 768 and 820 portrait, 1024 and 1180 landscape (tablets), 1280, 1440 and 1920 (laptop/desktop). Also test 360×640 and 844×390 phone landscape.
2. **How `/m` uses extra width (recommended default).**
   - **Phone:** unchanged.
   - **Tablet:** the content column widens to about 720 px. Home tiles go to 3–4 columns. The bottom bar stays, but is centred and no wider than the content.
   - **Laptop (`lg`+):** the bottom bar becomes a left side nav (same items, same order, same badge). Content sits in a centred column up to about 1024 px. Home shows TodayCard in a left column, with tiles and leave balance in a right column. The attendance month and day views sit side by side where useful. Lists (requests, payslips, documents, holidays, team) use the width as wider rows or a 2-column card grid.
   - The look stays the same as the phone app; it does not become the HR web layout.
3. **Platforms.** ASSUMED to cover:
   - **iOS Safari, in the browser and installed:**
     - Notch and home indicator: add `viewportFit: "cover"` with safe-area padding at the top and bottom.
     - Use `dvh`/`svh` instead of `100vh`.
     - Inputs at least 16 px on touch screens, so iOS does not zoom on focus.
     - Native date/time pickers styled to match the `.input` height and width.
     - `appleWebApp` metadata (standalone, status-bar style) and a 180 px apple-touch-icon.
     - A clear message when location permission is denied.
   - **Android Chrome:**
     - Installable: manifest icons at 192 and 512, plus a maskable one.
     - One theme colour, used in both the manifest and the viewport.
     - The system back gesture behaves like the in-app Back button. This already works through browser history, so it only needs checking.
   - **Windows (Edge/Chrome on laptops, touch laptops):**
     - Visible keyboard focus on nav items, tiles and buttons.
     - Hover states.
     - Correct at 125% and 150% display scaling.
     - No horizontal scroll at any width.
   - **All:**
     - Touch targets at least 44 px on touch screens.
     - Usable at 200% browser zoom and with large system text.
     - `prefers-reduced-motion` stays respected.
     - No horizontal page scroll; wide content (the 7-column calendar) scales rather than overflowing at 320 px.
4. **Dark mode.** ASSUMED out of scope. The app has none, and the user did not ask for it.
5. **Offline / service worker.** ASSUMED out of scope. "Responsive" is about layout. Install works without offline caching on current Chrome and Safari, so the gatherer should not add a service worker.
6. **Manifest scope.** ASSUMED: change `scope` to `/m`, so that links to HR pages open in the browser, not inside the installed employee app. This is low risk, but it is a behaviour change, so the gatherer should state it.
7. **HR web, platform console and HR login.** ASSUMED out of scope: the user said "employee site". The shared `AuthShell`, `globals.css` and `.btn`/`.input` changes must not visibly change HR screens. For example, put the 16 px input rule under `/m` or behind a touch media query.
8. **Verification.** ASSUMED: no new dependencies (the speed rule). Checks are:
   - Run the app locally.
   - Use the browser's device emulation (Chrome/Edge DevTools device mode, or the in-app/Chrome browser tools if available) at the widths in (1), signed in as a demo employee and a demo manager (to see Team).
   - Go through a written per-page checklist: every page listed above, at each width, in portrait and landscape. Check no horizontal scroll, nav reachable, the Check in button visible without scrolling on Home at 360×640, forms usable, focus visible by keyboard at desktop width.
   - iOS-only behaviour (safe areas, input zoom, standalone) cannot be proven in emulation. It is checked in code review, and on a real iPhone/Android only if the user has one.
   - Playwright screenshot tests would need a new dev dependency, so they are only added if the user approves.
   - The existing vitest suite must stay green.

## P-015 (2026-12-16)

> and for move also have email login too as well as mobile num=ber

**Interpretation** (req-interpreter)

- **Intent:** On the employee app sign-in (`/m/login`), employees can get their one-time code by **email** as well as by the mobile number on record. "move" = mobile app, i.e. the employee app `/m`; "num=ber" = number. Sign-in stays OTP only: no passwords, no Keycloak.
- **Type:** change to an existing REQ (REQ-003). This **reverses** REQ-003's "Out of scope: Sign-in by email for employees" (from P-001 #2: "employees by their mobile on record"). The latest prompt wins; record it as a change.

### What the code has today (checked)
- `src/app/m/login/page.tsx`: one "Mobile number" field (`type="tel"`, `inputMode="numeric"`, 16 px), then a 6-digit code step that shows `maskMobile(...)`. "Use a different mobile" link; footer "Mobile changed? Ask HR to update it."
- `src/app/actions/auth.ts`: `requestEmployeeCode` / `resendEmployeeCode` / `verifyEmployeeCode` / `cancelEmployeeCode` handle mobile only (`findEmployeeByMobile` with `sameMobile`; channel `"sms"` hard-coded, including in the audit `details.channel`). Messages: `ENTER_MOBILE`, `SHARED_MOBILE`, `EMP_APP_OFF`.
- HR sign-in (`requestHrCode`, REQ-002) already takes **one field** that accepts email or mobile: `identifierKind`, then `normaliseEmail` (trim + lower-case) or `normaliseMobile`, channel `"email"`/`"sms"`; resend reuses the challenge's stored channel; the code step masks with `maskEmail`/`maskMobile`. All of this is reusable as is.
- OTP core (`src/lib/otp.ts`, `src/lib/ops-otp.ts`, REQ-001) is channel-agnostic: the `otp_channel` enum already has `email` and `sms`; 6 digits, 5 min expiry, 5 attempts, 60 s resend cooldown, 5 codes per identifier per 15 min; scope `emp:<tenant>:<identifier>`; unknown identifiers get the same "code sent" step with nothing sent.
- Delivery (`src/lib/otp-delivery.ts`): only the `console` sender exists; it prints `[otp-dev] audience=emp tenant=... channel=email to=... code=...` for any channel. Real email delivery is REQ-006 (draft, providers not chosen).
- **Blocking gap: the `employees` table has no email column** (`src/db/schema.ts`: code, name, department, designation, unit, shift, mobile, category, joining date, ...). Only HR `users` have `email` (unique per tenant). The import sheet (`IMPORT_HEADERS` in `src/lib/excel.ts`) and the HR employee form have no email either. So this needs a schema change, a migration, and HR screens to enter it.
- Sessions: `hrms_emp` (employee) and `hrms_hr` (HR) are separate cookies (`src/lib/session.ts`); the OTP pending cookie is per kind.

### Touches
- `src/db/schema.ts` + a new migration: **new** `employees.email` column (text, default `''`), with uniqueness per tenant among non-empty values (partial unique index on the lower-cased email, or a save-time check like the mobile one).
- `src/lib/ops-employees.ts` (`saveEmployee`, `importEmployees`: validate with `normaliseEmail`, store lower-cased, refuse duplicates among active employees naming the Employee IDs, as REQ-003 #7 does for mobiles).
- `src/lib/excel.ts` (new optional "Email" import/export column and help row); `src/app/(hr)/employees/[id]/page.tsx` and the employee form (Email field; the "Signs in on the phone..." note mentions email too); possibly `src/app/(hr)/employees/page.tsx` (the "Missing mobile" filter may become "No sign-in contact").
- `src/app/actions/auth.ts`: employee actions take an `identifier` (email or mobile) like `requestHrCode`; new `findEmployeeByEmail`; channel from the identifier/challenge, not hard-coded `"sms"`.
- `src/app/m/login/page.tsx`: field label and attributes, masked email or mobile on the code step, link text, footer.
- `src/lib/features.ts` (`employee-app` description), `src/db/seed.ts` (emails for some demo employees, `out/demo-logins.txt`), `tools/smoke.mjs` (optional email path), README "Sign-in".
- No new switch.

### Related
- **REQ-003** (employee mobile OTP): changed. Its "Out of scope: sign-in by email for employees" is reversed; #10 (field label, `type="tel"`, footer text) and #9 (audit `channel: "sms"`) need updating.
- **REQ-001** (OTP core, reused unchanged), **REQ-002** (the HR one-field email-or-mobile pattern to copy), **REQ-006** (a real email provider is needed before deploy; employee email codes depend on it just as HR's do).
- **REQ-010 / P-013 / REQ-021**: HR users linked to an employee record use `/m` for themselves, so they benefit most.
- **P-014 / REQ-022 / REQ-023**: the `/m/login` field must keep the 16 px minimum input size (no iOS zoom), 44 px targets and the responsive layout. Both change the same page, so the coder should build them together or in sequence without regressing either.
- Hard constraints: respected (OTP only, no Keycloak).

### Ambiguities (ASSUMED defaults)
1. **Which email.** ASSUMED: one new `employees.email` field meaning the employee's **work email** (labelled "Email" in HR; help text "Work email preferred. Used for sign-in codes."). No separate personal-email column for now. HR's `users.email` is **not** used to sign in to `/m` (different table and purpose); a linked HR user signs in to `/m` with the email or mobile on their employee record, which HR can set to the same address.
2. **One field vs toggle.** ASSUMED (recommended): **one field** "Mobile number or email", exactly like HR login (`identifierKind` decides). Attributes: `type="text"`, `inputMode="email"`, `autoComplete="username"`, `autoCapitalize="none"`, `spellCheck={false}`, 16 px. Trade-off: phones show a text keyboard instead of the number pad; a Mobile/Email toggle keeps the number pad but adds a tap. The gatherer may offer the toggle as the alternative.
3. **Matching.** Trimmed, case-insensitive (`normaliseEmail`), among **active** employees of **this tenant** only. The same address in another tenant signs in to that tenant's employee only (as REQ-003 #5).
4. **Duplicates.** HR save/import refuses an email another active employee of the tenant has (naming the Employee IDs); empty is allowed. If two still share one (e.g. via SQL), sign-in is refused with "This email is on more than one employee. Ask HR to fix it." and no code (mirrors REQ-003 #6).
5. **No enumeration.** Unknown, inactive or other-tenant emails get the same "We sent a code to ad***@..." step, nothing is sent, and the code fails (as REQ-003 #4).
6. **Same rules.** Same OTP length, expiry, attempt cap, cooldown and per-identifier limits as mobile. Limits count per identifier, so a person's email and mobile are counted separately (same as HR today).
7. **Gates.** Same as mobile: tenant active, `employee-app` switch on, employee active (checked again at verify).
8. **Delivery.** Dev: `[otp-dev] audience=emp channel=email` in the app log (`docker logs`). Production: through REQ-006's email provider; until then the console sender stays refused in production, as today.
9. **Audit.** Login row `details: {via: "otp", channel: "email" | "sms"}`, taken from the challenge's channel.
10. **Linked HR users.** `/m` sign-in sets only `hrms_emp`; an existing `hrms_hr` session is untouched and vice versa (no cross-sign-in), as today.
11. **Texts.** Code step: "We sent a code to <masked email or mobile>"; link "Use a different email or mobile"; footer "Email or mobile changed? Ask HR to update it."; `employee-app` description "...with a code sent to their mobile or email...".
12. **Existing employees have no email**, so nothing changes for them until HR fills it in (form or import). ASSUMED: no bulk backfill; the seed gives a few demo employees an email so it can be tested.

### Questions that genuinely need the user
- Q1: Is a new **work-email field on the employee record** OK (HR enters it on the form or import), or did they expect the email to come from somewhere else (a personal email, or the HR user's login email)?
- Q2 (lower priority): one combined "Mobile or email" field (recommended, matches HR login), or a Mobile / Email toggle?

## P-016 (2026-12-16)

> make agents that will make sure that all the changes are req or not and for now change the take comoff to apply compoff and also updated applied leaves and all on the calader too with the assigned colors

**Interpretation** (logged by the main session)

- **Intent:** three things.
  1. **Tooling:** an agent that checks every code change is required, i.e. traces to a requirement, and flags anything nobody asked for. Built as `.claude/agents/req-change-guard.md` and added to the `req-pipeline` skill between req-coder and req-verifier Mode B. Not a product requirement, so no REQ.
  2. **Rename** "Take a comp-off" to "Apply comp-off" in the employee app (REQ-025). "comoff"/"compoff" = comp-off.
  3. **Calendar:** the employee's month calendar (`/m/attendance`) shows leave, comp-off and on-duty the employee has applied for (waiting or approved), including future days, each in the colour already assigned to its code (PL, CL, SL, CO, OD) (REQ-026).
- **Type:** new (calendar) and text change (rename).
- **Ambiguities (ASSUMED defaults):**
  1. "the calendar" = the month grid on `/m/attendance`, the only calendar in the app. HR screens unchanged.
  2. "applied" = waiting **and** approved. Waiting days look different (dashed outline). Rejected and cancelled are not shown.
  3. "assigned colors" = the existing leave-code colours (`leaveTone`: PL/EL primary, CL teal, SL info, CO progress; OD teal as in `STATUS_TONE.on_duty`). No new per-leave-type colour setting.
  4. Future leave needs future months: the calendar can go up to 12 months ahead.
  5. "Apply comp-off" replaces the verb wherever it shows (leave page button, Requests tab list, new-request page title); the hint becomes "Use a day off you earned".

## P-017 (2026-12-16)

> yep
> and give dropdown of leave type in apply leave section button

**Interpretation** (logged by the main session)

- "yep" confirms P-016's assumed defaults 1–3 (calendar = `/m/attendance`; applied = waiting + approved; existing leave-code colours).
- **Intent:** the "Ask for leave" button on My leave (`/m/leave`) opens a dropdown of leave types; picking one opens the request form with that type preselected (REQ-027).
- **ASSUMED:** "apply leave section" = the leave buttons on the employee's My leave page (the comp-off buttons were just renamed there). The HR "Apply leave" form already has a leave-type select, so it is unchanged. The dropdown is a disclosure list under the button (no client JS), showing code, name and days available.

## P-018 (2026-12-16)

> yep apply od cl leave anly tipe have its color on calander
> and make drop down option for comoff in the leave and apply comp off too

(With a screenshot of `/m/attendance`, Dec 2026.) Answers to follow-up questions: comp-off → **"Merge buttons"**: remove the separate Apply comp-off button; one "Ask for leave" menu lists PL/CL/SL and CO; Claim a comp-off stays as its own button. Colours → **"Re-colour SL + OD"**: PL indigo, CL teal, CO purple unchanged; SL rose, OD orange; any other HR-defined type gets a fixed colour from an extra palette, the same on HR leave chips.

**Interpretation** (logged by the main session)

- "yep" confirms REQ-027 as built.
- **Intent:** every leave type and OD has its own colour on the calendar (CL and OD both teal today; PL and SL both bluish) (REQ-028); comp-off joins the "Ask for leave" menu and the separate button goes (REQ-029).
- Supersedes REQ-026 #2's "OD uses `STATUS_TONE.on_duty` (teal)"; REQ-025's "Apply comp-off" text stays on the Requests tab tile and the form title.

## P-019 (2026-12-16)

> what diffrentiate comoff claim or take

(Answered in chat: a claim earns a comp-off day for a weekly off or holiday worked; applying uses one up.)

> also add eample of this for meera of compff leave of all types

> nothing on calander show / mark on calander  too

(With a screenshot of the `/m/attendance` December grid showing only "16 P".)

**Interpretation** (logged by the main session)

- **Intent:** demo data for Meera Rao (HR Admin, own employee record AE1071, signs in to `/m` with 9000009001): comp-off claims and leave of every kind, approved and waiting, visible on her calendar (REQ-030).
- **Why nothing showed:** the app container runs a production build (`npm run build && npm start`), started before REQ-025–029 were written, so none of them were served. Restarting the container rebuilt it (no pending migrations: 10 of 10 applied). Not a code fault.

## P-020 (2026-12-16)

> and now i want the check in time line can be seen by clicking on the calander

**Interpretation** (logged by the main session)

- **Intent:** on the employee calendar (`/m/attendance`), tapping a day shows that day's check-in timeline (each in/out punch with its time and source, the worked stretches and breaks between them) right there, without leaving the calendar (REQ-031).
- **ASSUMED:**
  1. The timeline opens in a card under the calendar. It is not a pop-up, so no client JS is needed: the tapped day is a `day` URL parameter.
  2. Today is selected by default when it is in the shown month.
  3. Future days show their applied leave / CO / OD (REQ-026) and "No check-ins yet".
  4. The existing day page (`/m/attendance/day`) stays and is linked from the card as "Day details".
  5. The HR range view is unchanged.

## P-021 (2026-12-16)

> error tab is behind the box as shown in the image

(Screenshot of the manager's Team tab, `/m/team`: the open "Reject" reason box of one request card is hidden behind the next card.)

**Interpretation** (logged by the main session)

- **Bug:** the reject box (`DecideForms` `layout="stack"`, an absolutely positioned form with `z-10`) is inside its card. Every card has the `rise` entry animation, which makes it its own stacking layer, so the next card paints over the box. Fix: the card with an open reject box goes above its neighbours (REQ-032).

## P-022 (2026-12-16)

> thre is a frame lag during chek in check out

(Screenshot of the employee home `/m` as Meera after two check-ins and two check-outs.)

**Interpretation** (logged by the main session)

- **Cause (checked in code):** in `CheckInButton` (`src/components/client.tsx`), a successful punch waits 1.2 s and then does `window.location.reload()`. The whole page goes blank, reloads and replays every card's `rise` entry animation. Before that, the location is always a fresh high-accuracy fix (`maximumAge: 0`), which can take seconds. The server action itself is small (a few queries and one insert).
- **Fix (REQ-033):** refresh the data in place at once (`router.refresh()`) instead of a full reload, and reuse a location fix up to 10 s old. The geofence check on the server is unchanged.

## P-023 (2026-12-16)

> yep

Answer to three open questions from the change guard and verifier:
1. Keep the "Tap a day to see its check-ins." hint on `/m/attendance`? **Yes.**
2. Keep the weekday next to the date in the timeline card? **Yes.** (The `#timeline` hash in the day links stays too.)
3. Make the HR home "On-Duty" KPI orange like on-duty everywhere else? **Yes.**

**Interpretation** (logged by the main session): items 1 and 2 become part of REQ-031, so they are no longer unrequested. Item 3 extends REQ-028 #3 to `src/app/(hr)/page.tsx:87` (`tone="orange"`).

## P-024 (2026-12-16)

> check think and help me to correct this

(Screenshot of `/m` as Meera: the message says "Checked in at 15:12.", but the chips end at "Out 15:11", the counts say 3 check-ins and 3 check-outs, and the button still says "Check in".)

**Interpretation** (logged by the main session)

- **Cause (checked in the DB and code):** Meera's punches today include 15:11:09 (counted, Out), 15:11:13, 15:11:26, 15:12:31 and 15:12:35. Everything in the app (`dedupePunches` / `labelPunches`) treats a punch within `DUPLICATE_WINDOW_MINUTES` (2) of the last counted one as a double read and ignores it. But `phonePunch` saved every tap and replied "Checked in" anyway. So the 15:12 check-in was stored and then ignored, which explains the screen. The many taps a few seconds apart (24 punches today) come from that mismatch and the earlier reload lag (REQ-033).
- **Fix (REQ-034):** the phone refuses a punch that would be a double read, with a clear message, and doesn't save it. The double-read rule itself is unchanged.
- Existing extra rows are left as they are. They are already ignored, and deleting them would need the user's OK.
