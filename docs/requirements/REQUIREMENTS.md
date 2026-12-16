# HRMS-Prototype: requirements

This is the single source of truth for what to build, maintained by the requirement agents in `.claude/agents/req-*.md`:
- req-gatherer writes the entries;
- req-verifier checks them against every prompt in [PROMPTS.md](PROMPTS.md) and the rules in [README.md](../../README.md);
- req-coder builds only entries marked `ready`.

Status flow: `draft` → `ready` → `in-progress` → `implemented` → `verified` (or `dropped`).

Hard constraints: sign-in is OTP only (no passwords), no Keycloak, no Python.

## Requirements

### Working decisions for the OTP sign-in work (REQ-001 to REQ-005)

These come from P-001, P-002 and P-003 and apply to every REQ below.

- This repo is the main HRMS. `roqit-hrms` leave work is parked (P-001).
- All three sign-ins use OTP: HR users by work email or mobile, employees by the mobile on record, and ROQIT platform staff by email (assumed, P-001 #2). From P-015, employees can also use a work email on their employee record (REQ-024).
- Delivery is by email or SMS. When no provider is configured in dev, the code is written to the app log (assumed, P-001 #3). Real email and SMS providers come later, before deploy, in REQ-006 (confirmed, P-003).
- **Roqit SSO stays as it is and is not changed (confirmed, P-002).** That covers `src/lib/sso.ts`, `src/app/api/sso/route.ts`, the `sso_nonces` table, the `sso` switch (off by default) and the SSO tests in `src/lib/lib.test.ts`. No REQ here removes it or changes how it behaves. The only SSO-adjacent change is user-facing text that talks about passwords (REQ-002 and REQ-005 name each line).
- Ports stay 127.0.0.1:5442 and 3100. Stop `roqit-hrms` before running this repo. No REQ is needed for this (P-002).
- OTP numbers, kept as named constants in `src/lib/otp.ts`: a 6-digit code, valid for 5 minutes; at most 5 wrong tries per code; a 60-second cooldown before a resend; at most 5 codes per identifier in any 15 minutes (confirmed, P-003).
- Build order: REQ-001 → REQ-002 → REQ-003 → REQ-004 → REQ-005. Each one needs the ones before it. The job-roles and leave-for-all work (REQ-007 → REQ-008 → REQ-009 → REQ-010 → REQ-011, from P-004 and P-005) starts only after REQ-005, with migrations from `0006` (see its working decisions below REQ-006). REQ-006 is independent of both. Each REQ replaces a password sign-in only in the same change that adds its OTP sign-in, so the app can always be signed in to between REQs. Password-setting screens stay (unused for sign-in) until REQ-005 removes them.
- **Destructive database steps need the user's explicit OK (dev-safety policy).** This covers `npm run db:reset` (it TRUNCATEs every table) and applying the `drizzle/0005_*.sql` DROP COLUMN migration, on any database, local ones included. Note that the compose app runs `npm run db:migrate` on every start, so restarting the stack applies any new migration file. Criteria below that say "after `db:reset`" or "after `db:migrate`" are run only once the user has said yes to that specific step. The coder asks; it never assumes.
- **The code is never logged or stored in the clear.** Only the dev console sender (REQ-001 #11) prints a code. No other log line, error message, audit row, cookie or URL carries it.

### REQ-001: OTP core (table, rules, delivery, startup guard)
- Status: verified
- Source: P-001, P-002   Priority: must
- Description: The building blocks every OTP sign-in uses. These are a one-time code table, pure rule functions for making, hashing and checking codes, a short-lived "code sent" cookie, and a small delivery interface. Delivery has a dev fallback that writes the code to the app log. The app refuses to start in production with that fallback. Nothing visible to users changes yet.
- Acceptance criteria:
  1. Given `generateCode()`, when called 1,000 times, then every result matches `/^\d{6}$/`, including codes with leading zeros. It uses `crypto.randomInt`, not `Math.random`. (vitest)
  2. Given a pepper, a scope string (`audience:tenantId-or-"platform":identifier`) and a code, when `hashCode(pepper, scope, code)` is called, then it returns HMAC-SHA256 hex. The same inputs give the same hash. A different pepper, scope or code gives a different hash. The output never contains the code. (vitest)
  3. Given a stored hash, when `codeMatches(pepper, scope, code, hash)` is called with the right or wrong code, then it returns true or false, comparing with `timingSafeEqual`. (vitest)
  4. Given a challenge `{expiresAt, attempts, consumedAt, subjectId}` and `now`, when `checkChallenge(challenge, codeOk, now)` is called, then it returns `ok`, or one of `expired`, `used`, `too-many-tries`, `wrong-code` or `no-account`, in this order of precedence: used, too-many-tries (attempts ≥ 5), expired (now > expiresAt), no-account (subjectId null), wrong-code. (vitest, one case for each)
  5. Given the creation times of the identifier's recent codes and `now`, when `canIssue(times, now)` is called, then it returns `{ok:false, reason:"cooldown", retryAfterSec}` if the newest is under 60 s old. It returns `{ok:false, reason:"limit"}` if 5 or more fall in the last 15 minutes. Otherwise it returns `{ok:true}`. (vitest)
  6. Given raw input, when `normaliseEmail` and `normaliseMobile` run, then emails are trimmed and lower-cased. Mobiles lose spaces, dashes and brackets. A 10-digit number becomes `+91XXXXXXXXXX`, as do `91XXXXXXXXXX` and `0XXXXXXXXXX`. A number that already starts with `+` keeps its digits. Anything else returns null. `identifierKind(raw)` returns `email`, `mobile` or null. (vitest)
  7. Given an email or mobile, when `maskEmail` or `maskMobile` runs, then the result shows only enough to recognise it (e.g. `ad***@ardee.example`, `+91 ******0001`). (vitest)
  8. Given a pending-cookie payload `{c, k, t, exp}`, when `checkPending(payload, kind, tenantKey, now)` runs, then it is valid only when kind and tenant match and it hasn't expired. (vitest)
  9. Given an env object, when `assertOtpDeliveryConfig(env)` runs, then it throws in each of these cases:
     - `OTP_PEPPER` is missing or under 32 characters;
     - no provider is configured and `OTP_DELIVERY` is not `console`;
     - `OTP_DELIVERY=console` and the env is production, meaning `HRMS_ENV=production` or `COOKIE_SECURE=1`.

     It passes for the local compose env (`OTP_DELIVERY=console`, neither production flag). Production is not judged by `NODE_ENV`, because the local compose stack runs `next start`. (vitest, one case for each)
  10. Given the app starts, when `src/instrumentation.ts` `register()` runs, then it calls `assertOtpDeliveryConfig(process.env)`. So a misconfigured server fails to start with a clear message that names the env var, not its value. (manual: start with `HRMS_ENV=production OTP_DELIVERY=console` and see the container exit with that message)
  11. Given the console sender, when it sends, then it writes one line to stdout: `[otp-dev] audience=<hr|emp|platform> tenant=<slug|platform> channel=<email|sms> to=<identifier> code=<code>`. It writes nothing else, and never the pepper. (vitest with a captured logger)
  12. Given `issueOtp(db, {audience, tenantId|null, identifier, channel, subject|null})` in `src/lib/ops-otp.ts`, when called, then:
      - it applies `canIssue` to that identifier's codes (same audience, tenant and identifier) and throws `UserError` with the wait time when refused;
      - it marks that identifier's earlier unused codes as consumed;
      - it stores a new row holding only the code hash, with `expires_at = now + 5 min`;
      - it stores the row and applies the cooldown and limit the same way whether or not `subject` is null, so the rate limits can't be used to tell real accounts from unknown ones;
      - it sends the code through the sender only when `subject` is not null, and returns the challenge id either way, so the screen can't reveal whether the account exists.

      (manual, against the local DB: `select` shows the hash, not the code; asking twice within 60 s for an unknown identifier gives the same cooldown message as for a real one)
  13. Given `verifyOtp(db, {challengeId, audience, tenantId|null, code})`, when called, then:
      - it loads the row scoped by id, audience and tenant (`tenant_id IS NULL` for platform);
      - a wrong code increments `attempts`;
      - a right code sets `consumed_at` in one conditional `UPDATE … WHERE consumed_at IS NULL AND attempts < 5 RETURNING`, so two parallel submits can't both succeed;
      - it returns the subject id on success, or the `checkChallenge` reason otherwise.

      (manual: second submit of the same code fails with `used`)
  14. Given `tools/setup-env.mjs`, when run on a machine with an existing `.env`, then it appends any missing key (`OTP_PEPPER`) with a random value and keeps existing values. It never prints any value. `compose.yml` passes `OTP_PEPPER`, `OTP_DELIVERY` (default `console`) and `HRMS_ENV` to the app. (manual)
  15. Given the new and changed code, then the only place that writes a code to any output is the console sender. `issueOtp`, `verifyOtp`, the sign-in actions and `UserError` messages never include the code, and audit `details` never include it. (manual: `grep -rn "console\.\|logger" src/lib/otp*.ts src/lib/ops-otp.ts src/app/actions` shows only the console sender writing `code=`; vitest: the captured logger sees no code when `getSender` returns a non-console sender stub)
  16. Given `getSender(env)`, then it chooses the sender from `OTP_DELIVERY` in one place, so that adding a real provider (REQ-006) means adding one `OtpSender` implementation and one case there, with no change to `issueOtp` or the screens. (review, plus a vitest case: an unknown `OTP_DELIVERY` value makes `assertOtpDeliveryConfig` throw)
- Scope:
  - New table `otp_codes` in `src/db/schema.ts`, with columns `id`, `tenant_id` (uuid, nullable, references tenants; null only for platform), `audience` (`hr|emp|platform`), `identifier` (normalised), `channel` (`email|sms`), `subject_id` (uuid, nullable), `code_hash`, `expires_at`, `attempts` int default 0, `consumed_at`, `created_at`, and an index on (`audience`, `tenant_id`, `identifier`, `created_at`).
  - New migration `drizzle/0002_*.sql` via `npx drizzle-kit generate`.
  - Add `otp_codes` to the `TRUNCATE` in `src/db/seed.ts` `wipe()`.
  - New `src/lib/otp.ts` (pure, with constants), `src/lib/otp.test.ts`, `src/lib/ops-otp.ts` (DB), `src/lib/otp-delivery.ts` (`OtpSender` interface `{ send({channel, to, code, audience, tenantLabel}) }`, console sender, `getSender(env)`, `assertOtpDeliveryConfig(env)`) and `src/instrumentation.ts` (new; it does not exist yet). In `register()`, run the check only when `process.env.NEXT_RUNTIME === "nodejs"`.
  - In `src/lib/session.ts`: `setOtpPending(kind, payload)`, `readOtpPending(kind, tenantKey)` and `clearOtpPending(kind)`. These use cookies `hrms_otp_hr`, `hrms_otp_emp` and `hrms_otp_platform`, signed with `sign()` and `SESSION_SECRET` from `src/lib/signed.ts`, httpOnly, sameSite lax, `secure` as now, max age 10 min.
  - `tools/setup-env.mjs`, `compose.yml`.
  - Reuse `UserError` from `src/lib/scope.ts` and `sign`/`unsign` from `src/lib/signed.ts`.
- Out of scope:
  - A real email or SMS provider. Only the interface and the console sender are built here, so production can't start until REQ-006 is built (deferred to before deploy, P-003).
  - Any screen change.
  - Per-IP rate limits.
  - SSO (confirmed, P-002).
- Open questions:
- History: 2026-12-15 created from P-001; 2026-12-15 P-002 confirmed SSO stays unchanged; 2026-12-15 changed by P-003 (OTP numbers confirmed; providers deferred to REQ-006, so #16 was added to keep the sender pluggable); 2026-12-15 req-verifier added #15 (no code in logs), the equal rate-limiting of unknown identifiers in #12, and the `NEXT_RUNTIME` guard; 2026-12-15 req-coder implemented it. Files: `src/lib/otp.ts`, `src/lib/otp.test.ts` (49 tests covering #1–#9, #11, #15, #16, and the #12/#13 logic over an in-memory store), `src/lib/otp-delivery.ts`, `src/lib/ops-otp.ts`, `src/instrumentation.ts` (new), `src/lib/session.ts` (pending-cookie helpers), `src/db/schema.ts` (`otp_codes`, enums `otp_audience`/`otp_channel`), `drizzle/0002_otp_codes.sql` (additive, applied to the local DB), `src/db/seed.ts` (`wipe()`), `tools/setup-env.mjs`, `compose.yml`. Notes: `ops-otp.ts` exports `issueOtpWith`/`verifyOtpWith` over an `OtpStore` interface (the drizzle store holds the conditional `UPDATE … RETURNING`) so the rules can be unit-tested; `issueOtp` serialises per identifier with `pg_advisory_xact_lock` and sends only after the row commits; a wrong code also counts an attempt on unknown-account rows, so both behave alike; a missing or foreign challenge returns `expired`; `normaliseEmail` returns null for non-emails; `+` numbers must have 8–15 digits; `register()` logs the message and exits 1 on a bad config. Manual checks: #10 (prod + console exits 1 naming `OTP_DELIVERY`; missing pepper names `OTP_PEPPER`), #12 and #13 against the local DB (hash only, 5-minute TTL, same cooldown message for unknown and real, parallel submit gives `ok, used`, resubmit `used`), and #14 (append only, no values printed). The app container must be recreated to pick up the new `compose.yml` env. 2026-12-15 req-verifier (Mode B) verified #1–#16 and accepted the coder's deviations (see Verification log).; 2026-12-15 hardened in REQ-002 work: attempts incremented atomically before compare (verifier Mode B note). `OtpStore.addAttempt` became `claimAttempt` (`UPDATE … SET attempts = attempts + 1 WHERE id AND consumed_at IS NULL AND attempts < 5 RETURNING attempts`); the code is compared only when a try was claimed; `consume` now allows `attempts <= 5` because the try is already counted; every try counts (right ones too), reasons unchanged; new vitest cases: 12 parallel wrong guesses give 5 `wrong-code` and 7 `too-many-tries` (real and unknown accounts), and the 5th try can still be the right code. 2026-12-15 req-verifier (Mode B) re-checked the hardening: #13 still holds and REQ-001 stays `verified` (see Verification log).

### REQ-002: HR sign-in by OTP (work email or mobile)
- Status: verified
- Source: P-001, P-002   Priority: must
- Description: On `/login`, an HR user enters their work email or mobile. They get a 6-digit code by email or SMS and enter it to sign in. The password field and password check are gone from this screen and action. HR users get a mobile number field so they can use SMS. The SSO path is untouched.
- Acceptance criteria:
  1. Given an active tenant and an active HR user, when they enter their work email on `/login` and submit, then a code goes out by email (in dev, an `[otp-dev] … audience=hr tenant=<slug> channel=email` line in the app log), and the page shows a code step: "We sent a code to ad***@ardee.example". Entering that code signs them in to `/` with the `hrms_hr` session, as today. (manual)
  2. Given an HR user with a mobile on record, when they enter it in any accepted form (e.g. `9000009001` or `+91 90000 09001`), then the code goes by SMS (`channel=sms`) and sign-in works the same way. (manual)
  3. Given an email or mobile that matches no active HR user in this tenant, or matches a user in another tenant only, when submitted, then the page shows the same code step and message as for a real user. No code is sent, and any code entered fails with "Wrong or expired code." Input that is neither an email nor a mobile (`identifierKind` returns null) shows "Enter your work email or mobile number." and creates no code. (manual)
  4. Given a suspended tenant, when someone asks for a code or submits one, then they see "This company's HRMS is suspended. Contact ROQIT." No code is created or sent. (manual: suspend Demo Company in the platform console, try `demo.localhost:3100/login`)
  5. Given a wrong code, when submitted, then "Wrong or expired code." shows. After 5 wrong tries, that code no longer works even if right, and the user must ask for a new one. (manual)
  6. Given a code was sent under 60 s ago, when the user clicks "Send a new code", then they see "Wait N seconds before asking for a new code." The 6th request within 15 minutes is refused with "Too many codes. Try again in a few minutes." (manual)
  7. Given a successful sign-in, then `audit_log` gets one row for the tenant: actor = the user, `action: "login"`, `entity: "user"`, `details: {via: "otp", channel}`. The pending cookie is cleared. (manual: query `audit_log`)
  8. Given a code issued for tenant A, when it is submitted on tenant B's host, even with the same pending cookie copied over, then sign-in fails, because the cookie and the code row are both checked against the current tenant. (manual)
  9. Given Settings → HR users, when an HR Admin saves a user, then an optional Mobile field is saved, normalised with `normaliseMobile`. An invalid mobile, or one already used by another active HR user of the same tenant, is refused with a clear message. `saveUser`'s audit row includes the mobile. (manual, plus a vitest case for the input schema if extracted)
  10. Given `/login`, then the page has no password field, the employee link card reads "Open the phone app with your mobile number", and no HR sign-in action calls `verifyPassword` (`loginHr` is gone). `src/app/actions/auth.ts` still imports `src/lib/password.ts` for `loginEmployee` until REQ-003 removes it. In `SSO_ERRORS.off`, the trailing "Sign in with email and password." becomes "Sign in with a code below." That is a text-only change: the SSO messages, the `sso` param handling and `/api/sso` are otherwise unchanged (confirmed, P-002). (manual, plus `grep`)
  11. Given the seed, then each seeded HR user gets a mobile (`9000009001`, `9000009002` and so on; these don't clash with employees' `900000xxxx`). `out/demo-logins.txt` lists each HR user's email and mobile and says "sign in with a code; in dev the code is in `docker logs roqit-hrms-app`". It no longer lists HR passwords. (manual, after a `db:reset` the user has OK'd, because the seed writes the file only on a fresh seed)
  12. Given `tools/smoke.mjs`, then:
      - its `loginHr` helper enters the email, reads the newest `[otp-dev]` line matching that audience, tenant and identifier from `docker logs roqit-hrms-app`, and enters the code;
      - the `pw()` helper is removed;
      - the platform section's sign-ins as the new company's HR Admin (`admin@smoke.example` on `http://<slug>.localhost:3100/login`, both the first sign-in and the "suspended company's HR can't sign in" check) use the code too. The "New company" form still takes `adminPassword` until REQ-005.

      All HR smoke steps pass. (manual: `node tools/smoke.mjs`)
- Scope:
  - `src/app/actions/auth.ts`: replace `loginHr` with `requestHrCode(fd)`, `verifyHrCode(fd)` and `resendHrCode()`, keeping `logoutHr`.
  - `src/app/login/page.tsx`: two steps, identifier and code. The step is chosen by `readOtpPending("hr", tenant.id)`. "Use a different email or mobile" clears the pending cookie.
  - `src/db/schema.ts` `users`: add `mobile text not null default ''`, plus migration `drizzle/0003_*.sql`.
  - `src/lib/ops-settings.ts` (`userInput`, `saveUser`) and `src/app/(hr)/settings/users/page.tsx` (`UserFields`: the Mobile field).
  - `src/db/seed.ts` (HR mobiles, the demo-logins text for HR) and `tools/smoke.mjs`.
  - Reuses REQ-001 (`issueOtp`, `verifyOtp`, the pending cookie), `currentTenant` and `setSession` from `src/lib/session.ts`, and `audit` from `src/lib/audit.ts`.
  - Role: HR users (`hr_admin`, `unit_hr`). Route: `/login`.
- Out of scope:
  - Removing the HR "Set password" form and the `password_hash` column (REQ-005). Until then that form still exists but no sign-in uses it.
  - The ROQIT SSO route and `sso` switch (confirmed, P-002).
  - The employee and platform sign-ins.
- Open questions:
- History: 2026-12-15 created from P-001; 2026-12-15 P-002 confirmed SSO stays unchanged; 2026-12-15 req-verifier made these changes: #3 now covers invalid input; #10 is about the action, not the file import; #12 now covers the new-company HR Admin sign-ins in the smoke platform section, which would otherwise break.; 2026-12-15 req-coder implemented it. Files: `src/app/actions/auth.ts` (`loginHr` replaced by `requestHrCode`, `verifyHrCode`, `resendHrCode`, plus `cancelHrCode` for "Use a different email or mobile"; `logoutHr` kept; `password.ts` still imported for `loginEmployee` only), `src/app/login/page.tsx` (identifier and code steps, chosen by `readOtpPending("hr", tenant.id)`; SSO `off` text changed only), `src/db/schema.ts` (`users.mobile`), `drizzle/0003_hr_user_mobile.sql` (additive, applied to the local DB), `src/lib/ops-settings.ts` (`userInput.mobile`, normalised; refuses an invalid mobile or one another active HR user of the tenant has; the audit `details` include it), `src/app/actions/hr.ts` (`saveUserAction` passes the mobile), `src/app/(hr)/settings/users/page.tsx` (Mobile field), `src/lib/otp.ts` (`sameMobile`, `optionalMobile`), `src/lib/ops-otp.ts` (`challengeInfo`: the identifier and channel of a pending challenge, scoped by audience and tenant), `src/lib/hr-login.test.ts` (10 tests: #1–#3 identifier handling and masking, #2 mobile matching, #9 the Mobile field and `userInput` schema), `src/db/seed.ts` (HR mobiles 9000009001–9000009005, numbered across both tenants; HR users seeded without a password; demo-logins HR lines and the code note), `tools/smoke.mjs`. Notes: the masked identifier for "We sent a code to …" is read from the `otp_codes` row via `challengeInfo`, so the REQ-001 cookie `{c, k, t, exp}` is unchanged; resend also takes the identifier from that row and looks the user up again; the code step does not reveal whether the account exists (unknown identifiers get the same step, a stored row, no send); if two active HR users share a mobile, neither gets a code (saving refuses it, so only possible via SQL); a successful sign-in also needs the user still active. Seed: `npm run db:seed` on an already seeded DB now runs an idempotent `backfillHrMobiles()`. It fills empty `users.mobile` for the sample HR users (skipping any clash) and rewrites the HR lines of `out/demo-logins.txt`. It ran on the local DB (5 filled, then 0 the second time), so #11 holds without a `db:reset`. Manual checks (curl against :3100 and demo.localhost:3100, codes read from `docker logs`): #1 email sign-in to `/`; #2 `+91 90000 09002` goes by SMS and signs in; #3 unknown email and a Demo-only HR mobile on Ardee both show the masked code step, send nothing and the code fails; invalid input gets its message and no row; #4 with Demo suspended (via SQL, then set back to active), request, verify and resend all show the suspended message and create no code; #5 five wrong tries, then the right code fails (attempts = 5); #6 resend under 60 s gives "Wait 59 seconds…"; resends after 60 s work; the 6th code in 15 minutes gives "Too many codes…"; #7 audit rows `{via: otp, channel: email|sms}`, pending cookie cleared; #8 an Ardee code and pending cookie copied to the Demo host give "Wrong or expired code." and the code still works on Ardee; #9 invalid mobile refused, clash refused naming the other user, valid saved as `+919000009004` and in the audit; #10 grep shows no `loginHr`, and `verifyPassword` only in `loginEmployee` and platform. Not run: #12 `node tools/smoke.mjs`, because the puppeteer-core path it imports (`C:/roqit/local/ardee-engineering/...`) is missing on this machine. Its `loginHr` reuses a session already signed in during the same run, to stay under the cooldown and the 15-minute limit (admin@ardee signs in 8 times). 2026-12-15 req-verifier (Mode B) verified #1–#11 and the code side of #12; the `node tools/smoke.mjs` run (#12 "All HR smoke steps pass") is an outstanding manual step for a machine with puppeteer-core (see Verification log). 2026-12-15 req-verifier (Mode B, REQ-003 check) re-checked REQ-002 after the HR and employee actions began sharing `tryIssue` (now a thin wrapper over `tryIssueOtp` in `src/lib/ops-otp.ts`). Behaviour is unchanged, and an email sign-in as unit2.hr@ardee.example worked. REQ-002 stays `verified`.

### REQ-003: Employee phone sign-in by mobile OTP
- Status: verified
- Source: P-001, P-003   Priority: must
- Description: On `/m/login`, an employee enters the mobile number HR has on record and gets an SMS code to sign in. Employee ID + password sign-in is gone. The `employee-app` switch still applies. Because an employee with no mobile can no longer sign in, HR gets a reminder on the employee page and a "Missing mobile" filter on the Employees list (P-003).
- Acceptance criteria:
  1. Given an active tenant with `employee-app` on, and an active employee whose mobile is `9000000001` (AE1001 in the seed), when they enter `9000000001` on `/m/login` and then the code from the SMS (or from the `[otp-dev] audience=emp channel=sms` log line in dev), then they are signed in to `/m` with the `hrms_emp` session, as today. The match compares normalised forms (`normaliseMobile`) of the entered and the stored mobile, so mobiles saved before this change in another form (e.g. `9000000001` vs `+91 90000 00001`) still match. (manual, plus a vitest case for the pure matcher)
  2. Given `employee-app` is off for the tenant, when someone asks for or submits a code, then they see "The employee app is not on for your company. Ask HR." No code is created. (manual: switch it off in the platform console)
  3. Given a suspended tenant, then they see "This company's HRMS is suspended." No code is created. (manual)
  4. Given a mobile that matches no active employee of this tenant (inactive employees such as the seed's 17th, other tenants' employees, or no match at all), then the page acts as in REQ-002 #3: same message, no code sent, and the code fails. (manual)
  5. Given the same mobile on two employees in different tenants (the seed's Ardee AE1001 and Demo DM1001 are both `9000000001`), when it is used on each tenant's host, then each signs in to that tenant's own employee only. (manual)
  6. Given two active employees in one tenant who share a normalised mobile, when the mobile is used, then sign-in is refused with "This mobile is on more than one employee. Ask HR to fix it." No code is sent. (manual: set it up via SQL)
  7. Given HR saves an employee or imports a sheet, when an active employee's mobile, once normalised, equals another active employee's mobile in the same tenant, then the save or import is refused with a message naming the Employee IDs. An empty mobile is still allowed. (manual, plus a vitest case for a pure duplicate check over import rows)
  8. Given wrong codes, cooldown and limits, then they work as in REQ-002 #5 and #6. (manual)
  9. Given a successful sign-in, then `audit_log` gets a row: actor = the employee, `action: "login"`, `entity: "employee"`, `employeeId`, `details: {via: "otp", channel: "sms"}`. (manual)
  10. Given `/m/login`, then the page has no Employee ID or password fields. It asks for "Mobile number" (`type="tel"`, `inputMode="numeric"`, `autoComplete="tel"`), has a 6-digit code step (`inputMode="numeric"`, `autoComplete="one-time-code"`), and its footer reads "Mobile changed? Ask HR to update it." The `employee-app` description in `src/lib/features.ts` reads "Employees sign in on the phone with a code sent to their mobile and see their own attendance." `src/app/actions/auth.ts` no longer imports `src/lib/password.ts`. (manual, plus `grep`)
  11. Given `out/demo-logins.txt`, then the employee lines give mobiles (e.g. AE1001 `9000000001`, AE1063 `9000000063`, DM1001 `9000000001` on the demo host) and no longer give the employee password. In `tools/smoke.mjs`:
      - the top-level `ardeeEmpPw` and `demoEmpPw` regexes are removed (left in, they would throw at start once the file has no employee password);
      - every inline `/m/login` step (AE1063 and DM1001) enters the mobile and reads the code from the logs.

      (manual: `node tools/smoke.mjs`)
  12. Given an employee's page in HR with `employee-app` on, then a short note reads "Signs in on the phone with a code sent to <masked mobile>". If the mobile is empty or `normaliseMobile` rejects it, the note instead reads "No mobile on record: add one so they can sign in on the phone." (Until REQ-005, the old "Phone app password" card is still on the page too.) (manual: clear an employee's mobile on the form)
  13. Given the HR Employees list (`/employees`) with `employee-app` on, then a "Missing mobile" filter (query `mobile=missing`) shows only the employees whose mobile is empty or rejected by `normaliseMobile`. It combines with the existing unit, category, status and text filters, and keeps Unit HR to their own unit. When the filter is off, the list is unchanged. With `employee-app` off, the filter is not shown. (manual: clear AE1002's mobile, then `/employees?mobile=missing` lists AE1002 and no one with a valid mobile; plus a vitest case for a pure `hasUsableMobile(mobile)` helper)
- Scope:
  - `src/app/actions/auth.ts`: replace `loginEmployee` with `requestEmployeeCode`, `verifyEmployeeCode` and `resendEmployeeCode`, keeping `logoutEmployee`.
  - `src/app/m/login/page.tsx`.
  - `src/lib/ops-employees.ts` (`saveEmployee`, `importEmployees`: the duplicate-mobile check). A pure helper for the duplicate check goes in `src/lib/otp.ts` or `ops-employees.ts`, with its test.
  - `src/lib/features.ts` (description only), `src/db/seed.ts` (the demo-logins employee lines) and `tools/smoke.mjs`.
  - `src/app/(hr)/employees/[id]/page.tsx` (the mobile note, in the `f["employee-app"]` block) and `src/app/(hr)/employees/page.tsx` (the "Missing mobile" filter, next to the existing `status` and `cat` filters).
  - `employees.mobile` already exists. No schema change.
  - Reuses REQ-001 and `tenantConfig(tenant.id).features["employee-app"]` from `src/lib/session.ts`.
  - Role: employees. Routes: `/m/login`, `/m`.
- Out of scope:
  - ~~Sign-in by email for employees.~~ Reversed by P-015: employees can also sign in by work email, specified in REQ-024.
  - Removing the "Phone app password" card on the employee page, and the `password_hash` column (REQ-005).
  - An employee changing their own mobile.
  - Rewriting stored mobiles in bulk. Matching normalises at read time instead.
- Open questions:
- History: 2026-12-15 created from P-001; 2026-12-15 changed by P-003 (added #12, the no-mobile reminder, moved here from REQ-005 #1, and #13, the "Missing mobile" filter); 2026-12-15 req-verifier made these changes: #1 matches normalised stored mobiles; #10 now covers removing the `auth.ts` password import; #11 now covers the smoke top-level password regexes (there is no `phoneLogin` helper in `tools/smoke.mjs`; the sign-ins are inline).; 2026-12-15 req-coder implemented it. Files: `src/app/actions/auth.ts` (`loginEmployee` replaced by `requestEmployeeCode`, `verifyEmployeeCode`, `resendEmployeeCode`, plus `cancelEmployeeCode` for "Use a different mobile"; `logoutEmployee` kept; the HR and employee actions share one `tryIssue` helper; `password.ts` is no longer imported), `src/app/m/login/page.tsx` (mobile and code steps, chosen by `readOtpPending("emp", tenant.id)`; the masked mobile is read from the code row via `challengeInfo`, as for HR), `src/lib/otp.ts` (`hasUsableMobile`, `mobileClashes`, `mobileClashMessage`), `src/lib/emp-login.test.ts` (11 tests: #1 the normalised matcher, #7 the duplicate check over import rows, #12/#13 `hasUsableMobile`), `src/lib/ops-employees.ts` (`saveEmployee` and `importEmployees` refuse a mobile that, normalised, another active employee of the tenant has, naming the Employee IDs; empty mobiles allowed; only clashes involving the saved or imported Employee IDs block, so an older clash elsewhere doesn't), `src/lib/features.ts` (description), `src/app/(hr)/employees/[id]/page.tsx` (the mobile note, its own block above the "Phone app password" card so REQ-005 can drop the card alone), `src/app/(hr)/employees/page.tsx` ("Mobile" select with "Missing mobile", `?mobile=missing`, only with `employee-app` on; filtered after the SQL filters and before the 1,000-row limit), `src/db/seed.ts` (employees seeded without a password; demo-logins employee lines give mobiles, plus an employee code note), `tools/smoke.mjs` (`ardeeEmpPw`/`demoEmpPw` removed; a `loginEmp` helper enters the mobile and reads the `audience=emp` code from the logs; all 7 `/m/login` steps use it). Notes: no schema change; a mobile on two active employees of the tenant is refused before a code row is created (so #6 does reveal that the mobile is on record, as the criterion asks); `requestEmployeeCode` with input `normaliseMobile` rejects shows "Enter your mobile number." and creates no code; a sign-in also needs the employee still active; like HR, the smoke helper reuses an `hrms_emp` session from earlier in the run to stay under the cooldown and limit. Seed: `npm run db:seed` on the seeded DB now also rewrites the employee lines of `out/demo-logins.txt` in the existing idempotent backfill (ran twice locally; the second run left the file byte-identical; no employee password line remains). No data change was needed: the seed mobiles were already there. Manual checks (node driving the forms on 127.0.0.1:3100 with Host `demo.localhost:3100` for Demo; codes read from `docker logs`, never printed): #1 `+91 90000 00001` on Ardee signs in AE1001 (`channel=sms`, `hrms_emp` set, pending cookie cleared); #5 `9000000001` on Demo signs in DM1001; #9 both audit rows `login`/`employee`/`employee_id` set/`{via: otp, channel: sms}`; #4 unknown mobile, inactive AE1017 and an Ardee-only mobile on Demo all show the masked code step, store a row, send nothing, and the code fails; #2 and #3 (Demo switch off / Demo suspended via SQL, then set back) show their messages on request and on submitting a right code, with no new row; #6 (AE1005 set to `+91 90000 00006` via SQL, then restored) refused with the message, no row, no send; #7 against the real `saveEmployee`/`importEmployees` in the container: AE1002 with AE1003's mobile, an import row with AE1001's mobile, and two import rows sharing one mobile are all refused naming the IDs, nothing written; #8 five wrong codes then the right one all give "Wrong or expired code." (attempts 5), resend at once gives "Wait 59 seconds…", and the 6th code in 15 minutes is refused with "Too many codes…"; #10 page fields and footer checked in the HTML, `grep` shows no `password` in `auth.ts`, no `loginEmployee` anywhere; #12 AE1003 shows "Signs in on the phone with a code sent to +91 ******0003", an empty mobile (AE1002) and `12345` (AE1050) show the no-mobile note (both set via SQL, then restored); #13 `/employees?mobile=missing` lists only AE1002 and AE1050, combines with `q` and `status`, Unit HR (U1) sees only AE1002, and with `employee-app` off (Demo) the filter is hidden and the param ignored. Not run: #11 `node tools/smoke.mjs` (the puppeteer-core path it imports is missing on this machine, as for REQ-002); `node --check` passes. Left out (outside Scope): README.md "Sign-in" still says employees use Employee ID + password (and HR email + password, from REQ-002); the import page still says "Phone passwords are not in the file" (REQ-005). 2026-12-15 req-verifier (Mode B) verified #1–#10, #12, #13 and the code side of #11. The `node tools/smoke.mjs` run (#11) is an outstanding manual step for a machine with puppeteer-core, as for REQ-002 (see Verification log). 2026-12-16 changed by P-015. "Out of scope: sign-in by email for employees" is reversed: employees can also sign in to `/m` with a work email on their employee record (user confirmed "New work email" and "One combined field"). The new work is in REQ-024 (`ready`), which supersedes these parts of REQ-003 once built:
  - #9: the audit `channel` comes from the challenge (`"email"` or `"sms"`), no longer always `"sms"` (REQ-024 #13);
  - #10: the field becomes "Mobile number or email" (`type="text"`, `inputMode="email"`, `autoComplete="username"`), the link "Use a different email or mobile", the footer "Email or mobile changed? Ask HR to update it.", and the `employee-app` description "…to their mobile or email…" (REQ-024 #7, #14);
  - #12: the employee-page note also covers email (REQ-024 #5);
  - #11: the smoke `loginEmp` also takes an email (REQ-024 #16).

  The mobile path itself (#1–#8, #13) is unchanged. REQ-003 stays `verified` for what it built; req-verifier re-checks #9, #10 and #12 against REQ-024 when REQ-024 is verified.

### REQ-004: Platform console sign-in by email OTP
- Status: verified
- Source: P-001, P-003   Priority: must
- Description: ROQIT staff sign in to `/platform/login` with their email and a code sent by email. There is no tenant and no password. Each sign-in is audited in a new `platform_audit` table, because `audit_log` needs a tenant (confirmed, P-003).
- Acceptance criteria:
  1. Given the platform host (`127.0.0.1:3100` or `admin.localhost:3100`) and an active platform admin, when they enter `ops@roqit.example` and then the emailed code (or the `[otp-dev] audience=platform tenant=platform channel=email` log line in dev), then they reach `/platform` with the `hrms_platform` session, as today. (manual)
  2. Given a tenant host, then `/platform/login` is still a 404, and the request and verify actions redirect to `/login` without creating a code. (manual)
  3. Given an unknown or inactive platform email, then the page acts as in REQ-002 #3. (manual)
  4. Given a platform code row, then its `tenant_id` is null and its audience is `platform`. A code issued for an HR or employee sign-in can never verify here, and a platform code can't verify there. (manual)
  5. Given wrong codes, cooldown and limits, then they work as in REQ-002 #5 and #6. (manual)
  6. Given a successful sign-in, then the new table `platform_audit` (confirmed, P-003) gets a row with `actor_id` = the admin, `actor_name`, `action: "login"` and `details: {via: "otp", channel: "email"}`. (manual)
  7. Given `/platform/login`, then it has no password field. `loginPlatform` is replaced, and `src/app/actions/platform.ts` no longer imports `verifyPassword`. (manual, plus `grep`)
  8. Given `out/demo-logins.txt`, then the platform line shows `ops@roqit.example` and how to get a code, with no password. In `tools/smoke.mjs`, the `platformPw` regex is removed and the platform console sign-in (`ops@roqit.example` on `127.0.0.1:3100/platform/login`) uses the code from the logs. The "not on a company's address" 404 check stays. (manual: `node tools/smoke.mjs`)
- Scope:
  - `src/app/actions/platform.ts`: `requestPlatformCode`, `verifyPlatformCode` and `resendPlatformCode`, keeping `logoutPlatform`.
  - `src/app/platform/login/page.tsx`.
  - `src/db/schema.ts`: new `platform_audit` table (confirmed, P-003) (`id`, `at`, `actor_id` uuid null, `actor_name`, `action`, `details` jsonb), plus migration `drizzle/0004_*.sql`. Add it to the seed `wipe()`.
  - A small `platformAudit(db, actor, e)` helper in `src/lib/audit.ts`.
  - `setPlatformSession`, `getPlatformAdmin` and `isPlatformHost` in `src/lib/session.ts` and `src/lib/tenant-host.ts`.
  - `src/db/seed.ts` (the platform line) and `tools/smoke.mjs`.
  - Reuses REQ-001 with `tenantId: null`, `audience: "platform"` and pending cookie `hrms_otp_platform`.
  - Role: ROQIT platform staff.
- Out of scope:
  - Moving the console's existing tenant actions (create, switch, suspend) into `platform_audit`. They keep writing to the tenant's `audit_log`.
  - SMS for platform staff.
  - Removing the HR Admin password fields from the console (REQ-005).
- Open questions:
- History: 2026-12-15 created from P-001; 2026-12-15 changed by P-003 (`platform_audit` confirmed); 2026-12-15 req-verifier made #8 testable by naming the smoke steps.; 2026-12-15 req-coder implemented it. Files: `src/app/actions/platform.ts` (`loginPlatform` replaced by `requestPlatformCode`, `verifyPlatformCode`, `resendPlatformCode`, plus `cancelPlatformCode` for "Use a different email", as for HR and employees; `logoutPlatform` kept; every sign-in action first checks `isPlatformHost` and redirects to `/login` otherwise; `verifyPassword` no longer imported), `src/app/platform/login/page.tsx` (email and code steps, chosen by `readOtpPending("platform", PLATFORM_KEY)`; the masked email is read from the code row via `challengeInfo`; no password field), `src/db/schema.ts` (`platformAudit`: `id`, `at`, `actor_id` uuid null, `actor_name`, `action`, `details` jsonb, plus an index on `at`), `drizzle/0004_platform_audit.sql` (CREATE TABLE and CREATE INDEX only; applied to the local DB with `db:migrate`), `src/lib/audit.ts` (`platformAudit(db, actor, e)`), `src/lib/ops-otp.ts` (`tryIssueOtp`: the old `tryIssue` from `auth.ts`, moved so both action files share it; `auth.ts` now calls it), `src/app/actions/auth.ts` (uses `tryIssueOtp`; no behaviour change), `src/lib/platform-login.test.ts` (10 tests: #1 the dev log line, #3 unknown email and email-only input, #4 tenant null/audience platform and both cross-audience directions, #5 wrong codes, cooldown and limit, #6 the `platformAudit` row), `src/lib/otp-mem-store.ts` (the in-memory OTP store and capturing sender, moved out of `otp.test.ts` so both test files use it), `src/lib/otp.test.ts` (imports it), `src/db/seed.ts` (`platform_audit` added to `wipe()`; the platform admin is seeded without a password, so the now-unused `hashPassword` import, `password()` helper and `randomBytes` import are gone; the platform line reads "ops@roqit.example: sign in with a code sent to this email; in dev the code is in `docker logs roqit-hrms-app` ([otp-dev] audience=platform)"; the idempotent backfill also rewrites the old `ops@roqit.example / …` line), `tools/smoke.mjs` (`platformPw` regex removed; the console sign-in enters the email and reads the `audience=platform tenant=platform` code from the logs; the tenant-host 404 check kept). Notes: no `setPlatformSession`, `getPlatformAdmin` or `isPlatformHost` change was needed. The existing `platform_admins.password_hash` value is left in the DB (REQ-005 drops the column). Seed: `npm run db:seed` on the seeded DB rewrote the platform line of `out/demo-logins.txt` (ran twice; the second run left the file byte-identical; no `ops@roqit.example / …` line remains). Manual checks (node over HTTP on 127.0.0.1:3100 with a Host header for tenant hosts, posting the forms as a no-JS browser would; codes read from `docker logs`, never printed): #1 `ops@roqit.example` gets an `[otp-dev] audience=platform tenant=platform channel=email` line, the code step shows "op***@roqit.example", the code signs in (303 to `/platform`, `hrms_platform` set, `hrms_otp_platform` cleared), `/platform` lists both companies, and `/platform/login` then redirects to `/platform`; `admin.localhost:3100/platform/login` gives 200; #2 on `demo.localhost` and `ardee-engineering.localhost` the page is a 404 and request and verify redirect to `/login`, with no new code row and no pending cookie; #3 an unknown email (`nobody@roqit.example`) and an inactive admin (ops set inactive via SQL, then back to active) both show the same masked code step, store a row with `subject_id` null and send nothing, and any code fails with "Wrong or expired code."; a mobile typed as the email gives "Enter your email." with no row; #4 the row has `tenant_id` null, audience `platform`, channel `email`; against the real DB store (`verifyOtp` run inside the container), the platform code is refused as hr/emp (null and Ardee tenant) and as platform with the Ardee tenant, attempts staying 0, and an HR code for `unit1.hr@ardee.example` is refused as platform; #5 five wrong codes, then the right one, all give "Wrong or expired code." (attempts 5); resend at once gives "Wait 60 seconds…"; after 61 s resend gives "We sent a new code."; the 6th request in 15 minutes gives "Too many codes. Try again in a few minutes." and refused requests store no row; a used code fails; #6 `platform_audit` has the row (`actor_id` = ops, "ROQIT Ops", `login`, `{"via": "otp", "channel": "email"}`), and no `audit_log` row was written; #7 grep: no `verifyPassword` in `platform.ts`, no `loginPlatform` in `src` or `tools`, no "password" in the login page. Not run: #8 `node tools/smoke.mjs` (the puppeteer-core path it imports is missing on this machine, as for REQ-002 and REQ-003); `node --check` passes. Left out (REQ-005): the console's "HR Admin's first password" and tenant-page password fields, the `createTenantAction` "email and password" message, and the `password_hash` columns. 2026-12-15 req-verifier (Mode B) verified #1–#7 and the code side of #8. The `node tools/smoke.mjs` run (#8) is an outstanding manual step for a machine with puppeteer-core, as for REQ-002 and REQ-003 (see Verification log).

### REQ-005: Remove passwords everywhere, and drop the password_hash columns
- Status: implemented
- Source: P-001, P-002   Priority: must
- Description: After REQ-002 to REQ-004, nothing signs in with a password. This REQ removes every screen, action, rule and seed line that sets, resets or shows a password, and drops the three `password_hash` columns with a new migration. The column drop is done in this same REQ, as its last step, after all code using the columns is gone.
- Acceptance criteria:
  1. Given an employee's page with `employee-app` on, then the "Phone app password" card and form are gone. Only the mobile note from REQ-003 #12 remains. (manual)
  2. Given Settings → HR users, then the "Set password" form is gone. The subtitle no longer mentions passwords: "People who can sign in to HRMS with a code sent to their work email or mobile. With the ROQIT sign-in switch on, their ROQIT email must match." The SSO behaviour is not changed (confirmed, P-002). (manual)
  3. Given the employee import page, then the line "Phone passwords are not in the file…" now reads "Employees sign in on the phone with the Mobile in this file." (manual)
  4. Given the platform console's "New company" form, then the "HR Admin's first password" field is gone, and `createTenant` creates the HR Admin without a password. The success message reads "Company created. The HR Admin signs in with a code sent to their email." (manual)
  5. Given the tenant page's HR Admin form, then the "Password" field is gone and the email label reads "Email". `upsertTenantAdmin` adds a new HR Admin, or makes an existing user an active HR Admin, and audits `user.add` or `user.hr_admin`; it no longer audits `user.password`. (manual)
  6. Given the codebase, when grepping `src/` and `tools/` for `password`, `passwordHash`, `hashPassword`, `verifyPassword` or `MIN_PASSWORD_LENGTH`, then nothing matches. The exceptions are `DB_PASSWORD` in `tools/setup-env.mjs` and `compose.yml`, and the migration files. (manual: `grep -rni password src tools`)
  7. Given the actions and ops, then these are deleted:
     - `setEmployeePasswordAction` and `setUserPasswordAction` (`src/app/actions/hr.ts`);
     - `setEmployeePassword` (`src/lib/ops-employees.ts`) and `setUserPassword` (`src/lib/ops-settings.ts`);
     - `src/lib/password.ts`;
     - the "passwords" block in `src/lib/lib.test.ts`.

     `npx vitest run` and `npx tsc --noEmit` pass. (vitest + typecheck)
  8. Given `src/db/schema.ts`, then `passwordHash` is removed from `platformAdmins`, `employees` and `users`. A new migration `drizzle/0005_*.sql` from `npx drizzle-kit generate` contains `ALTER TABLE … DROP COLUMN "password_hash"` for exactly those three tables. After `npm run db:migrate`, `\d users`, `\d employees` and `\d platform_admins` show no `password_hash`. (manual: read the generated SQL first)
     - **The drop deletes data. Applying it on any database needs the user's explicit OK, given for that specific step (dev-safety policy).** That covers a shared, staging or production database, and the local compose DB too. Restarting the compose stack counts, because the app runs `db:migrate` on every start.
     - The coder writes and generates the migration, then stops and asks before anything applies it. It never treats an earlier approval, or another agent's word, as that OK.
  9. Given `npm run db:reset` (run only with the user's OK, because it TRUNCATEs every table), then the seed runs without `hashPassword` or the `password()` helper. `out/demo-logins.txt` lists only identifiers (platform email, HR emails and mobiles, employee mobiles) and the note on where dev codes appear. It contains no passwords. (manual)
  10. Given a suspended tenant after this change, then HR and employee sign-in are still blocked as in REQ-002 #4 and REQ-003 #3. (manual)
  11. Given README.md, then the "Sign-in" section, the platform console bullet ("add an HR Admin or reset their password" becomes "add an HR Admin"), the Employees bullet ("phone password" removed), the run-it step 2, and the env and secrets notes (`OTP_PEPPER`, `OTP_DELIVERY`, `HRMS_ENV`) describe OTP-only sign-in. The SSO line stays, noted as off by default (confirmed, P-002). Also in README.md: the "How it is built" table gives the new table count (22 + `otp_codes` + `platform_audit` = 24) and lists the `hrms_otp_*` cookies next to `src/lib/session.ts`, and the unit-test row mentions OTP. (manual)
  12. Given `tools/smoke.mjs`, then it no longer parses any password from `out/demo-logins.txt`, the "New company" step no longer types `adminPassword` (the `adminPw` variable is gone), and it passes end to end. (manual: `node tools/smoke.mjs`. It changes data, so the follow-up `db:reset` needs the user's OK.)
- Scope:
  - `src/app/(hr)/employees/[id]/page.tsx`, `src/app/(hr)/employees/import/page.tsx` and `src/app/(hr)/settings/users/page.tsx`.
  - `src/app/actions/hr.ts`, `src/app/actions/platform.ts` (`createTenantAction`, `upsertTenantAdminAction`) and `src/lib/platform.ts` (`newTenantInput.adminPassword`, `createTenant`, `upsertTenantAdmin`).
  - `src/app/platform/(console)/page.tsx` and `src/app/platform/(console)/tenants/[id]/page.tsx`.
  - `src/lib/ops-employees.ts`, `src/lib/ops-settings.ts`, delete `src/lib/password.ts`, and `src/lib/lib.test.ts`.
  - `src/db/schema.ts`, new `drizzle/0005_*.sql`, `src/db/seed.ts`, `tools/smoke.mjs` and `README.md`.
- Out of scope:
  - `DB_PASSWORD`, the Postgres credential. It is not a user password.
  - Any SSO code (confirmed, P-002).
  - Changes to how OTP works (REQ-001).
- Open questions:
- History: 2026-12-15 created from P-001; 2026-12-15 P-002 confirmed SSO stays unchanged (the user-facing text in #2 only removes password wording); 2026-12-15 changed by P-003 (#1: the mobile note moved to REQ-003 #12); 2026-12-15 req-verifier made these changes: #8 now requires the user's explicit OK before the DROP is applied to any database, local included (it used to say local `db:reset` was fine, which the dev-safety policy doesn't allow); #9 and #12 gate `db:reset`; #11 now covers the README table count and cookies; #12 now covers `adminPw`. 2026-12-15 req-coder implemented it. Files: `src/app/(hr)/employees/[id]/page.tsx` ("Phone app password" card removed; the REQ-003 mobile note stays), `src/app/(hr)/settings/users/page.tsx` ("Set password" form removed; #2 subtitle), `src/app/(hr)/employees/import/page.tsx` (#3 line), `src/app/actions/hr.ts` (`setEmployeePasswordAction` and `setUserPasswordAction` deleted), `src/lib/ops-employees.ts` (`setEmployeePassword` deleted), `src/lib/ops-settings.ts` (`setUserPassword` deleted), `src/lib/password.ts` (deleted), `src/lib/lib.test.ts` ("passwords" block removed; SSO tests untouched), `src/lib/platform.ts` (`newTenantInput.adminPassword` gone; `createTenant` inserts the HR Admin with no secret; `upsertTenantAdmin(db, admin, tenantId, {email, name})` makes an existing user an active HR Admin and audits `user.hr_admin`, or adds one and audits `user.add`), `src/app/actions/platform.ts` (form fields dropped; #4 message), `src/app/platform/(console)/page.tsx` and `src/app/platform/(console)/tenants/[id]/page.tsx` (fields removed; label "Email"), `src/db/schema.ts` (`passwordHash` removed from `platformAdmins`, `employees`, `users`), `drizzle/0005_drop_password_hash.sql` plus `drizzle/meta/0005_snapshot.json` and the journal entry (generated with `drizzle-kit generate --name drop_password_hash`; exactly `ALTER TABLE "employees" DROP COLUMN "password_hash"`, the same for `platform_admins` and `users`), `src/db/seed.ts` (`hashPassword`, `password()` and `randomBytes` were already gone in REQ-004; only comments reworded so the #6 grep is clean), `tools/smoke.mjs` (`adminPw` and the `adminPassword` step removed; `node --check` passes), `README.md` (#11: OTP/env note, run-it step 2 with how dev codes are read from `docker logs roqit-hrms-app`, Sign-in section for HR, employees and console, SSO line noted off by default, console and Employees bullets, 24 tables, `hrms_otp_*` cookies, unit-test row), `src/lib/no-secrets-left.test.ts` (new, 2 tests: the #6 grep over `src/` and `tools/` and no hash column in the schema). Added from verifier notes: saving an HR user redirected with `ok=<user id>` (`saveUser` returns the id and `runAndRedirect` shows any returned string); `saveUserAction` now wraps the call so "User saved." shows, and `saveUnitAction` had the same bug and is fixed the same way ("Unit saved."); stale password wording in the Settings → HR users subtitle, the import page, the README Sign-in section and the console's "Give the HR Admin their email and password" message. **The DROP migration `drizzle/0005_drop_password_hash.sql` was generated and NOT applied: it needs the user's explicit OK (it deletes data; restarting the app container applies it). The code no longer reads or writes `password_hash`, so it works before and after.** Checks: `docker exec roqit-hrms-app npx vitest run` 10 files, 161 tests pass; `npx tsc --noEmit` exit 0; `grep -rni password src tools` finds only `DB_PASSWORD`. Manual (HTTP forms on 127.0.0.1:3100; codes read from `docker logs`, never printed): admin@ardee.example signed in by code; #2 subtitle shown, no "Set password" form; saving a user redirects with `ok=User saved.` and saving a unit with `ok=Unit saved.`; #3 line shown; #1 employee page has no password card and shows the mobile note; ops@roqit.example signed in to the console after its 15-minute window; #4 the New company form has no password field; #5 the tenant page has no password field and the label reads "Email"; `createTenant` and `upsertTenantAdmin` run in a rolled-back transaction in the container: HR Admin created with no secret, audits `user.hr_admin` (existing) and `user.add` (new), a new one without a name is refused, nothing persisted. Not run: #8's after-`db:migrate` check and #9/#12 (`db:reset` and `node tools/smoke.mjs` are gated, and the puppeteer-core path is missing here); #10 not re-run, since the suspended-tenant guards in the sign-in actions are unchanged; the console's "Company created" message was checked in code, not by creating a company.

### REQ-006: Real email and SMS OTP providers
- Status: draft
- Source: P-003   Priority: must-before-deploy
- Description: Before HRMS is deployed anywhere real, OTP codes must go out through real providers, not the dev console sender. The candidates follow Roqit: Resend or Amazon SES for email, and MSG91 for SMS. This REQ adds those senders behind REQ-001's `OtpSender` interface, chosen by `getSender(env)`.
- Acceptance criteria (draft, to be finished once the providers are chosen):
  1. Given `OTP_DELIVERY` set to the chosen provider(s) and its credentials in env, when a code is issued, then it goes out by the provider's email or SMS API. Nothing is written to stdout. (manual against the provider's sandbox)
  2. Given a production env (`HRMS_ENV=production` or `COOKIE_SECURE=1`) with the provider configured, then `assertOtpDeliveryConfig` passes and the app starts. With a provider credential missing, it fails to start, naming the env var but not its value. (vitest)
  3. Given a provider error or timeout, then the user sees the same "We sent a code" step (so nothing about the account leaks), and the failure is logged without the code or the full identifier. (vitest with a failing sender stub)
  4. Given the SMS text, then it follows the provider's DLT template rules for India, where MSG91 applies. (manual)
- Scope: new senders in `src/lib/otp-delivery.ts` (or one file per provider beside it), env keys in `compose.yml` and `tools/setup-env.mjs` (placeholders only, never real secrets), and the README env notes. No change to `issueOtp`, `verifyOtp` or the screens.
- Out of scope: per-IP rate limits; changing the OTP rules.
- Open questions:
  1. Which providers, and whose accounts: Resend or SES for email, MSG91 for SMS? Does it reuse Roqit's accounts, sender domain and DLT templates, or get new ones?
  2. Where do the provider secrets live in deploy (e.g. AWS Secrets Manager)?
- History: 2026-12-15 created from P-003 (providers deferred to before deploy).

### Working decisions for job roles and leave for all (REQ-007 to REQ-011)

These come from P-004, P-005 and P-007 and apply to REQ-007 to REQ-011. P-005 and P-007 hold the user's answers and are binding.

- **Roles are job roles, not access roles (confirmed, P-005).** A role is a job title in a tenant-defined hierarchy (e.g. Plant Head → Supervisor → Operator). HR Admin / Unit HR access (`hr_role`, `src/lib/scope.ts`, `assertAdmin`, `allowedUnitIds`) and REQ-002's `hrms_hr` session stay exactly as they are.
- **Roles suggest the reporting manager; HR can change it (confirmed, P-005).** `employees.manager_id` stays the one source for the org chart, `activeManagerOf` and approvals. Approval stays one step: the active reporting manager when `managers` is on, else HR.
- **Every category can apply for leave, HR staff can apply through a link to their employee record, and applying is not gated by tenant switches (confirmed, P-005).** This deliberately goes against the README rule "every feature is behind a per-tenant switch", for leave requests only. The user chose it over the recommendation to keep the gating.
- **HR gets a web "Apply leave" form, including on someone's behalf (confirmed, P-005).**
- **What "ignoring switches" covers (confirmed, P-007: plain leave with no balance where `leave` is off).**
  - Not gated any more: asking for leave (phone and web), the HR Requests inbox, and the small balance view needed to apply (the "available" days beside each leave type on the apply form).
  - Still gated: the `leave` switch still decides whether leave *types and balances* exist. With `leave` on, employees whose category has leave types apply by type, with the balance check. Everyone else (any category with no leave type, or every employee when `leave` is off) applies for plain leave with no type and no balance kept, which `checkKind` and `addEntry` already support and the seed already uses ("the others get plain leave (no balance kept)"). The HR Leave balances screen (`/leave`), the phone "My leave" balances page (`/m/leave`), Settings → Leave types, opening balances and comp-off (`comp-off` switch, `compOffTracked`) stay switch-gated. `managers` still decides who approves; `employee-app` still decides whether the phone app exists. On-duty and regularisation keep their own switches.
  - Why: offering PL/CL/SL with balances in a tenant whose `leave` switch is off would count balances against leave types and openings that HR can't see or edit there.
  - Effect on attendance: an approved plain leave makes the day `leave` in `computeDay` (status code "L", no PL/CL code, counted in the register's "L" column), exactly as HR's plain leave on the day page does today. The app has no payroll calculation (payslips are uploaded PDFs), so whether a plain-leave day is paid is not recorded anywhere; it is not a leave type, so no `paid` flag applies.
- **Tenants without `employee-app` (gatherer default; changed by P-013).** Their employees can't use the phone, as today (`getEmployee` returns null). HR applies for them with the web form (REQ-011). ~~HR users linked to an employee record apply for themselves in the web app (REQ-010).~~ P-013: the HR web app has no self-service any more (REQ-021). A linked HR user applies for their own leave on `/m` like any employee; in a tenant without `employee-app`, another HR user adds it for them with REQ-011 (approved at once). HR users with no employee record still can't apply.
- **The `leave.requests` switch (gatherer default).** It stays in the catalog (`FEATURES` in `src/lib/features.ts`) and in every tenant's `entitlements` rows, but it no longer blocks leave requests or the Requests inbox. Its description on Settings → Plan & features and on the platform console says so. Removing the key would need a data migration to delete the `entitlements` rows, so it is not removed.
- **Roles need no switch (confirmed, P-007).** Settings → Roles and the employee's Role field are available in every tenant, like the free-text designation they replace. The manager suggestion (REQ-008) works only where the reporting-manager field exists, which is when `managers` is on. No new switch is added (P-004 #8).
- **Changing a role's parent changes no one's manager (confirmed, P-007).** P-004 #6 assumed a confirm-and-update step. P-005 chose "suggest, HR can change" and P-007 confirmed "nothing changes", so re-parenting a role only affects future suggestions, and the Roles screen says so. A bulk "re-suggest managers" action is not built.
- **No self-approval.** Nobody decides, enters or removes their own leave: not as a manager (already blocked in `decideRequest`), and not as an HR user linked to the employee (REQ-010: `decideRequest`, `addEntry`, `deleteEntry`; REQ-011: `applyLeaveFor`). A linked HR user who is also someone's reporting manager still decides that person's requests, on the phone or in the inbox; only their own record is blocked.
- **Sign-in is unchanged.** An HR user linked to an employee record still signs in at `/login` with their work email or mobile (REQ-002), and, where `employee-app` is on, can also sign in at `/m/login` with the employee mobile (REQ-003). These are separate tables, so both work.
- **Build order:** REQ-007 → REQ-008 → REQ-009 → REQ-010 → REQ-011, all after REQ-005. REQ-005 edits `src/db/schema.ts` (migration `0005`), `src/lib/ops-settings.ts`, `src/app/(hr)/settings/users/page.tsx`, `src/lib/platform.ts`, `src/db/seed.ts` and `README.md`, which these REQs also touch. Migrations: `0005` is taken by REQ-005 (`drizzle/0005_drop_password_hash.sql`, already in the repo), so `0006` was reserved for roles (REQ-007) and `0007` for `users.employee_id` (REQ-010). **Renumbered 2026-12-16:** REQ-010 was built first (without REQ-007) and took `0006` (`drizzle/0006_hr_user_employee.sql`); REQ-007 takes the next free number when it is built. Generate each with `npx drizzle-kit generate` only after the previous one is in `drizzle/meta/_journal.json`; if the number is already taken when generated (e.g. REQ-005 regenerated its migration), use what drizzle-kit gives and correct the number in the REQ. The P-006 in/out-time work (REQ-012 onwards) comes after REQ-011 and takes the numbers after `0006` (see the in/out working decisions). REQ-008, REQ-009 and REQ-011 have no schema change. Both migrations are additive (CREATE TABLE, ADD COLUMN, CREATE INDEX), but the dev-safety rule above still applies to any `db:reset`.

### REQ-007: Job roles in a hierarchy (Settings → Roles, employee role)
- Status: ready
- Source: P-004, P-005, P-007   Priority: must
- Description: An HR Admin defines the company's job roles in Settings → Roles. Each role has a name and an optional parent role, so the roles form a tree, and loops are refused. Each employee can have one role, set on the employee form or in the Excel import. The free-text designation stays as a fallback: wherever a job title is shown, the role's name is used when the employee has a role, else the designation.
- Acceptance criteria:
  1. Given the pure `roleCycle(parentOf, roleId, parentId)` (or `wouldCycle` from `src/lib/people.ts` reused on the role map), when a role would get itself, its child or any descendant as parent, then it returns true; with no parent, or an unrelated parent, it returns false; a loop elsewhere in bad data doesn't hang it. (vitest)
  2. Given the pure `buildRoleTree(roles)`, when given roles with parents, then it returns roots (no parent, or a parent not in the list) with children sorted by `sort`, then name, and places every role once even with a loop in the data. (vitest; it may reuse `buildOrgTree` with `managerId` = parent)
  3. Given the pure `jobTitle(emp, roleName)`, then it returns the role name when the employee has a role, else `emp.designation`, else "". (vitest)
  4. Given an HR Admin on Settings → Roles (`/settings/roles`, a new "Roles" tab in `src/app/(hr)/settings/layout.tsx`, shown in every tenant with no switch (confirmed, P-007)), when they add a role with a name (2–60 characters) and an optional parent, then it is saved and shown in the indented tree with its count of active holders. A name already used in the tenant (case-insensitive, trimmed) is refused with "A role called <name> already exists." (manual)
  5. Given an existing role, when the HR Admin renames it, changes its sort, or changes its parent, then it is saved; a parent that would make a loop is refused with "<Parent> is already under <Role>, so this would make a loop." A note on the screen reads "Changing a parent doesn't change anyone's reporting manager." Saving a new parent leaves every `employees.manager_id` as it was (confirmed, P-007). (manual: compare `manager_id` before and after, plus #1)
  6. Given a role that an employee holds (active or not) or that has child roles, when the HR Admin deletes it, then it is refused with a message giving the holder count or the child role names. Otherwise it is deleted. (manual)
  7. Given a Unit HR, when they open `/settings/roles` or post any role action, then they are refused as for the other Settings screens (`requireAdmin` on the page, `assertAdmin` in the op). (manual)
  8. Given every role write (add, edit, delete), then `audit_log` gets one row with `entity: "role"`, the role id, and `details` holding the name and parent (from/to on edit). (manual: query `audit_log`)
  9. Given the employee form (`src/components/employee-form.tsx`), then a "Role" select lists the tenant's roles as an indented tree, with "No role" first. The "Designation" field stays, with the hint "Shown when no role is set." Saving checks the role belongs to the tenant ("Choose the role from the list." otherwise) and the `employee.edit` audit `details` include `roleId` from/to. (manual, plus a vitest case for the extended `employeeInput` schema accepting a uuid or null)
  10. Given the Excel import, then an optional "Role" column (role name, matched case-insensitively and trimmed) sets the role; the downloaded template and its help sheet include it. A blank cell clears the role. A file without the column leaves every role as it is. An unknown role name refuses the whole import with "Nothing imported. <Employee ID>: role <name> doesn't exist. Add it in Settings → Roles." (vitest for the pure name→id matching over sheet rows; manual for an import)
  11. Given an employee with a role, then the role name, via `jobTitle`, is shown where the designation is shown today: the employee page header and details, the Employees list column (renamed "Role / designation"), the org chart cards (`/people`), the Requests inbox, the reporting-manager choices on the form, and on the phone `/m/me` and `/m/team`. An employee with no role still shows their designation. (manual)
  12. Given the next free `drizzle/NNNN_*.sql` (not `0006`, which REQ-010 took) generated with `npx drizzle-kit generate`, then it only creates the `roles` table, its indexes and the nullable `employees.role_id` column with its foreign key and index. It contains no DROP and no data change. `roles` is added to the seed `wipe()` TRUNCATE. (manual: read the SQL)
  13. Given `npx vitest run` and `npx tsc --noEmit`, then both pass. (vitest + typecheck)
- Scope:
  - `src/db/schema.ts`: new `roles` table (`id`, `tenant_id`, `name`, `parent_id` uuid null references `roles.id`, `sort` int default 0, `created_at`; unique index on (`tenant_id`, lower(`name`)) or a name-normalised column; index on (`tenant_id`, `parent_id`)); `employees.role_id` uuid null references `roles.id`, index on (`tenant_id`, `role_id`). New migration: the next free number in `drizzle/` when built.
  - New `src/lib/ops-roles.ts` (`saveRole`, `deleteRole`, every query filtered on `tenant_id`, `assertAdmin`, audited) and pure helpers (`roleCycle` or reused `wouldCycle`, `buildRoleTree`, `jobTitle`) in `src/lib/roles.ts`, with `src/lib/roles.test.ts`.
  - Actions `saveRoleAction`, `deleteRoleAction` in `src/app/actions/config.ts` (next to the category actions). New page `src/app/(hr)/settings/roles/page.tsx`; tab in `src/app/(hr)/settings/layout.tsx`.
  - `src/lib/ops-employees.ts` (`employeeInput.roleId`, `saveEmployee`, `importEmployees`), `src/app/actions/hr.ts` (`saveEmployeeAction`, `importEmployeesAction`), `src/lib/excel.ts` (optional `ROLE_HEADER = "Role"`, template and help rows), `src/components/employee-form.tsx`, `src/app/(hr)/employees/import/page.tsx` (column note).
  - Job-title display: `src/app/(hr)/employees/[id]/page.tsx`, `src/app/(hr)/employees/page.tsx`, `src/app/(hr)/people/page.tsx`, `src/app/(hr)/requests/page.tsx`, `src/lib/people.ts` (`managerChoices`), `src/lib/requests.ts` (`pendingForManager`), `src/app/m/me/page.tsx`, `src/app/m/team/page.tsx`.
  - `src/db/seed.ts`: `roles` in `wipe()`; optionally seed a small role tree for Ardee (e.g. Plant Head → Supervisor → Operator) and set the role of the seeded supervisors and staff that already carry those designations.
  - Roles: HR Admin manages roles; HR Admin and Unit HR set an employee's role (employee form and import, within their units, as today).
- Out of scope:
  - Access roles or permissions (RBAC) (confirmed, P-005).
  - Using roles to set managers (REQ-008).
  - Removing or migrating `employees.designation`. It stays as the fallback.
  - Roles per unit. Roles are per tenant.
- Open questions:
- History: 2026-12-15 created from P-004, P-005; 2026-12-15 changed by P-007 (roles in every company with no switch, and re-parenting changes no manager, both confirmed; #4 and #5 say so, and #5 now checks `manager_id` is untouched); 2026-12-15 req-verifier (Mode A) checked scope paths against the code.

### REQ-008: Reporting manager suggested from roles
- Status: ready
- Source: P-004, P-005, P-007   Priority: must
- Description: When an employee has a role, HRMS suggests their reporting manager: the active employee in the same unit who holds the parent role, when there is exactly one. On the employee form HR sees the suggestion and can take it or pick anyone else. In the Excel import the suggestion fills managers when the file gives none. The org chart shows the role tree. This works where the reporting-manager field exists, which is when `managers` is on.
- Acceptance criteria:
  1. Given the pure `suggestManager(emp, parentOf, people)` where `emp` is `{id, unitId, roleId}`, `parentOf` maps role id → parent role id, and `people` are `{id, unitId, roleId, active}`, then it returns:
     - `{kind: "one", managerId}` when exactly one active person other than `emp` in `emp.unitId` holds the parent role;
     - `{kind: "many", count}` when several do;
     - `{kind: "none"}` when nobody does;
     - `{kind: "top"}` when the role has no parent;
     - `{kind: "no-role"}` when `emp.roleId` is null.

     Inactive people and people in other units never count. (vitest, one case each)
  2. Given the employee form with `managers` on, then the "Reporting manager" select gets a first option "Suggest from role" (value `auto`). It is preselected for a new employee, and for an existing employee who has no manager; otherwise the current manager stays preselected. When the employee already has a role, a hint under the field reads "Suggested: <name> (<parent role> in <unit>)", or "No <parent role> in <unit> yet: pick the manager.", or "<n> people are <parent role> in <unit>: pick one.", or nothing for a top role. (manual)
  3. Given HR saves the form with `auto`, when the suggestion (computed for the role and unit being saved) is `one`, then that person becomes the reporting manager. If that person would make a loop (`wouldCycle`, the check `assertManager` uses), the save still goes through with the manager left as it was, and the message reads "Saved. <name> already reports to this employee, so no manager was suggested." (an `auto` choice never fails the whole save; a manager HR picks by hand is still refused on a loop, as today). For `many`, `none`, `top` or `no-role`, the manager is left as it was (none for a new employee) and the success message adds the matching hint, e.g. "Saved. No Supervisor in Unit 2 yet: pick the manager." (manual)
  4. Given HR picks a specific manager or "No reporting manager", then that choice is saved as today, whatever the role suggests: HR's choice always wins. (manual)
  5. Given `managers` is off, then the form shows no manager field and no suggestion, and saving leaves `manager_id` unchanged, as today. (manual)
  6. Given an import with `managers` on, a "Role" column and **no** "Reporting manager ID" column, when it runs, then after every row is saved, each imported row that is new, has a changed role, or has no manager gets the `suggestManager` result if it is `one` and doesn't make a loop (`wouldCycle`). Holders added in the same file count. Rows left without a suggestion keep their manager, and the result message lists up to 10 of their Employee IDs with the reason ("AE1070: 3 Supervisors in Unit 1"). Because the template downloaded with `managers` on already has the "Reporting manager ID" column (`MANAGER_HEADER` in `src/lib/excel.ts`), the help sheet's Role row says "To have reporting managers suggested from roles, delete the Reporting manager ID column." (vitest for a pure `suggestForImport(rows, people, parentOf)` returning the new manager map and the skipped rows; manual for an import)
  7. Given an import that has the "Reporting manager ID" column, then that column decides managers exactly as today (blank = none), and no suggestion is applied. (manual)
  8. Given every manager set from a suggestion, then it is in the same audit rows as today: `employee.edit` `details.managerId` from/to (form), or the `employee.import` row with `details.suggested` = the number of managers filled (import). (manual: query `audit_log`)
  9. Given the org chart (`/people`), then a "Roles" card lists the role tree (indented) with the number of active holders of each role in the shown units, and the person cards show the role name (from REQ-007). (manual)
  10. Given `npx vitest run` and `npx tsc --noEmit`, then both pass. (vitest + typecheck)
- Scope:
  - `src/lib/roles.ts` (`suggestManager`, `suggestForImport`, `suggestionHint`) and `src/lib/roles.test.ts`.
  - `src/lib/ops-employees.ts`: `employeeFormInput.managerId` also accepts `"auto"`; `saveEmployee` resolves it; `importEmployees` applies `suggestForImport` inside its transaction when `managers` are not given and the file has the Role column. `src/lib/people.ts` (`assertManager`, `wouldCycle`, reused).
  - `src/app/actions/hr.ts` (`saveEmployeeAction` passes `auto`; the message with the hint; `importEmployeesAction` message), `src/components/employee-form.tsx`, `src/app/(hr)/employees/[id]/page.tsx` and `src/app/(hr)/employees/new/page.tsx` (load roles and holders for the hint), `src/app/(hr)/people/page.tsx` (Roles card).
  - Switch: `managers` (existing). No schema change.
- Out of scope:
  - Building the tree from roles alone, with no per-person manager (P-005 chose "suggest, HR can change").
  - Updating existing employees' managers when a role's parent changes, including any bulk "re-suggest" action (confirmed, P-007).
  - Looking for the parent-role holder in other units.
  - Multi-level approval chains.
- Open questions:
- History: 2026-12-15 created from P-004, P-005; 2026-12-15 changed by P-007 (no manager update on re-parenting confirmed; only the suggestion needs `managers`); 2026-12-15 req-verifier (Mode A): #3 now says an `auto` suggestion that would make a loop leaves the manager unchanged instead of failing the save; #6 adds the help-sheet line, because the `managers` template always carries the manager column.

### REQ-009: Leave requests for every category, in every tenant
- Status: verified
- Source: P-004, P-005, P-007, P-011   Priority: must
- Description: Every active employee can ask for leave, whatever their category and whatever the tenant's leave switches. Where `leave` is on and leave types apply to the employee's category, they pick a type and the balance is checked, as today. Everyone else, including every employee of a tenant with `leave` off (confirmed, P-007), asks for plain leave, with no type and no balance kept. The HR Requests inbox is always there. `leave.requests` stays in the switch list but no longer blocks anything. Balances, leave types and comp-off stay behind their switches.
- Acceptance criteria:
  1. Given `requestRights(f, category)`, then `leave` is `true` for any features and any category (including `{leave: false}`, `undefined`, and every switch off). `comp_off`, `comp_off_claim`, `on_duty` and `regularise` are unchanged. The existing cases in `src/lib/requests.test.ts` ("new switches stay off for other tenants") that assert the old rule are updated, and none is deleted without a replacement:
     - "are in the catalog and off by default": `expect(anyRequests(f)).toBe(false)` becomes `true` (see #2);
     - "what an employee may ask for…": `requestRights(all, { leave: false })` now expects `leave: true` (Contractual staff get plain leave; `comp_off` stays false), and the "every switch off" line, `Object.values(requestRights(none, { leave: true })).some(Boolean)` = false, becomes: only `leave` is true.

     (vitest)
  2. Given `anyRequests(f)`, then it returns `true` even with every switch off. (vitest)
  3. Given the pure `leaveChoice(f, category, types)`, then it returns `{kind: "typed", types}` (the active types `typesFor` gives) when `f.leave` is on and that list is not empty, and `{kind: "plain"}` otherwise: `leave` off, a category with `leave = false`, or a category with no matching type. (vitest, one case each)
  4. Given `submitRequest` with kind `leave`, when `leaveChoice` is `typed`, then a leave type is required ("Choose the leave type.") and `checkLeaveFits` runs as today. When it is `plain`, then the request is saved with `leave_type_id` null, a leave type sent anyway is refused with "Leave types are not on for you.", and no balance check runs. The unconditional `if (kind === "leave" && !input.leaveTypeId)` refusal in `submitRequest` today is replaced by this rule. All other checks stay: a note of 3+ letters, at most 62 days, at most 30 days back, an open month, no overlap. (manual on the phone; plus a vitest case for `leaveChoice`)
  5. Given the Demo tenant (only `employee-app` on), when DM1001 opens the phone Requests tab, then "Leave" is offered. The form shows "Leave (no balance kept)" instead of a type picker. Sending it creates a pending request that waits for HR, and it shows in HR's Requests inbox on `demo.localhost:3100/requests`, where HR approves it. The day then shows as Leave, code "L" (no PL/CL code), on the HR attendance sheet and the month register, and counts in the register's "L" column. (manual)
  6. Given Ardee (every switch on), when a Contractual or OT employee asks for leave, then they get plain leave as in #5, and a Regular employee still gets PL/CL/SL with "(n available)" in the picker and the balance check. (manual)
  7. Given `decideRequest` approving a plain leave, then it passes `checkKind` with no balance check, as today. (manual)
  8. Given HR's sidebar and `/requests`, then the Requests item and page show in every tenant, also when every request switch is off. The page subtitle no longer says requests come only from the phone: "<n> waiting · employees ask on the phone, or HR on the web". (manual on Demo)
  9. Given a tenant with `leave` off, then `/leave` (HR balances), `/m/leave` (phone balances), Settings → Leave types and the opening-balance form stay hidden or 404, as today; and with `comp-off` off, comp-off stays hidden. (manual on Demo)
  10. Given `src/lib/session.ts` `getEmployee`, then `can.leaveRequests` is `true` and `can.requests.leave` is `true` for every employee; `can.leave` (balances) stays `f.leave && category.leave`. (review, plus #1)
  11. Given the `leave.requests` entry in `FEATURES` (`src/lib/features.ts`), then it stays, with its key, default and chain unchanged (so `switches.test.ts` still passes), and its description reads "No longer used: every company's employees can ask for leave on the phone, and HR on the web, whatever this switch says. Kept so existing settings stay valid." Settings → Plan & features and the platform console show that text. (manual, plus a vitest case that the key is still in `FEATURES`)
  12. Given README.md, then the switch table row for `leave.requests` says it no longer changes anything, the `leave` row says it turns on leave types and balances (requests work without it), the Categories line says leave *requests* are open to every category while leave *balances* follow the category, and the Requests line drops "(any request switch)". (manual)
  13. Given `npx vitest run` and `npx tsc --noEmit`, then both pass. (vitest + typecheck)
- Scope:
  - `src/lib/requests.ts` (`requestRights`, `anyRequests`, `submitRequest`), `src/lib/leave.ts` (new pure `leaveChoice`, next to `typesFor`), `src/lib/requests.test.ts`, `src/lib/leave.test.ts`.
  - `src/lib/session.ts` (`can.leaveRequests`), `src/app/m/requests/new/page.tsx` (plain-leave form when `leaveChoice` is plain), `src/app/m/requests/page.tsx` and `src/app/m/leave/page.tsx` (the "Ask for leave" button no longer needs leave types), `src/app/(hr)/layout.tsx` and `src/app/(hr)/requests/page.tsx` (always on, subtitle).
  - `src/lib/features.ts` (description only), `README.md`.
  - Unchanged and reused: `checkKind` (plain leave), `compOffTracked`, `loadCompOff`, `loadLeaveBook`, `typesFor`, `addEntry`, `provisionDefaults` (Regular keeps leave; Contractual and OT keep none).
  - Switches: `leave.requests` (no effect any more), `leave` (types and balances only). No schema change.
- Out of scope:
  - Removing the `leave.requests` key or its `entitlements` rows (needs a data migration; gatherer default).
  - Leave types or balances for tenants with `leave` off (confirmed, P-007).
  - Marking plain leave as paid or unpaid. The app has no payroll calculation; see the working decisions.
  - Comp-off for categories without leave.
  - Opening the phone app where `employee-app` is off.
- Open questions:
- History: 2026-12-15 created from P-004, P-005; 2026-12-15 changed by P-007 (plain leave with no balance where `leave` is off, confirmed); 2026-12-15 req-verifier (Mode A): #1 names the three `requests.test.ts` assertions that change; #4 names the `submitRequest` line it replaces; #5 states the attendance code ("L") instead of "no code"; out of scope adds paid/unpaid marking; 2026-12-16 confirmed by P-011 #1 ("leave for all types of employee, HR, even the admin") with no change; stays `ready`. 2026-12-16 req-verifier (Mode A): Source gains P-011. 2026-12-16 req-coder implemented it. Files: `src/lib/requests.ts` (`requestRights.leave` always true, `anyRequests` always true, `submitRequest` applies `leaveChoice`), `src/lib/leave.ts` (`leaveChoice`), `src/lib/session.ts` (`can.leaveRequests`), `src/lib/features.ts` (description), `src/app/m/requests/new/page.tsx` (plain-leave form), `src/app/m/requests/page.tsx` (plain-leave hint), `src/app/m/leave/page.tsx`, `src/app/(hr)/layout.tsx`, `src/app/(hr)/requests/page.tsx`, `README.md`, tests in `src/lib/requests.test.ts` and `src/lib/leave.test.ts`. vitest 180/180 and tsc pass. Live GET checks: Demo HR sees Requests in the sidebar and the new subtitle. Manual criteria #5–#9 (phone send, approve, register "L") are not yet tried live. 2026-12-16 req-verifier (Mode B): verified. tsc exit 0, vitest 180/180 (in `roqit-hrms-app`). #4–#7 exercised against the local DB inside one rolled-back transaction (Demo DM1001 plain leave → pending, waits for HR, HR approves, day `leave` code "L"; Ardee Contractual and OT plain; Regular needs a type and gets the `checkLeaveFits` message; type sent when plain, 30 days back, locked month and overlap refused with the right messages). #8–#12 checked in the code; #9 pages unchanged. 2026-12-16 note from P-013: no criterion changes. The phone (`/m`) is now the only self-apply route for everyone, linked HR users included (REQ-021 removes `/my-leave`). The 2026-12-15 Mode A note "linked HR users use `/my-leave`" (verification log) no longer holds: in a tenant without `employee-app`, another HR user adds a linked HR user's leave with REQ-011. Stays `verified`.

### REQ-010: HR users linked to their employee record apply for themselves
- Status: verified
- Source: P-004, P-005, P-007, P-009, P-011, P-012, P-013   Priority: must
- Description: An HR Admin can link an HR user to that person's employee record. The link stops the HR user deciding, entering or changing anything on their own record. ~~A linked HR user gets "My leave" in the HR web app~~ (reversed by P-013): the HR web app is only for managing others, so a linked HR user asks for their own leave, cancels it and checks in on the phone app (`/m`), signed in with their employee mobile, like any employee (REQ-009, REQ-018). The request waits for their reporting manager or for HR, and nobody can decide or enter their own leave.
- Acceptance criteria:
  1. Given Settings → HR users, when an HR Admin edits or adds a user, then an optional "Employee record" field (Employee ID) links the user to an active employee of the same tenant, in any unit. An unknown or inactive Employee ID is refused ("No active employee with ID <code>."), and so is one already linked to another HR user ("<code> is already linked to <name>."). A blank field removes the link. The `user.edit` / `user.add` audit `details` include the linked Employee ID. (manual, plus a vitest case for the extended `userInput` schema)
  2. Given the HR users list, then each linked user shows their Employee ID and name. (manual)
  3. (Changed by P-013.) Given any HR user, linked or not, then the HR sidebar has no "My leave" item and `/my-leave` returns the HR app's 404 page (REQ-021 #3). A linked HR user whose employee is active and has a mobile signs in at `/m/login` with that mobile (where `employee-app` is on) and sees their own leave and requests there, as any employee does. (manual)
  4. ~~Given `/my-leave`, then it shows~~ (Withdrawn by P-013; the page is removed in REQ-021. The approver line and balances are the phone's, REQ-009.) Was: Given `/my-leave`, then it shows who approves ("Your requests go to <manager>" or "…to HR (another HR user)"), the balances when `leave` is on and the category has leave types (as on the phone), the user's own requests with status, who decided, and a Cancel button while waiting (`cancelRequest`). When the request would go to HR (no active manager, or `managers` off) and no other active HR user covers the employee's unit (another HR Admin, or a Unit HR of that unit, not counting this user), the page also shows "No one else can approve your leave yet. Ask an HR Admin to add another HR user or set your reporting manager." The request can still be sent. (manual: a tenant whose only HR Admin is linked)
  5. (Changed by P-013.) Given a linked HR user's own leave request sent from `/m/requests/new`, then it is an ordinary employee request: `pending`, `source: "employee"`, audit actor the employee (`kind: "employee"`, no `via`), waiting for their manager or HR, and it shows in the Requests inbox as "Your request" for that HR user (#7). Requests already sent from `/my-leave` before REQ-021 need no migration: they stay `pending` entries with `source: "employee"`, are cancelled on `/m` or decided in the inbox as usual, and their audit rows keep `via: "web"`. (manual) Was (withdrawn): Given the "Ask for leave" form on `/my-leave`, when submitted, then it calls `submitRequest` for the linked employee with the same rules as REQ-009 (typed or plain, balance, 30 days back, open month, overlap). The entry is `pending` with `source: "employee"`, so it shows in the Requests inbox and to the manager on the phone. The `leave.request` audit row has actor = the HR user (kind `user`) and `details.via = "web"`. (manual)
  6. Given the pure `isOwnRecord(user, employeeId)` (true when `user.employeeId === employeeId`), then it is true only for the user's own linked record and false when the user has no link. (vitest)
  7. Given an HR user deciding a request (`decideRequest` with `who.kind === "hr"`), when the request belongs to their own linked employee, then it is refused with "You can't decide your own request. Another HR user or your manager will." In the Requests inbox that row shows "Your request" instead of the Approve/Reject buttons. (manual, plus #6)
  8. Given the attendance day page, when an HR user adds a Leave, Comp-Off or On-Duty entry to their own linked employee (`addEntry`), or removes one (`deleteEntry`), then it is refused with "Ask another HR user to add this for you, or ask for it on the phone app." (changed by P-013; was "…, or use My leave.") (for a removal: "Ask another HR user to remove this for you."). Cancelling one's own *pending* request on `/m` stays allowed. (manual)
  9. Given a request by a linked HR user whose employee has an active manager and `managers` is on, then it waits for that manager, who decides it on the phone as for any employee (the existing `row.id === who.manager.id` check still blocks managers deciding their own). And given a linked HR user whose employee is the reporting manager of another employee, then that HR user can still decide that report's request, in the inbox or on the phone: the self-check in #7 compares only the request's employee with the user's own link. (manual)
  10. Given `drizzle/0006_*.sql` (renumbered from `0007`: REQ-007 isn't built yet) from `npx drizzle-kit generate`, then it only adds the nullable `users.employee_id` column (references `employees.id`) and a unique index on (`tenant_id`, `employee_id`) where `employee_id` is not null. No DROP, no data change. (manual: read the SQL)
  11. Given the seed, then one Ardee HR user (e.g. `unit1.hr@ardee.example`) is linked to a seeded employee, so the flow can be tried, and `out/demo-logins.txt` notes it (changed by P-013: the note says to sign in to `/m` with the employee mobile for own leave and check-in; REQ-021 #7). (manual, after a `db:reset` the user has OK'd, or through the idempotent seed backfill)
  12. Given `npx vitest run` and `npx tsc --noEmit`, then both pass. (vitest + typecheck)
  13. Given a linked HR user, when they set an opening balance for their own linked employee (`setLeaveOpening`), or add or remove a manual punch on their own record (`addManualPunch` / `voidPunch` on the attendance day page), then it is refused with "Ask another HR user to change your own record." Other employees are unaffected, and so are other HR users acting on this employee. (confirmed, P-009) (manual, plus reuse of `isOwnRecord` from #6)
- Scope:
  - Own-record checks (P-009): the punch ops in `src/lib/ops-attendance.ts` (`addManualPunch`, `voidPunch`) and `setLeaveOpening` in `src/lib/ops-config.ts`.
  - `src/db/schema.ts` (`users.employeeId`), new migration `drizzle/0006_hr_user_employee.sql`.
  - `src/lib/ops-settings.ts` (`userInput.employeeCode`, `saveUser`), `src/app/actions/hr.ts` (`saveUserAction`), `src/app/(hr)/settings/users/page.tsx`.
  - `src/lib/requests.ts` (`submitRequest` takes an optional actor and `via`; `decideRequest` self-check), `src/lib/ops-attendance.ts` (`addEntry` and `deleteEntry` self-checks), pure `isOwnRecord` in `src/lib/scope.ts` or `src/lib/hrctx.ts`, with a test.
  - `src/app/(hr)/requests/page.tsx` ("Your request"). ~~New `src/app/(hr)/my-leave/page.tsx`, new actions `submitOwnLeaveAction` and `cancelOwnRequestAction` in `src/app/actions/hr.ts`, `src/app/(hr)/layout.tsx` (nav item)~~: removed by REQ-021 (P-013).
  - `src/db/seed.ts` (one link and the demo-logins note).
  - Roles: HR Admin links users; any linked HR user (HR Admin or Unit HR) applies for themselves on `/m` (P-013). The linked employee may be outside a Unit HR's unit; that HR user still can't see or decide other employees there.
- Out of scope:
  - HR users without an employee record applying (they can't, as assumed in P-004 #2; confirmed by P-012 #3: "Link existing record"). Creating an employee record for an HR user from Settings → HR users is not built.
  - Any self-service in the HR web app (P-013): own leave, own check-in / check-out, documents, payslips, opening balances, and adding or removing manual punches on one's own record (#13). All of the HR user's own things happen on `/m`. (History: P-012 #4 had moved own check-in / check-out into the web app in REQ-020; P-013 reversed that.)
  - A self-service route for a linked HR user in a tenant without `employee-app`: another HR user adds their leave with REQ-011 (approved at once) (P-013 ambiguity 1; confirmed by the user on 2026-12-16: "ok"; no longer an assumption).
  - Changing sign-in (REQ-002, REQ-003).
  - Self-checks on the employee form itself. Opening balances and manual punches are now in scope (#13, P-009).
- Open questions:
- History: 2026-12-15 created from P-004, P-005; 2026-12-15 changed by P-007 (plain leave where `leave` is off applies to `/my-leave` too, via REQ-009); 2026-12-15 req-verifier (Mode A): #4 adds the "no one else can approve" warning; #8 also blocks `deleteEntry` on one's own record; #9 states that a linked HR user who is someone's manager still decides that person's requests; 2026-12-15 changed by P-009 (main session): #13 blocks a linked HR user from setting their own opening balance or adding or removing manual punches on their own record; 2026-12-16 confirmed by P-011 #1 and P-012 #3 (an HR Admin links an existing employee record; no other route for unlinked HR users); out-of-scope line changed by P-012 #4: own web check-in/out is now in scope, built in REQ-020 on top of this REQ's link. No criterion changes; stays `ready`. 2026-12-16 req-coder implemented it. Migration is `drizzle/0006_hr_user_employee.sql` (not `0007`: REQ-007 isn't built), applied to the local DB with `npm run db:migrate`; the later reserved numbers moved down by one (REQ-012 `0007`, REQ-019 `0008`, REQ-020 `0009`; REQ-007 takes the next free number). Files: `src/db/schema.ts`, `src/lib/scope.ts` (`isOwnRecord`, `assertNotOwnRecord`, messages), `src/lib/ops-settings.ts` (`userInput.employeeCode`, `saveUser`), `src/lib/requests.ts` (`submitRequest` `by`/`via`, `cancelRequest` `by`, `decideRequest` self-check), `src/lib/ops-attendance.ts` (`addEntry`, `deleteEntry`, `addManualPunch`, `voidPunch` self-checks), `src/lib/ops-config.ts` (`setLeaveOpening`), `src/lib/session.ts` (`HrPage.self`), `src/app/actions/hr.ts` (`saveUserAction`, `submitOwnLeaveAction`, `cancelOwnRequestAction`), new `src/app/(hr)/my-leave/page.tsx`, `src/app/(hr)/layout.tsx`, `src/app/(hr)/requests/page.tsx` ("Your request"), `src/app/(hr)/settings/users/page.tsx`, `src/db/seed.ts` (`unit1.hr@ardee.example` linked to AE1004 on a fresh seed and by the idempotent backfill; note line in `out/demo-logins.txt`), new `src/lib/hr-self.test.ts`. The local DB got the link through the backfill (no `db:reset`). Live GET checks pass for `/my-leave` (linked and unlinked), the nav item and the users list; the write paths (#5, #7, #8, #13) are not yet tried live. 2026-12-16 req-verifier (Mode B): verified. tsc exit 0, vitest 180/180. Migration SQL read: only ADD COLUMN, FK and the partial unique index. Write paths exercised against the local DB in one rolled-back transaction: #1 (unknown, inactive and already-linked codes refused; link, audit `employeeCode`, blank unlinks), #5 (pending, `source: "employee"`, audit actor `user`, `via: "web"`; cancel while pending), #7 (own decide refused, another HR user decides), #8 (own `addEntry`/`deleteEntry` refused), #9 (with a temporary report, the linked HR user decides the report; the linked user's own request is decided by their manager on the phone path), #13 (own `addManualPunch`, `voidPunch`, and, for a linked HR Admin, `setLeaveOpening` refused; other HR users and other employees unaffected). #11 seed link present. 2026-12-16 changed by P-013 ("HR web is only for managing; own things on `/m`"): Description rewritten; #3 now checks there is no "My leave" item and `/my-leave` is a 404; #4 withdrawn; #5 now describes own requests from `/m` and states that requests already sent from `/my-leave` need no migration; #8's message drops "or use My leave"; #11's demo note points to `/m`; Scope drops the page, actions and nav item; Out of scope reverts the own check-in line (all self-service out of the web app) and records the no-`employee-app` gap as decided (REQ-011 covers it). Unchanged: the link (#1, #2), `isOwnRecord` and every self-check (#6, #7, #9, #13), the migration (#10). Back to `ready`: the changed criteria are delivered by REQ-021, build them together; the unchanged ones stay as verified. 2026-12-16 req-verifier (Mode A, P-013): checked against P-001 to P-013; #3, #5, #8, #11 testable and consistent with REQ-021 #3, #4, #7; Roles line now says own applying is on `/m`. Stays `ready`. 2026-12-16 req-coder: the P-013 changes (#3, #5, #8, #11) delivered with REQ-021 (see its History for files and results): no `/my-leave` page, nav item or own-leave actions; `OWN_ADD` now ends "or ask for it on the phone app."; the seed's link line points to `/m` with AE1004's mobile. Link, self-checks and migration unchanged. tsc exit 0, vitest 267/267. 2026-12-16 the user explicitly confirmed ("ok") the default that, in a tenant with `employee-app` off, a linked HR user's own leave is added by another HR user via REQ-011 (approved at once); it is no longer an assumption. 2026-12-16 req-verifier (Mode B): verified. #3 (no nav item, `/my-leave` folder gone, no `src` references), #5, #8 (new `OWN_ADD` text) and #11 (seed `LINK_LINE` and `out/demo-logins.txt` point to `/m` with 9000000004) checked in code; #6 test present; self-checks (#7, #9, #13) and migration (#10) unchanged. tsc exit 0, vitest 267/267. Rolled-back transaction on the local DB: own `addEntry`/`applyLeaveFor` refused with the new text; AE1004's request from the `/m` path is `pending`, `source: "employee"`, audit actor `employee` with no `via`, waits for the manager; unit1.hr can't decide it ("Your request"); admin decides it.

### REQ-011: HR web "Apply leave" form, including on someone's behalf
- Status: verified
- Source: P-004, P-005, P-007, P-011   Priority: must
- Description: HR can apply leave for any employee in its units from the web, on the employee page and in the Requests inbox, in every tenant. It runs the same checks as the phone (leave type and balance or plain leave, 30 days back, open month, no overlap) and is approved at once, recorded as entered by HR. The attendance day page's entry form stays as it is.
- Acceptance criteria:
  1. Given `applyLeaveFor(db, ctx, {employeeId, leaveTypeId?, from, to, note})` in `src/lib/ops-attendance.ts`, then it:
     - loads the employee with `employeeInScope` and refuses an inactive one ("<name> is not active.");
     - refuses the HR user's own linked record (REQ-010 #8 message);
     - requires a note of 3+ letters, valid dates, `to >= from`, at most 62 days, and `from` at most 30 days before today ("For a date more than 30 days back, use the attendance day page.");
     - runs `assertEditable` (open month) and `assertNoOverlap`;
     - applies `leaveChoice` (REQ-009): typed → a leave type is required ("Choose the leave type (PL, CL, SL …).", as `addEntry` says) and `checkLeaveFits` runs with the balance; plain (including every employee where `leave` is off, confirmed P-007) → no type, no balance, and a leave type sent anyway is refused with "Leave types are not on for <name>.";
     - inserts one `entries` row with `type: "leave"`, `status: "approved"`, `source: "hr"`, and `createdBy`, `decidedBy` = the HR user, `decidedAt` = now;
     - writes one audit row `action: "entry.add"`, `entity: "entry"`, `details: {type: "leave", leave: <code or null>, from, to, via: "apply-leave"}`, `reason` = the note.

     (manual against the local DB; plus a vitest case for a pure input check `applyLeaveProblem(input, today)` covering the note, date order, 62-day and 30-day rules)
  2. Given an employee's page, then an "Apply leave" card shows in every tenant for any active employee in the HR user's units (not for their own linked record). It has a leave type select with "(n available)" when `leaveChoice` is typed, or the text "Leave (no balance kept)" when plain, plus From, To and Reason. On success the page shows "Leave added for <name>: <dates>, <n> days." and the history lists the entry. (manual)
  3. Given the Requests inbox, then an "Apply leave for someone" form (an employee picker of active employees in the user's units, grouped by unit, then the same fields) works the same way. Choosing the employee first (`?employee=<id>`) loads their leave types and availability. (manual)
  4. Given a Unit HR, then the picker lists only their unit's employees, and posting another unit's employee id (on either form, or as `?employee=<id>`) is refused by `employeeInScope` with its existing message, with nothing saved and no leave types of that employee shown. A Unit HR whose own linked record is in another unit doesn't see it in the picker, and can't apply for it here either way (their route is `/m`, signed in with their employee mobile; changed by P-013, was REQ-010 `/my-leave`). (manual)
  5. Given the Demo tenant (only `employee-app` on), when HR applies leave for DM1002 from the employee page, then it is saved as plain approved leave and the day shows as Leave, code "L", on the attendance sheet and the month register. (manual)
  6. Given Ardee, when HR applies 3 days of CL for a Regular employee with 2 CL available, then it is refused with the `checkLeaveFits` message ("CL: 3 days asked, 2 available."). For a Contractual employee, plain leave is saved. (manual)
  7. Given a date in a verified or locked month, or a day that already has leave, comp-off, on-duty or a pending request, then it is refused with the existing `assertEditable` / `assertNoOverlap` messages. (manual)
  8. Given the attendance day page, then its Leave / Comp-Off / On-Duty form and `addEntry` behave as before (except REQ-010 #8). (manual)
  9. Given `npx vitest run` and `npx tsc --noEmit`, then both pass. (vitest + typecheck)
- Scope:
  - `src/lib/ops-attendance.ts` (new `applyLeaveFor`, reusing `assertNoOverlap`, `checkLeaveFits`, `assertEditable` and the 62-day rule), `src/lib/leave.ts` (`leaveChoice` from REQ-009), `src/lib/requests.ts` (`REQUEST_DAYS_BACK`, `MAX_REQUEST_DAYS`, reused).
  - New action `applyLeaveAction` in `src/app/actions/hr.ts`.
  - A shared form component (e.g. `src/components/apply-leave.tsx`) used by `src/app/(hr)/employees/[id]/page.tsx` and `src/app/(hr)/requests/page.tsx`.
  - Roles: HR Admin (all units) and Unit HR (own unit). No switch. No schema change.
- Out of scope:
  - Sending HR-entered leave through the approval flow. It is approved at once (P-004 #3, confirmed by P-005).
  - Comp-off, on-duty or regularisation from this form (the day page keeps those).
  - Dates more than 30 days back (the day page's `addEntry` still allows them).
  - Removing or changing the day page form.
- Open questions:
- History: 2026-12-15 created from P-004, P-005; 2026-12-15 changed by P-007 (plain leave where `leave` is off, confirmed); 2026-12-15 req-verifier (Mode A): #1 gives the messages for a missing type (typed) and a type sent when plain; #4 covers `?employee=` and a Unit HR's out-of-unit linked record; #5 states the "L" code; 2026-12-16 confirmed by P-011 #1 with no change; stays `ready`. 2026-12-16 req-verifier (Mode A): Source gains P-011. 2026-12-16 req-coder implemented it. Files: `src/lib/ops-attendance.ts` (`applyLeaveProblem`, `applyLeaveFor`), `src/app/actions/hr.ts` (`applyLeaveAction`), new `src/components/apply-leave.tsx` (`LeaveFields`, also used by `/my-leave`), `src/app/(hr)/employees/[id]/page.tsx` ("Apply leave" card), `src/app/(hr)/requests/page.tsx` ("Apply leave for someone" with `?employee=`), test in `src/lib/hr-self.test.ts`. Live GET checks: typed with "(n available)" for an Ardee Regular, "Leave (no balance kept)" for an Ardee Contractual and Demo DM1002, own record refused with the REQ-010 message, no card on one's own employee page. Submitting (#5–#7) is not yet tried live. Not changed: the existing per-row `loadSheet` loop in the Requests inbox's pending list (it predates this REQ; see the performance rule). 2026-12-16 req-verifier (Mode B): verified. tsc exit 0, vitest 180/180. #1 and #4–#8 exercised against the local DB in one rolled-back transaction: Demo DM1002 plain approved leave (`source: "hr"`, `createdBy`/`decidedBy`/`decidedAt`, audit `entry.add` with `via: "apply-leave"`, day `leave` code "L"); Ardee Regular over balance refused with the `checkLeaveFits` message, missing type refused, Contractual plain saved and type refused; own record, inactive, note, 62-day, 30-day, locked month and overlap (pending and approved) refused; Unit HR on another unit refused by `employeeInScope`; day page `addEntry` unchanged for others. #2–#4 UI read in the code. Performance: new code adds a fixed number of tenant-filtered queries, no per-row query, no new dependency (`package.json` unchanged since 2026-12-15). 2026-12-16 changed by P-013: #4's parenthesis now names `/m` as a linked HR user's own route instead of `/my-leave`. Text only, no behaviour change: the own-record exclusion stays, and REQ-011 is now also how a linked HR user's own leave is entered in a tenant without `employee-app` (another HR user adds it, approved at once). REQ-021 #4 rewords the shared `OWN_ADD` message this REQ's #1 reuses. Stays `verified`.

### Working decisions for in/out times (REQ-012 to REQ-015)

These come from P-006 and P-008 and apply to REQ-012 to REQ-015. The user's answers in P-006 and P-008 are binding, except where P-012 (newer) changed them: worked hours and presence now follow in→out pairs (REQ-016). The two bullets P-012 replaced are kept below, struck through, so the history is visible.

- **All four views (confirmed, P-006):** late and early marks against the shift (REQ-012), who was in at an hour plus an hourly headcount (REQ-013), one employee over a date range (REQ-014), and in/out times in the Excel register (REQ-015).
- **Grace is a per-tenant setting, default 10 minutes (confirmed, P-006).** It sits in Settings → Rules beside the OT numbers, in `tenants.settings`.
- **Grace only decides whether a day is marked; the minutes count from the shift edge (confirmed, P-008).** Late = in − shift start, when in > shift start + grace. Early = shift end − out, when out < shift end − grace. Example: a 09:00 shift, grace 10, a punch at 09:11 is late 11 minutes (not 1); a punch at 09:10 is not marked.
- **A past day with a missing punch is measured for late but not for early (verifier default).** The in punch is real, so late is counted, as it is today while the employee is still at work. The out is unknown, so early is null, just as such a day gets no OT. Without this, a late mark shown today would disappear tomorrow once the day turns into a missing punch. Fixing the punch measures early; regularising the day removes both marks.
- ~~**Worked hours stay first punch to last punch (confirmed, P-006).**~~ **Replaced by P-012: worked hours are the sum of in→out pairs (REQ-016).** After `dedupePunches`, punches are labelled In, Out, In, Out … by order; worked = the sum of each closed In→Out pair, so breaks don't count. `inAt` stays the first punch (late is measured from it) and `outAt` becomes the last *Out* (the last punch when the count is even). An odd count on a past day is a missing punch. See REQ-016 for the edge cases.
- ~~**Presence follows the same first-to-last rule (gatherer default).**~~ **Replaced by P-012: presence follows the pairs (REQ-016, REQ-013).** Someone out for lunch counts as out between their Out and their next In. "Who was in at T" still uses only the sheet's cells (`DayCell.pairs`), so it always agrees with the day sheet.
- **An employee with no shift is measured against 09:00–17:30 (confirmed, P-008).** `employees.shift_id` is nullable and the employee form calls the empty choice "Unit's default shift", but there is no unit or tenant default shift in the schema. `loadSheet()` already uses `DEFAULT_SHIFT_MINUTES = 510` (09:00–17:30) for the shift length, so late and early use the same 09:00–17:30 window. The seed gives every employee a shift, so this only matters for employees added later without one.
- **A shift that crosses midnight gets no marks (gatherer default).** When `endMin <= startMin` (e.g. 22:00–06:00), late and early are null. Punches are grouped by India calendar day, so such a shift is split across two days. Night shifts are out of scope.
- **No new switch (gatherer default).** Attendance itself has no switch (`src/lib/features.ts` has none for it), so late/early, the presence page, the range view and the In-Out sheet are always on, like the day sheet and register they extend. This does not break the README rule that "every feature is behind a per-tenant switch": these are parts of core attendance, which has always been on, not new features. Only the OT column (REQ-014) follows the `overtime` switch.
- **Build order (changed by P-012):** REQ-016 → REQ-012 → REQ-013 → REQ-014 → REQ-015, all after REQ-011. REQ-016 (pairs) comes first because REQ-012's early rule and REQ-013's presence read the pairs it adds; it has no schema change, so it doesn't disturb the migration numbers below. The P-011/P-012 work (REQ-017 to REQ-020) follows; see its working decisions below REQ-015. REQ-005 and REQ-007 to REQ-011 also touch `src/db/schema.ts`, `src/db/seed.ts`, the settings screens and the employee page. Migrations (renumbered 2026-12-16): `0005` (REQ-005) and `0006_hr_user_employee` (REQ-010, built without REQ-007) exist. REQ-012's migration is `0007`, the next free number; REQ-007 has no reserved number and takes the next free one whenever it is built. REQ-013, REQ-014 and REQ-015 have no schema change. `0007` is additive (two nullable columns), but the dev-safety rule above still applies: restarting the compose app runs `db:migrate`, and any `db:reset` needs the user's OK.

### REQ-012: Late arrival and early leaving against the shift
- Status: verified
- Source: P-006, P-008, P-012   Priority: must
- Description: Each present working day shows how many minutes the employee came in late and left early against their shift. A grace period the HR Admin sets in Settings → Rules (default 10 minutes) decides whether a day is marked at all; once it is, the minutes count from the shift start or end, not from the end of grace (P-008). HR sees the marks on the day sheet, where it can filter on them, on the day page and in the month register, which also counts them per employee. Employees see their own marks on the phone. Locked months keep the marks they had when they were locked.
- Acceptance criteria:
  1. Given `tenantSettingsSchema` in `src/lib/tenant-settings.ts`, then it has `graceMin: z.number().int().min(0).max(120).default(10)`. `readSettings(null).graceMin` is 10, `readSettings({ graceMin: 15 }).graceMin` is 15, and `readSettings({ graceMin: 121 })` and `readSettings({ graceMin: "x" })` give 10. The existing `toEqual` case in `src/lib/switches.test.ts` ("missing or bad values fall back to the defaults") is updated to include `graceMin: 10` (beside any keys added by earlier REQs) and passes. (vitest)
  2. Given the pure `lateEarly(input)` in `src/lib/rules.ts`, with `input = { day: Pick<DayResult, "status" | "inAt" | "outAt" | "openIn" | "missingPunch" | "offDayWork" | "regularised">, shift: { startMin: number; endMin: number }, graceMin: number, isToday: boolean, nowMin: number }` (`nowMin` = IST minutes after midnight now, only read when `isToday`), then it returns `{ lateMin: number | null; earlyMin: number | null }`, where null means "not measured" and 0 means "on time". With `inMin = istMinutes(inAt)` and `outMin = istMinutes(outAt)`:
     - `lateMin = inMin − startMin` when `inMin > startMin + graceMin`, else 0 (changed by P-008);
     - `earlyMin = endMin − outMin` when `outMin < endMin − graceMin`, else 0 (changed by P-008).
     Both are null when any of these holds: the status is not `present` (leave, comp-off, on-duty, absent, off), `regularised`, `offDayWork`, no `inAt`, or `endMin <= startMin` (a shift that crosses midnight). Only `earlyMin` is null, while `lateMin` is still measured, when there is no `outAt`, or `missingPunch` is true (a past day with an odd punch count: verifier default, see the working decisions; changed by P-012), or `openIn` is set (today, checked in again and still at work; changed by P-012). When `isToday` is true, `earlyMin` is also null when `nowMin < endMin` (the shift isn't over, so the last Out may not be the real one). `inAt` is the first punch and `outAt` the last Out, as REQ-016 defines them. (vitest)
  3. Given `src/lib/rules.test.ts`, then it has `lateEarly` cases with shift 09:00–17:30 and grace 10, each asserting both values:
     - in 09:05, out 17:30 → late 0, early 0 (inside grace);
     - in 09:10, out 17:20 → late 0, early 0 (grace edge, both ends);
     - in 09:11, out 17:19 → late 11, early 11 (just past grace, counted from the shift edge: the P-008 example);
     - in 09:25, out 17:30 → late 25, early 0;
     - in 09:00, out 16:50 → late 0, early 40;
     - in 08:45, out 18:10 → late 0, early 0 (early in, late out);
     - grace 0: in 09:01, out 17:29 → late 1, early 1;
     - today, one punch at 09:30, nowMin 12:00 → late 30, early null;
     - today, in 09:00, out 15:00, nowMin 16:00 → early null; the same with nowMin 18:00 → early 150;
     - a past day with one punch at 09:30 (`missingPunch`) → late 30, early null;
     - status leave, comp_off or on_duty with punches; a regularised day; off-day work → both null;
     - shift 22:00–06:00 → both null;
     - (P-012) a past day 09:00, 13:00, 14:00 (odd count, `missingPunch`) → late 0, early null;
     - (P-012) today 09:00, 13:00, 14:00 (`openIn` 14:00), nowMin 18:00 → late 0, early null;
     - (P-012) a past day 09:00, 13:00, 14:00, 16:50 → late 0, early 40 (the last Out).
     The `computeDay` tests, as changed by REQ-016, pass. (vitest)
  4. Given `loadSheet()` in `src/lib/attendance.ts`, then every `DayCell` has `lateMin: number | null` and `earlyMin: number | null`. For an open or verified month (both computed live; only locked months are frozen) they come from `lateEarly()` with the employee's shift (`shifts.startMin`/`endMin`, looked up as today by `employees.shift_id` and tenant), else the default 09:00–17:30 (new exported `DEFAULT_SHIFT = { startMin: 540, endMin: 1050 }`, confirmed, P-008; `DEFAULT_SHIFT_MINUTES` stays 510 and must equal `shiftLength(DEFAULT_SHIFT.startMin, DEFAULT_SHIFT.endMin)`), `graceMin` from `readSettings(tenants.settings)`, `isToday = date === today` and `nowMin = istMinutes(new Date())`. `BLANK` cells have both null. This REQ doesn't change `computeDay()`, `DayInput` or `DayResult` (REQ-016, built first, adds `pairs` and `openIn`; `lateEarly` only reads them). The sheet also exposes each employee's shift window (e.g. `Sheet.shiftWindow: Map<employeeId, { startMin, endMin }>`) next to `shiftMinutes`, for the day page. (manual: open a day sheet and compare with the punches; the pure part is covered by #2 and #3)
  5. Given `src/db/schema.ts`, then `attendanceDays` gains `lateMin: integer("late_min")` and `earlyMin: integer("early_min")`, both nullable with no default. `drizzle/0007_*.sql` from `npx drizzle-kit generate`, generated only after `0006_*` (REQ-010) exists (see the build order; renumbered from `0008` on 2026-12-16), contains only `ALTER TABLE "attendance_days" ADD COLUMN "late_min" integer;` and the same for `early_min`. It has no DROP and no data change. (manual: read the SQL)
  6. Given `lockMonth()` in `src/lib/months.ts`, when a month is locked, then each frozen row stores the cell's `lateMin` and `earlyMin`. Given a locked month, `loadSheet()` reads them from the frozen row (`s.lateMin ?? null`), so changing grace or the employee's shift afterwards changes nothing for that month. Months locked before migration `0007` have null in both columns and show "—", and they count as neither late nor early. Reopening a month deletes the frozen rows as today, so the marks are computed live again. (manual: lock a past month, change grace, check the register and day sheet still show the old marks; check a month locked before `0007` shows "—")
  7. Given Settings → Rules (`src/app/(hr)/settings/rules/page.tsx`), then there is a field "Grace for late and early (minutes)" (`name="graceMin"`, number, min 0, max 120, required, default value `s.graceMin`) with the hint "Coming in up to this many minutes after the shift starts, or leaving this many minutes before it ends, isn't marked. Past that, the minutes count from the shift start or end." `saveRulesAction` in `src/app/actions/config.ts` passes `graceMin: num(fd, "graceMin")` to the existing `saveRules()` in `src/lib/ops-config.ts`, which validates it with the schema, is HR Admin only (`assertAdmin`), and writes the existing `rules.edit` audit row with `graceMin` in `details.from` and `details.to`. A value of 121 or −1 is refused with the schema's message and nothing is saved. (manual: save 15, check `tenants.settings` and the `audit_log` row; try 121)
  8. Given the HR day sheet (`src/app/(hr)/attendance/page.tsx`), then the table has "Late" and "Early" columns after "Worked". Each shows "<n> min" when the value is above 0, else "—" (for 0 and for null alike). The "Show" filter gains `late` ("Late", rows with `lateMin > 0`) and `early` ("Left early", rows with `earlyMin > 0`), after "Missing punch". `show=late` and `show=early` are kept on the Previous/Next day links like the other values. (manual)
  9. Given the HR day page (`src/app/(hr)/attendance/day/page.tsx`), then "The day" card shows "Late" and "Left early" after "Worked": "<n> min" when above 0, "On time" (Late) or "No" (Left early) when 0, and "—" when null. When the day isn't from a locked month, a small line under the facts reads "Against shift HH:MM–HH:MM, grace N min" with the window and grace used. (manual)
  10. Given `totalsOf()` in `src/lib/attendance.ts`, then `Totals` gains `late` (days with `lateMin > 0`) and `early` (days with `earlyMin > 0`); null counts as neither. The other totals don't change. (vitest: `totalsOf` over a hand-built `Map<string, DayCell>` with late, early, null and blank cells)
  11. Given the month register (`src/app/(hr)/register/page.tsx`), then a cell whose `lateMin > 0` or `earlyMin > 0` keeps its code (`P`, or `P!` for a late day with a missing punch) and also shows a small marker: a dot in the `status-warning` tone in the cell's corner. The cell's `title` becomes "<name> · <date> · Late <n> min · Left early <n> min", listing only the parts above 0. After the "Miss" column there are two total columns, "Late" and "Early", from `totalsOf`. The legend adds "• Late or left early (more than N min past the shift start or before its end)". (manual)
  12. Given the phone month view (`src/app/m/attendance/page.tsx`), then a day row with `lateMin > 0` or `earlyMin > 0` shows "Late <n> min" and/or "Left early <n> min" in small `status-warning` text after the in–out times. The totals card adds a line "Late <n> · Left early <n> this month". Given the phone day view (`src/app/m/attendance/day/page.tsx`), then rows "Late" and "Left early" appear after "Worked" when the value isn't null, with the same wording as #9. (manual, signed in on `/m` as an employee with a late day)
  13. Given `README.md`, then the Rules bullet under "Tenants and switches" names the grace setting (default 10 minutes), and "The rules → Attendance" gains an item: late = in − shift start and early = shift end − out, marked only past the grace; no shift means 09:00–17:30; not measured on leave, comp-off, on-duty, regularised, off-day-work or night-shift days; a missing punch gets late only. (manual: read the README)
  14. Given `npx vitest run` and `npx tsc --noEmit`, then both pass. (vitest + typecheck)
- Scope:
  - `README.md` (Rules bullet and Attendance rules, #13).
  - `src/lib/tenant-settings.ts` (`graceMin`), `src/lib/switches.test.ts` (updated default case).
  - `src/lib/rules.ts` (new pure `lateEarly`), `src/lib/rules.test.ts` (new cases). Uses `istMinutes` from `src/lib/time.ts` (read only).
  - `src/lib/attendance.ts`: `DayCell.lateMin`/`earlyMin`, `BLANK`, `DEFAULT_SHIFT`, `Sheet.shiftWindow`, `loadSheet()` (keep each shift's `startMin`/`endMin`, not only its length; call `lateEarly` after `computeDay`; read the frozen columns for locked months), `Totals.late`/`early` and `totalsOf()`.
  - `src/db/schema.ts` (`attendanceDays.lateMin`/`earlyMin`), new migration `drizzle/0007_*.sql`.
  - `src/lib/months.ts` (`lockMonth` writes the two columns). The seed's `lockMonth` call (`src/db/seed.ts`) then fills them on a fresh seed with no seed change.
  - `src/app/(hr)/settings/rules/page.tsx`, `src/app/actions/config.ts` (`saveRulesAction`); `src/lib/ops-config.ts` `saveRules` is reused unchanged.
  - Screens: `src/app/(hr)/attendance/page.tsx`, `src/app/(hr)/attendance/day/page.tsx`, `src/app/(hr)/register/page.tsx`, `src/app/m/attendance/page.tsx`, `src/app/m/attendance/day/page.tsx`.
  - Roles: HR Admin sets grace. HR Admin and Unit HR see marks for the units they can see (`ctx.allowed`, as today). Employees see only their own on the phone.
- Out of scope:
  - Shifts that cross midnight (no marks, see the working decisions).
  - Late or early marks for breaks in the middle of the day. Late uses the first punch and early the last Out (REQ-016, P-012); a long lunch shows only as fewer worked hours.
  - The device's in/out direction flag.
  - Late/early in the Excel "Register" sheet (REQ-015 adds them to the new In-Out sheet only).
  - Deductions, warnings or any pay effect from late or early marks.
  - A unit or tenant default shift setting (the no-shift fallback is fixed at 09:00–17:30).
  - Back-filling `late_min`/`early_min` for months locked before `0007` (reopen and re-lock the month to fill them).
- Open questions:
- History: 2026-12-15 created from P-006; 2026-12-15 changed by P-008 (#2 and #3: minutes count from the shift edge, grace only decides the mark; no-shift 09:00–17:30 confirmed); 2026-12-15 req-verifier (Mode A): a past missing punch keeps its late mark (early null); #3 adds the 09:11 / 17:19 and early-in cases; #4 ties `DEFAULT_SHIFT` to `DEFAULT_SHIFT_MINUTES`; #5 waits for `0006`/`0007`; #7 hint and #11 legend reworded; new #13 README update; 2026-12-16 changed by P-012 (req-gatherer): built after REQ-016; `lateEarly` reads `openIn`; early is null on a missing-punch day (now any odd count on a past day) and while today's last pair is open; out is the last Out; three new #3 cases; the "break pairing out of scope" line replaced. Stays `ready`. 2026-12-16 req-verifier (Mode A): #4 says verified months are computed live too, and that REQ-016 (not this REQ) adds `pairs`/`openIn` to `DayResult`. 2026-12-16 req-coder: implemented. Files: `src/lib/tenant-settings.ts` (`graceMin`), `src/lib/switches.test.ts`, `src/lib/rules.ts` (`lateEarly`), `src/lib/rules.test.ts`, `src/lib/attendance.ts` (`DayCell.lateMin`/`earlyMin`, `BLANK` now exported, `DEFAULT_SHIFT`, `Sheet.shiftWindow`/`graceMin`, frozen columns, `Totals.late`/`early`), new `src/lib/attendance.test.ts` (`totalsOf`, `DEFAULT_SHIFT`), `src/db/schema.ts`, `drizzle/0007_majestic_retro_girl.sql` (two `ADD COLUMN` only; applied to the local DB), `src/lib/months.ts` (`lockMonth` writes both columns), `src/app/(hr)/settings/rules/page.tsx`, `src/app/actions/config.ts`, `src/app/(hr)/attendance/page.tsx`, `src/app/(hr)/attendance/day/page.tsx`, `src/app/(hr)/register/page.tsx` (legend reads grace from the tenant settings so it shows even with no employees), `src/app/m/attendance/page.tsx`, `src/app/m/attendance/day/page.tsx`, `README.md`. Not exercised live: saving grace 15/121 in Settings → Rules, and locking a month to see stored marks (state-changing).
 2026-12-16 req-verifier (Mode B): verified. Criteria #1–#14 checked in the code; tsc exit 0, vitest 217/217. Live, in a rolled-back transaction: grace 121 and −1 refused with the schema message and nothing saved, Unit HR refused; grace 0 and 15 saved with `rules.edit` audit rows carrying `graceMin` in from/to; locking Unit 5 Nov stored late/early (non-null) equal to the live cells, and after changing grace the locked month kept every mark while the open month followed (Dec late days 60 at grace 10, 35 at 15); Unit 1 Nov (locked before 0007) shows null marks and zero totals.

### REQ-013: Who was in at a given hour, and the hourly headcount
- Status: verified
- Source: P-006, P-012   Priority: must
- Description: HR picks a unit, a date and a time and sees who was on site at that moment, with their in and out times, plus a separate list of people whose missing punch makes it unknown. Presence follows the day's in→out pairs (P-012, REQ-016): someone out between an Out and the next In (e.g. lunch) counts as out. A 24-bar strip shows the headcount at each hour of that day. The Today page gets an "Inside now" figure worked out the same way.
- Acceptance criteria:
  1. Given the pure `presenceAt(cell, at, now)` in a new `src/lib/presence.ts`, where `cell` is a `DayCell` and `at` and `now` are `Date`s, then it returns `"in" | "out" | "unknown"`:
     - `at > now` → `"unknown"` (the future);
     - `cell.blank`, or `cell.status !== "present"` (absent, leave, comp-off, on-duty, off) → `"out"`;
     - `"in"` when some closed pair of `cell.pairs` (REQ-016) has `inAt <= at < outAt`;
     - the open last pair (`cell.openIn` set): `"in"` when `cell.date === istDate(now)` (today, at work) and `openIn <= at`; `"unknown"` when it is a past day (a missing punch) and `openIn <= at`;
     - otherwise `"out"` (before the first In, in a break between an Out and the next In, or after the last Out).
     Off-day work counts like any present day. A regularised day uses its punches' pairs like any other. Locked cells use the pairs `loadSheet` rebuilds from their frozen `inAt`/`outAt` (REQ-016 #5). (vitest; changed by P-012)
  2. Given the pure `hourlyCounts(cells, date, now)` in `src/lib/presence.ts`, then it returns an array of 24 entries. Entry `h` is the number of cells with `presenceAt(cell, istAt(date, h * 60), now) === "in"`, or null when `istAt(date, h * 60) > now`. (vitest)
  3. Given a new `src/lib/presence.test.ts`, then it covers: in 09:00 / out 17:30 at 08:59, 09:00, 13:00, 17:29 and 17:30 (out, in, in, in, out); (P-012) punches 09:00, 13:00, 14:00, 17:30 at 12:59, 13:00, 13:30, 14:00 (in, out, out, in); (P-012) today 09:00, 13:00, 14:00 with now 15:00, asked at 13:30 (out) and 14:30 (in); (P-012) a past day 09:00, 13:00, 14:00 asked at 10:00 (in), 13:30 (out) and 15:00 (unknown); today with one punch at 09:00 and now 12:00, asked at 11:00 (in) and 08:00 (out); a past day with one punch (unknown at any time after it, out before it); leave, on-duty and absent cells (out); a blank cell (out); a time after `now` (unknown); `hourlyCounts` for three people on a past day giving the expected 24 numbers; and `hourlyCounts` for today at 10:30 giving numbers for hours 0–10 and null for 11–23. (vitest)
  4. Given a new HR page `src/app/(hr)/attendance/at/page.tsx` at `/attendance/at`, then it reads `unit`, `date` and `time`:
     - `unit` must pass `canSeeUnit(ctx.allowed, …)` from `src/lib/scope.ts`, else the first of `ctx.units` (as the day sheet does). A Unit HR who passes another unit's id sees their own unit;
     - `date` must pass `isDate` and be `<= ctx.today`, else today;
     - `time` must pass `parseHhmm`, else the current IST time (HH:MM);
     - when `date` is today and the time is after now, now is used and a note says "Shown as of now (HH:MM)."
     It loads the day with `loadSheet(db, { tenantId, unitIds: [unit], from: date, to: date, today })`, so a locked month uses its frozen copy. With no units it shows "You have no unit yet. Ask an HR Admin." like the day sheet. (manual)
  5. Given that page, then it shows, under a `FilterBar` with `UnitSelect`, `DateInput` (max today) and a time input (`type="time"`, `name="time"`):
     - a summary line "<n> in · <m> unknown · <k> employees" (k = non-blank cells);
     - "In at HH:MM": a table of the employees whose presence is `"in"`, sorted by in time, with Employee (`Person`), Category, In, Out (or the "at work" badge today, as on the day sheet) and an "Open" link to `/attendance/day?e=…&d=…`;
     - "Missing punch, unknown": a table of the employees whose presence is `"unknown"`, with Employee, In and a "Fix" link to the day page. It is hidden when empty;
     - "Nobody was in at HH:MM." when the first list is empty. (manual: at 14:00 for a past day, the list matches the day sheet rows with In ≤ 14:00 < Out)
  6. Given that page, then a 24-hour strip shows one bar per hour from `hourlyCounts`, built with plain elements and the existing `ui.tsx` / `globals.css` classes, with no chart library. Each bar's height is its count divided by the largest count of the day (at least 1). It is labelled with the hour (00–23), and its `title` is "HH:00 · <n> in". A null hour shows as an empty, muted slot with the title "HH:00 · later today". The bar for the chosen time's hour is highlighted. Each non-null bar links to the same page with `time=HH:00`. (manual)
  7. Given the day sheet (`src/app/(hr)/attendance/page.tsx`), then its header actions include a "Who was in at an hour" link to `/attendance/at?unit=<unit>&date=<date>`. (manual)
  8. Given the Today page (`src/app/(hr)/page.tsx`), then the KPI row has an "Inside now" `Kpi` (tone success, hint "on site right now"). Its value is the number of today's cells, over the units the page shows, with `presenceAt(cell, now, now) === "in"`, with `now = new Date()` taken once per request. It links to `/attendance/at` with `unit` set when one unit is chosen, and without `unit` otherwise. The KPI row still fits one row on `xl` screens with and without the OT tile: today it is `xl:grid-cols-7` holding 6 tiles plus the optional OT tile, so the `xl` column count becomes 7 without OT and 8 with it. For one unit, the number equals the "<n> in" count on `/attendance/at` for that unit with today's date and the current time. (manual)
  9. Given `npx vitest run` and `npx tsc --noEmit`, then both pass. (vitest + typecheck)
- Scope:
  - New `src/lib/presence.ts` (`presenceAt`, `hourlyCounts`) and `src/lib/presence.test.ts`. Uses `istAt`, `istDate`, `parseHhmm`, `minutesToHhmm`, `hhmm` from `src/lib/time.ts` and `DayCell` from `src/lib/attendance.ts`.
  - New page `src/app/(hr)/attendance/at/page.tsx`. It reuses `requireHr`, `loadSheet`, `canSeeUnit`, `FilterBar`/`UnitSelect`/`DateInput` from `src/components/filters.tsx`, and `Person`/`Empty`/`PageHeader` from `src/components/ui.tsx`.
  - `src/app/(hr)/attendance/page.tsx` (link), `src/app/(hr)/page.tsx` (KPI).
  - Roles: HR Admin (all units) and Unit HR (own unit). Read only, so no audit row and no schema change.
- Out of scope:
  - ~~Break pairing~~ (removed by P-012: presence now follows the pairs, #1).
  - Night shifts that cross midnight, and the device's in/out direction flag.
  - Several units on one presence page, and minute-level or live-updating charts.
  - Presence for employees on the phone.
- Open questions:
- History: 2026-12-15 created from P-006; 2026-12-15 req-verifier (Mode A): #8 states the KPI grid's `xl` column count (7 without OT, 8 with); 2026-12-16 changed by P-012 (req-gatherer): `presenceAt` follows `cell.pairs` / `cell.openIn` from REQ-016 instead of first-to-last, so a lunch break counts as out; #3 gains three pair cases; "Break pairing" removed from out of scope. Built after REQ-016. Stays `ready`. 2026-12-16 req-verifier (Mode A): #1 points at REQ-016 #5 for the locked-cell rebuild. 2026-12-16 req-coder: implemented. Files: new `src/lib/presence.ts`, `src/lib/presence.test.ts`, new `src/app/(hr)/attendance/at/page.tsx`, `src/app/(hr)/attendance/page.tsx` (link), `src/app/(hr)/page.tsx` ("Inside now" KPI, `xl:grid-cols-7`/`8`). On today at the current minute the page asks at `now` itself, so its count equals the Today KPI. The note "Shown as of now" appears only when a later time was asked for.
 2026-12-16 req-verifier (Mode B): verified. Criteria #1–#9 checked in the code; tsc exit 0, vitest 217/217. Live, in a rolled-back transaction with punches inserted for today: in/out/in → in, closed pair → out, one punch → in, four punches → out; a break counts as out; the Today KPI count (`presenceAt(cell, now, now)`) equals the `/attendance/at` count for the same unit at the current time (2 = 2); `hourlyCounts` gives numbers up to the current hour and null after.

### REQ-014: One employee's in and out times over a date range
- Status: verified
- Source: P-006, P-012   Priority: must
- Description: From an employee's page, HR opens a table of that employee's days over a chosen range (the current month by default, at most 62 days). Each row gives the status, in, out, worked, late, early, OT and every punch time of the day, and links to the day page. Worked and OT are the sums of in→out pairs (P-012, REQ-016), and Out is the last Out.
- Acceptance criteria:
  1. Given the pure `rangeFor(fromRaw, toRaw, today, maxDays = 62)` in `src/lib/attendance.ts`, then it returns `{ from, to, note }`:
     - an invalid or missing `to` becomes `today`, and a `to` after `today` becomes `today`;
     - an invalid or missing `from` becomes the first day of `to`'s month;
     - a `from` after `to` becomes `to`;
     - when the range is longer than `maxDays` days (both ends counted), `from` becomes `addDays(to, -(maxDays - 1))` and `note` is "Shown the last <maxDays> days up to <dateLabel(to)>." (so "Shown the last 62 days up to …" by default);
     - otherwise `note` is null.
     (vitest: defaults, future `to`, swapped ends, exactly 62 days, 63 days)
  2. Given the pure `punchTimesByDay(ats: Date[])` in `src/lib/attendance.ts`, then it returns a `Map<date, { time: string; label: "In" | "Out" | null }[]>` keyed by `istDate`, with each day's times as `hhmm` in time order. Punches just before and after IST midnight fall on their own days. (P-012) Within a day, the punches `dedupePunches` keeps are labelled In, Out, In … by order (the same labels as `pairPunches`, REQ-016), and a dropped double read has `label: null`. (vitest: 09:00, 09:01, 13:00, 14:00 → In, null, Out, In)
  3. Given a new page `src/app/(hr)/employees/[id]/attendance/page.tsx` at `/employees/<id>/attendance?from=…&to=…`, then it loads the employee with `employeeInScope(db, ctx, id)` from `src/lib/hrctx.ts`. An id that isn't a uuid, belongs to another tenant, or is in a unit the HR user can't see gives `notFound()`, as on the employee page: the same `/^[0-9a-f-]{36}$/i` check first, then `employeeInScope` inside `try`, with a caught `UserError` (it throws "Employee not found." or `Forbidden`, never `notFound` itself) turned into `notFound()`. A Unit HR opening an employee of another unit gets the 404. (manual)
  4. Given that page, then it shows a `FilterBar` with two `DateInput`s ("From", `name="from"`; "To", `name="to"`, max today), the range from #1 and its note when there is one. It loads `loadSheet(db, { tenantId, unitIds: [emp.unitId], from, to, today, employeeIds: [emp.id] })`, plus one query for the employee's non-voided punches in `[istStart(from), istStart(addDays(to, 1)))`, filtered on `tenant_id` and passed through `punchTimesByDay`. (manual)
  5. Given that page, then it has one row per non-blank day, oldest first, with:
     - Date (`dateLabel`);
     - Status (`StatusPill` with missing, leave code and regularised, as on the day page);
     - In and Out (`hhmm`; the "at work" badge for today's open day);
     - Worked (`duration`, or "—");
     - Late and Early ("<n> min" when above 0, else "—", from REQ-012);
     - OT, a column shown only when `ctx.features.overtime` is on ("—" for categories that earn none);
     - Punches: every non-voided punch time of the day, comma-separated, middle punches included (P-012: each time that counts carries its In/Out label from `pairPunches`, e.g. "In 09:00, Out 13:00, In 14:00, Out 17:30"; a double read inside the 2-minute window shows unlabelled, as "(09:01 double read)");
     - an "Open" link to `/attendance/day?e=<id>&d=<date>` (or "Fix" when `missingPunch`).
     Days before joining are left out. A locked month's rows come from the frozen copy, where the Punches column still lists the live punch times. (manual: compare a few rows with the day page)
  6. Given that page, then a totals line under the table reads "Present <n> · Absent <n> · Leave / CO / OD <n> / <n> / <n> · Missing punch <n> · Late <n> · Left early <n> · Worked <duration>", plus "· OT <duration>" with overtime on, from `totalsOf`. (manual)
  7. Given an inactive employee, whom `loadSheet` leaves out, then the page shows "No attendance to show: <name> is inactive." in place of the table. (manual)
  8. Given the employee page (`src/app/(hr)/employees/[id]/page.tsx`), then the "<Month> so far" card has a link "In and out by day ›" to `/employees/<id>/attendance`, which opens the current month by default. The page header has a "Back to <name>" link to the employee page. (manual)
  9. Given `npx vitest run` and `npx tsc --noEmit`, then both pass. (vitest + typecheck)
- Scope:
  - `src/lib/attendance.ts` (`rangeFor`, `punchTimesByDay`) with tests in a new `src/lib/attendance.test.ts` (or `src/lib/lib.test.ts`).
  - New page `src/app/(hr)/employees/[id]/attendance/page.tsx`. It reuses `requireHr`, `employeeInScope`, `loadSheet`, `totalsOf`, `StatusPill`, `FilterBar`, `DateInput` and the `hhmm`/`duration`/`dateLabel` helpers.
  - `src/app/(hr)/employees/[id]/page.tsx` (link only).
  - Roles: HR Admin (all units) and Unit HR (own unit, through `employeeInScope` → `assertUnit`). Read only: no audit row, no switch, no schema change.
- Out of scope:
  - Ranges over 62 days, and an Excel download of this view.
  - Editing from this page (the day page keeps all edits).
  - Days in a unit the employee belonged to before a transfer. The sheet loads only the employee's current unit, as `loadSheet` does today.
  - The same view on the phone (the phone month view already lists the employee's own days).
  - Night shifts that cross midnight, and the device's in/out flag. (Break pairing is no longer out of scope: P-012.)
- Open questions:
- History: 2026-12-15 created from P-006; 2026-12-15 req-verifier (Mode A): #1 note uses `maxDays`; #3 spells out the uuid check and catching `UserError` from `employeeInScope` (it doesn't call `notFound` itself); 2026-12-16 changed by P-012 (req-gatherer): worked/OT come from pairs via REQ-016 (no code here beyond what `loadSheet` gives); #2 `punchTimesByDay` returns `{time, label}` items and #5's Punches column labels In/Out and marks double reads; "Break pairing" removed from out of scope. Built after REQ-016. Stays `ready`. 2026-12-16 req-coder: implemented. Files: `src/lib/attendance.ts` (`rangeFor`, `punchTimesByDay`, using the new pure `labelPunches` in `src/lib/rules.ts`), `src/lib/attendance.test.ts`, new `src/app/(hr)/employees/[id]/attendance/page.tsx`, `src/app/(hr)/employees/[id]/page.tsx` (link in the card's header actions). The page makes `loadSheet` plus one punch query.
 2026-12-16 req-verifier (Mode B): verified. Criteria #1–#9 checked in the code; tsc exit 0, vitest 217/217. The page makes `loadSheet` plus one tenant-filtered punch query; `employeeInScope` refused an out-of-unit employee (`Forbidden`) in the live run, which the page turns into `notFound()`.

### REQ-015: In and out times in the register's Excel export
- Status: verified
- Source: P-006, P-012   Priority: must
- Description: The month register's "Download Excel" file gets a second sheet, "In-Out", with one row per employee per day: in, out, worked, late and early. The existing "Register" sheet stays exactly as it is. Worked is the sum of in→out pairs and Out is the last Out (P-012, REQ-016), taken from `loadSheet` as is.
- Acceptance criteria:
  1. Given the pure `hMm(min)` in `src/lib/time.ts`, then it returns hours and zero-padded minutes, for example 510 → "8:30", 65 → "1:05", 600 → "10:00", and 0 or less → "". (vitest)
  2. Given `registerWorkbook(sheet, unit, monthText, stateText, catName)` in `src/lib/excel.ts`, then the workbook has two worksheets, in order: "Register", unchanged (same title rows, header, codes, fills, widths and frozen panes as now), and "In-Out". (vitest: build a small hand-made `Sheet`, load the buffer back with ExcelJS, and check the sheet names and that the Register header, on row 4 after the two title rows and a blank row, is still `Employee ID, Name, Category, 1…n, P, A, L, CO, OD, Off, Missing`)
  3. Given the "In-Out" sheet, then:
     - row 1 is the header `Employee ID, Name, Date, Status, In, Out, Worked, Late (min), Early (min)` in the existing `headerStyle`, frozen below row 1;
     - then one row per employee (in `sheet.employees` order) per date (in `sheet.dates` order), skipping blank cells;
     - Date is the text `YYYY-MM-DD`;
     - Status is the register code (`P!` for a missing punch, else `statusCode(c)`, e.g. P, A, PL, CO, OD, WO, H, RG);
     - In and Out are `hhmm` text, empty when null (e.g. today's open day, absent, leave);
     - Worked is `hMm(workedMin)`;
     - Late and Early are numbers when above 0, else empty (0 and null alike).
     (vitest: on the hand-made sheet check a present row, a late and early row, an absent row with empty times, a missing-punch row with `P!`, an empty Out and an empty Early (Late filled when `lateMin > 0`), and that a blank cell has no row)
  4. Given `GET /api/export/register?unit=…&month=…` (`src/app/api/export/register/route.ts`), then it still checks `canSeeUnit` and `isMonth` (403 otherwise) and returns the two-sheet file. A locked month's In-Out sheet uses the frozen values, with Late and Early empty for months locked before `0007`. (manual: download from `/register` and open the file)
  5. Given `npx vitest run` and `npx tsc --noEmit`, then both pass. (vitest + typecheck)
- Scope:
  - `src/lib/time.ts` (`hMm`), `src/lib/excel.ts` (`registerWorkbook` adds the In-Out sheet), a new test (e.g. `src/lib/excel.test.ts`). The route `src/app/api/export/register/route.ts` needs no change beyond what REQ-012 brings through `loadSheet`.
  - Roles: HR Admin and Unit HR for the units they can see (unchanged route check). No schema change, no switch.
- Out of scope:
  - Changing the "Register" or "Overtime" sheets.
  - Middle punches or a punch list in Excel.
  - Exports over a custom date range or across several units.
  - A breaks column. Night shifts that cross midnight, and the device's in/out flag. (Break pairing itself is now in REQ-016, P-012.)
- Open questions:
- History: 2026-12-15 created from P-006; 2026-12-15 req-verifier (Mode A): #2 names row 4 for the Register header; #3 missing-punch row keeps Late (P-008 / verifier default), Early empty; 2026-12-16 changed by P-012 (req-gatherer): Worked follows the pairs from REQ-016 with no code change here; a missing-punch row (`P!`) is now any past day with an odd punch count; "Break pairing" removed from out of scope. Built after REQ-016. Stays `ready`. 2026-12-16 req-coder: implemented. Files: `src/lib/time.ts` (`hMm`), `src/lib/excel.ts` (In-Out sheet), new `src/lib/excel.test.ts`. Route unchanged. Checked live: the downloaded file has "Register" and "In-Out" sheets.
 2026-12-16 req-verifier (Mode B): verified. Criteria #1–#5 checked in the code; tsc exit 0, vitest 217/217 (`excel.test.ts`). Live, in a rolled-back transaction: the workbook of a freshly locked month has "Register" then "In-Out"; Unit 1 Nov (locked before 0007) has 618 In-Out rows with Late and Early empty.

### Working decisions for pairs, back navigation, the check-in card and punch fixes (REQ-016 to REQ-020)

These come from P-011 and P-012 and apply to REQ-016 to REQ-020. P-012 holds the user's answers and is binding. Where it disagrees with P-006 or P-011, P-012 wins. P-013 later reversed P-012 #4 (web check-in): REQ-020 is dropped and REQ-021 removes it; where P-013 disagrees with P-012, P-013 wins.

- **Leave for everyone (P-011 #1) is already specified.** REQ-009 (every category, every tenant), REQ-010 (linked HR users, HR Admin included) and REQ-011 (HR applies on someone's behalf) cover it. No new REQ. HR users with no employee record are linked to an existing one by an HR Admin (confirmed, P-012 #3).
- **Worked hours are the sum of in→out pairs (confirmed, P-012 #1; reverses P-006).** Pairing edge cases (P-012 ambiguity 1, gatherer defaults):
  - Labels come from order only, after `dedupePunches`: In, Out, In, Out …. The device's direction flag stays unused (it isn't stored).
  - An unpaired trailing In **today** means "still in". `computeDay` counts only closed pairs in `workedMin`. Screens that show a live figure (the phone card; the HR web card was dropped by P-013) add `now − openIn` on top, client-side.
  - An unpaired trailing In on a **past** day is a missing punch (`missingPunch`), and its open interval counts for nothing. A one-punch past day stays "missing punch, 0 worked", as today.
  - A stray extra punch beyond the 2-minute dedupe window flips the labels of every punch after it. This is accepted. The fix is a missed-punch fix request (REQ-019) or an HR manual punch or void on the day page.
  - Night shifts that cross midnight stay out of scope. A pair never crosses midnight.
  - A regularised day keeps worked = the shift.
- **Months already frozen keep their numbers (P-012 ambiguity 6, gatherer default, adjusted to the code).** Only **locked** months have stored values (`attendance_days.worked_min` / `ot_min`, written by `lockMonth`). They keep their first-to-last values until an HR Admin reopens the month. **Verified** months have no stored copy (`loadSheet` freezes only `status = "locked"`), so from REQ-016 on they show pair-based numbers like open months. Keeping them first-to-last would also make every later lock first-to-last, since only a verified month can be locked. A month verified before the change may now show new missing-punch days (odd counts), so `lockMonth` re-runs the missing-punch check that `verifyMonth` does (REQ-016 #7).
- **The missed-punch fix has its own switch and its own weekly limit (P-012 #2, ASSUMED reading of "all"; the user should confirm).** The two options offered were exclusive. "all" is read as the superset: a new switch `employee-app.punch-fix` (default off, set by ROQIT staff on the platform console like every switch) and a tenant setting `punchFixPerWeek` that the HR Admin edits in Settings → Rules, beside `regularisePerWeek`. HR can set both to match regularisation. Changing to "shared switch" later only means pointing `requestRights.punch_fix` at `employee-app.regularise`, with no data change.
- **Check-in is phone-only again (P-013, reverses P-012 #4; REQ-021).** The HR web app is only for managing others. HR users check in, ask for leave and ask for punch fixes on `/m` with their employee mobile, like any employee. The struck bullet below is kept for history.
- ~~**Check-in on the phone and in the HR web app (confirmed, P-012 #4; reverses P-011 ambiguity 3 and REQ-010's "own punches" out-of-scope line).**~~ Web check-in uses the phone's rules (P-012 ambiguity 4, gatherer default). It is only for an HR user linked to an active employee record (REQ-010) where the `employee-app.checkin` switch is on and the employee has `phone_checkin`. The browser's location must be inside the unit's geofence (`checkFence`), and the month must be open. Web punches get a new `punch_source` value `web` (P-012 ambiguity 5, gatherer default), so HR can tell them apart. That needs an additive migration.
- **Back button (P-011 #2, confirmed answer "Previous page").** It goes back in browser history when the previous page is in the same app area. Otherwise it goes to the page's parent. It is on every page of the HR web, phone and platform-console apps except the area home pages and the sign-in pages. It runs entirely in the browser, and after a form post it skips the reloaded copy of the same page.
- **Performance rule for every REQ here (P-011 #4, "best time and space complexity").** It is checked per REQ, by review plus the named criteria:
  1. A page loads its data in a fixed number of queries. No query runs inside a loop over employees, days or punches, and the count doesn't grow with the data. Queries filter on `tenant_id` and use the existing indexes (`punches_tenant_employee_at`, `entries_tenant_employee`, `employees_tenant_unit`, `attendance_days_tenant_unit`). The existing per-month `monthState` loops (at most 3 months) are allowed.
  2. Day computations are a single pass over the day's deduplicated punches: O(p) time and O(p) extra space after the existing O(p log p) sort in `dedupePunches`. No step is quadratic.
  3. No new npm dependency: `package.json` `dependencies` and `devDependencies` are unchanged. No chart or UI library is added.
  4. The Back button is O(1) per navigation and keeps at most 50 entries per browser tab (bounded space), with no server state.
- **Build order:** REQ-016 runs first in the in/out group (see the in/out working decisions). The full order is REQ-011 → REQ-016 → REQ-012 → REQ-013 → REQ-014 → REQ-015 → REQ-017 → REQ-018 → REQ-019 → REQ-020 (dropped) → REQ-021.
  - REQ-017 (Back) has no data dependency and could go earlier, but it edits the three layouts and `PhoneHeader`, which the others touch too.
  - REQ-018 needs REQ-012 (`lateEarly` on the cell) and REQ-016 (pairs).
  - REQ-019 needs REQ-018 (the card's fix link) and REQ-009 (`requestRights` rewritten).
  - REQ-020 needs REQ-010 (the link) and REQ-018 (the shared card). (Dropped by P-013.)
  - REQ-021 (P-013) comes last: it removes REQ-020's web UI and REQ-010's `/my-leave`, and is built together with REQ-010's changed criteria. No migration.
  - Migrations: after `0007` (REQ-012), REQ-020 took `0008_huge_vapor` (`punch_source` value `web`; built before REQ-019 at the user's request, 2026-12-16) and REQ-019 takes the next free number, `0009` (`entry_type` value `punch_fix` and `entries.punch_at`) (renumbered 2026-12-16: REQ-010 took `0006`, REQ-007 has none reserved). Both are additive (`ALTER TYPE … ADD VALUE`, `ADD COLUMN`). Generate each with `npx drizzle-kit generate` only after the previous one is in `drizzle/meta/_journal.json`, and correct the number in the REQ if drizzle-kit gives another. The dev-safety rule above still applies: restarting the compose app runs `db:migrate`, and any `db:reset` needs the user's OK.

### REQ-016: Worked hours are the sum of in→out pairs
- Status: verified
- Source: P-011, P-012   Priority: must
- Description: A day's worked hours become the total of its in→out pairs, so time out between an Out and the next In (lunch, a break) no longer counts. Punches are labelled In, Out, In, Out … by order. Overtime, regularisation eligibility, missing-punch marks, the day sheet, day page, register, Today, employee page, requests and the phone views all follow, because they read `computeDay`. Locked months keep their frozen numbers.
- Acceptance criteria:
  1. Given the pure `pairPunches(ps: Date[])` in `src/lib/rules.ts`, called with punches already sorted and deduplicated, then it returns `{ pairs: { inAt: Date; outAt: Date | null }[]; closedMin: number; openIn: Date | null }` in one pass:
     - `pairs[k] = { inAt: ps[2k], outAt: ps[2k+1] ?? null }`;
     - `closedMin = Math.round(Σ (outAt − inAt) over closed pairs / 60000)`, rounded once at the end;
     - `openIn` is the last punch when the count is odd, else null.

     (vitest: [] → no pairs, 0, null; 09:00 → one open pair, 0, 09:00; 09:00, 17:30 → 510, null; 09:00, 13:00, 14:00, 17:30 → 450, null; 09:00, 13:00, 14:00 → 240, openIn 14:00; 09:00:20 and 17:30:40 → 510, rounded once)
  2. Given `computeDay(input)`, then for the present path:
     - `inAt` = the first deduplicated punch (unchanged);
     - `outAt` = the last closed pair's `outAt` (the last punch when the count is even; the second-to-last when it is odd and 3 or more; null for one punch);
     - `workedMin` = `closedMin`;
     - `openIn` (new `DayResult` field) and `pairs` (new `DayResult` field) come from `pairPunches`;
     - `missingPunch` = `openIn !== null && !isToday` (was "exactly one punch on a past day");
     - `otMin` = `otFromExtra(workedMin − shiftMinutes, ot)` when `ot` and `outAt` are set and `missingPunch` is false, else 0;
     - the entry and regularised paths keep their status rules; a regularised day keeps `workedMin = shiftMinutes`.

     Every `DayResult` has `pairs` and `openIn` (`[]` and null with no punches). (vitest)
  3. Given `src/lib/rules.test.ts`, then:
     - the case "middle punches are ignored: first is in, last is out" (punches 13:00, 09:00, 17:30, 14:00, expecting 510) is replaced by "breaks don't count", expecting `workedMin` 450 and `outAt` 17:30;
     - new cases cover a past day 09:00, 13:00, 14:00 (`missingPunch` true, `workedMin` 240, `outAt` 13:00, `otMin` 0) and the same today (`missingPunch` false, `openIn` 14:00);
     - OT case: 08:00, 12:00, 12:30, 18:00 with shift 510 and the default rule gives worked 570 and OT 60;
     - the double-read case (09:00, 09:01 → missing punch) still passes, and so do all other existing cases, which have 0, 1 or 2 punches.

     The `requests.test.ts` cases asserting `workedMin` 510 on regularised days still pass. (vitest)
  4. Given `regulariseProblem`, then its `Pick` adds `missingPunch`. The "within 30 minutes of the full shift: nothing to regularise" refusal applies only when `outAt` is set **and** `missingPunch` is false, so a past day with an odd count can be regularised, and a day whose pairs add up short can be regularised. (vitest: 09:00, 13:00, 14:00, 17:30 with shift 510 is short by 60 → null; 09:00, 13:00, 14:00 past → null; 09:00, 17:30 → refused)
  5. Given `loadSheet` in `src/lib/attendance.ts`, then every `DayCell` carries `pairs` and `openIn`. `BLANK` has `[]` and null. Live cells take them from `computeDay`. Locked cells rebuild them from the frozen row: `[{ inAt, outAt }]` when `inAt` is set (with `outAt` possibly null), else `[]`; `openIn` is the frozen `inAt` when `outAt` is null and `missingPunch` is true, else null. No new query is added. (review, plus manual: the day sheet for a day with a lunch break shows worked without the break)
  6. Given a **locked** month, then its stored `worked_min` and `ot_min` are shown unchanged, also for days with more than two punches, until it is reopened. Given an **open or verified** month, then it shows pair-based numbers. (manual: lock a past month that has a 4-punch day, deploy, and check the register and day sheet are unchanged; reopen it and see the break removed)
  7. Given `lockMonth` in `src/lib/months.ts`, when the loaded sheet has any `missingPunch` cell, then it refuses with the same wording as `verifyMonth`: "<n> missing punch(es) left in <Month>. Fix them first." The refusal adds "Reopen the month to fix them.", because a verified month can't be edited. (manual: a month verified with a 3-punch day before this REQ can't be locked until it is reopened and fixed)
  8. Given the HR day page (`src/app/(hr)/attendance/day/page.tsx`) and the phone day view (`src/app/m/attendance/day/page.tsx`), then each counted punch shows its label "In" or "Out" (by `pairPunches` order). A double read dropped by `dedupePunches` shows "double read, not counted". When there is at least one gap between an Out and the next In, a "Breaks <duration>" line appears under Worked. (manual: AE-employee day with 4 punches)
  9. Given the HR day sheet (`/attendance`, the only screen with the "at work" badge today), then today's row shows the badge in the Out column whenever `openIn` is set (also after a lunch Out and a new In, when `outAt` holds the lunch Out), not only when `outAt` is null. The phone month view (`src/app/m/attendance/page.tsx`) shows today's open day as "<in> – at work" instead of "<in> – <lunch Out>". The register shows codes only and needs no change. (manual)
  10. Given the phone home `WorkTimer` (`src/components/client.tsx`, `src/app/m/page.tsx`), then it takes `closedMin` and `openSince` (the ISO `openIn`, or null) instead of `inAt`/`outAt`. It runs while `openSince` is set, and shows `closedMin + (now − openSince)` live, or `closedMin` when not running. The ring and the "left / extra / short" lines use that figure. The "Pressing again later moves your out-time." hint under the Check-in button is replaced by "Check out for a break and check in again: only the time between a check-in and its check-out counts." The button label is "Check in" when today's deduplicated punch count is even and "Check out" when it is odd. `phonePunch`'s message follows the same parity ("Checked in at …" / "Checked out at …"). (manual on `/m`: check in, out, in again; the timer resumes from the first pair's total)
  11. Given the performance rule, then `pairPunches` is a single loop with no nested loop or extra sort, `computeDay` calls it once, and `loadSheet` and the phone home make exactly as many queries as before this REQ. (review)
  12. Given `README.md`, then "The rules → Attendance" item 1 ("In and out: the first punch of the day is in, the last is out") is rewritten: worked = the sum of in→out pairs (breaks excluded), punches are labelled In/Out by order, an odd count on a past day is a missing punch, and locked months keep their frozen values. The phone "Home" line ("time worked since the first punch") says time worked across today's check-in/check-out pairs. No README line still says worked runs from the first punch to the last. (manual: `grep -n "first punch" README.md`)
  13. Given `npx vitest run` and `npx tsc --noEmit`, then both pass. (vitest + typecheck)
- Scope:
  - `src/lib/rules.ts` (`pairPunches`, `DayResult.pairs`/`openIn`, `computeDay`, `regulariseProblem`) and `src/lib/rules.test.ts`.
  - `src/lib/attendance.ts` (`DayCell`, `BLANK`, the locked-cell rebuild in `loadSheet`); `src/lib/months.ts` (`lockMonth` missing-punch check); `src/lib/phone.ts` (`phonePunch` message parity, using `dedupePunches`).
  - `src/components/client.tsx` (`WorkTimer` props) and `src/app/m/page.tsx` (props, button label, hint).
  - Screens that show the In/Out labels, breaks or the "at work" badge: `src/app/(hr)/attendance/page.tsx`, `src/app/(hr)/attendance/day/page.tsx`, `src/app/m/attendance/page.tsx`, `src/app/m/attendance/day/page.tsx`.
  - These follow automatically because they read `workedMin` / `otMin` from `loadSheet`, so there is nothing to change: the register (`src/app/(hr)/register/page.tsx`, codes and totals), `/overtime` and its Excel, the "Overtime this month" tiles, `src/lib/compoff.ts`, `src/app/(hr)/page.tsx` (Today), `src/app/(hr)/employees/[id]/page.tsx`, `src/app/(hr)/requests/page.tsx` and `src/app/m/team/page.tsx` (worked on regularise rows), and `src/lib/requests.ts` `eligibleDays`.
  - `README.md`.
  - No schema change, no switch, no new query. Roles: everyone who sees attendance, as today.
- Out of scope:
  - Reading the device's direction flag (it isn't stored; P-006, P-012).
  - Night shifts that cross midnight.
  - Recomputing locked months. Reopening a month recomputes it, as today.
  - Late or early marks per break (REQ-012 uses the first In and the last Out).
  - Correcting a flipped pairing automatically. Use REQ-019 or the day page.
- Open questions:
- History: 2026-12-16 created from P-011 #3 and P-012 #1 (reverses P-006's "first punch to last punch"). Gatherer defaults: P-012 ambiguity 1 (edge cases as in the working decisions); ambiguity 6 adjusted to the code (only locked months are frozen; verified months recompute and `lockMonth` re-checks missing punches). 2026-12-16 req-verifier (Mode A): #9 names the screens that really show "at work" (HR day sheet; phone month view gets "– at work"; the register has no badge and moves to "follow automatically"); #12 also rewrites README Attendance item 1 and the phone Home line. Gatherer's verified-months choice checked against `loadSheet` (freezes only `locked`) and `lockMonth` (needs `verified`): kept. 2026-12-16 req-coder: implemented. Files: `src/lib/rules.ts` (`pairPunches`, `PunchPair`, `DayResult.pairs`/`openIn`, `computeDay`, `regulariseProblem`; helpers `breakMinutes` and `labelPunches`, both single-pass), `src/lib/rules.test.ts`, `src/lib/attendance.ts` (locked-cell rebuild), `src/lib/months.ts` (`lockMonth` missing-punch check, shared `countMissing`), `src/lib/phone.ts` (message parity), `src/components/client.tsx` (`WorkTimer` takes `closedMin`/`openSince`), `src/app/m/page.tsx` (button label by parity, new hint, Out tile shows the last Out or "—" while in), `src/app/(hr)/attendance/page.tsx`, `src/app/(hr)/attendance/day/page.tsx` (In/Out column, "double read, not counted", Breaks line), `src/app/m/attendance/page.tsx`, `src/app/m/attendance/day/page.tsx`, `src/app/(hr)/page.tsx` (missing-punch card subtitle no longer says "One punch only"), `README.md`. No new query. Not exercised live: the `lockMonth` refusal and the 4-punch phone check-in/out flow (state-changing).
 2026-12-16 req-verifier (Mode B): verified. Criteria #1–#13 checked in the code; tsc exit 0, vitest 217/217. Live, in a rolled-back transaction: `lockMonth` on verified Unit 5 Nov with one extra punch refused with "1 missing punch left in Nov 2026. Fix them first. Reopen the month to fix them."; without it, the lock stored worked/OT equal to the pair-based live cells; today 4 punches gave worked 120 with out = the last Out; phone `phonePunch` ×3 gave "Checked in / Checked out / Checked in", `pairPunches` closedMin 60 with openSince = the third punch, button label "Check out", day cell worked 60 and still in. README has no first-to-last line left.

### REQ-017: A Back button on every page
- Status: verified
- Source: P-011   Priority: should
- Description: Every page in the HR web app, the phone app and the platform console, except each area's home page and the sign-in pages, has one "Back" control at the top. It returns to the page the user actually came from, when that page is in the same area of the app. Otherwise (opened from a bookmark, a new tab, another area or a reload with no history) it goes to the page's parent, e.g. `/attendance/day` → `/attendance`. After a form post that redirected back to the same page with `?ok=` or `?err=`, Back skips those copies and goes to where the user was before the page.
- Acceptance criteria:
  1. Given the pure `areaOf(pathname)` in a new `src/lib/back.ts`, then it returns `"phone"` for `/m` and `/m/...`, `"platform"` for `/platform` and `/platform/...`, and `"hr"` for everything else. (vitest)
  2. Given the pure `parentOf(pathname, search)` in `src/lib/back.ts`, then it drops the last path segment, with these exceptions:
     - an area home has no parent and returns null: `/`, `/m`, `/platform`;
     - the sign-in pages also return null: `/login`, `/m/login`, `/platform/login`;
     - a top-level page goes to its area home: `/requests` → `/`, `/m/leave` → `/m`;
     - `/platform/tenants/<id>` → `/platform`;
     - `/m/attendance/day?d=2026-12-03` → `/m/attendance?month=2026-12`.

     Examples: `/attendance/day` → `/attendance`, `/attendance/at` → `/attendance`, `/employees/<id>/attendance` → `/employees/<id>`, `/employees/<id>` → `/employees`, `/employees/new` → `/employees`, `/settings/rules` → `/settings`, `/settings` → `/`, `/leave/requests` → `/leave`, ~~`/my-leave` → `/`~~ (removed by P-013 / REQ-021: the page no longer exists), `/m/requests/new` → `/m/requests`. (vitest, one case each)
  3. Given the pure `sameScreen(a, b)` in `src/lib/back.ts`, then it is true when the two URLs have the same path and the same query once `ok` and `err` are removed. Given the pure `backSteps(stack, current)`, where `stack` is the tab's list of visited in-app URLs (oldest first, the current one last), then it returns how many history steps back reach the newest entry that is not `sameScreen` as `current` **and** is in the same area. It returns 0 when there is none. (vitest: [A, B] → 1; [A, B, B?ok=Saved] → 2; [A, B?err=x, B?ok=y] → 2; [/m/x, /attendance] → 0 (other area); [B] → 0)
  4. Given a new client component `BackButton` (in `src/components/client.tsx`) and a `NavTracker` mounted once in each area layout, then:
     - `NavTracker` appends each in-app URL (pathname + search) the tab visits, on client navigation and on full loads, to a list in `sessionStorage` (key `hrms_nav`), capped at the last 50 entries;
     - on a browser back/forward (`popstate`) it trims the list to match, so the list follows the real history;
     - every `sessionStorage` read and write is wrapped in try/catch. Without storage, `backSteps` is 0 and Back uses the parent.

     When clicked, `BackButton` calls `history.go(-n)` with `n = backSteps(...)` when `n > 0`, else `router.push(parentOf(...))`. It renders nothing when `parentOf` is null. (manual, plus #3)
  5. Given the HR layout (`src/app/(hr)/layout.tsx`), the phone layout (`src/app/m/layout.tsx`) and the console layout (`src/app/platform/(console)/layout.tsx`), then each renders one `BackButton` above the page content. Every page under them gets exactly one Back control. `PhoneHeader` (`src/components/phone.tsx`) no longer renders its own "Back" link: its `back` prop and every page's `back=` argument are removed, because `parentOf` gives the same fallbacks. The one-off links ("Back to the day list" on the day page, REQ-014's "Back to <name>") stay: they are named destinations, not history. (manual: one Back per page, none on `/`, `/m`, `/platform` or the sign-in pages)
  6. Given these steps in one tab: open `/attendance`, then a row's day page `/attendance/day?...`, then add a manual punch (redirect to the same page with `?ok=`), then click Back, then the browser lands on `/attendance` with its filters, not on the day page again. (manual)
  7. Given `/employees/<id>` opened directly in a new tab, when Back is clicked, then it goes to `/employees`. Given `/m/requests/new` reached from `/m/attendance/day?d=…`, when Back is clicked, then it returns to that day view. (manual)
  8. Given the Back control, then it is a `<button>` with the visible text "Back" and a left chevron, the same look as today's phone Back link, and is reachable by keyboard. (manual)
  9. Given the performance rule, then Back adds no server request of its own beyond the page it navigates to, no new dependency, and at most 50 stored entries. `backSteps` scans from the end and stops at the first match. (review)
  10. Given `npx vitest run` and `npx tsc --noEmit`, then both pass. (vitest + typecheck)
- Scope:
  - New `src/lib/back.ts` (pure: `areaOf`, `parentOf`, `sameScreen`, `backSteps`) and `src/lib/back.test.ts`.
  - `src/components/client.tsx` (`BackButton`, `NavTracker`), `src/components/phone.tsx` (`PhoneHeader` without `back`).
  - `src/app/(hr)/layout.tsx`, `src/app/m/layout.tsx`, `src/app/platform/(console)/layout.tsx`. Every phone page that passes `back=` to `PhoneHeader` (the `src/app/m/**/page.tsx` pages), and the custom back link in `src/app/m/attendance/page.tsx`.
  - No server state, no schema change, no switch, no audit. All roles.
- Out of scope:
  - A forward button, a breadcrumb trail, or history kept across tabs or sign-ins.
  - Changing the `back` hidden inputs used as redirect targets after a form post (`backPath` in `src/lib/flash.ts`). They are not navigation.
  - Back on the sign-in pages and the three area home pages.
- Open questions:
- History: 2026-12-16 created from P-011 #2 (answer "Previous page"). Gatherer defaults from P-011 ambiguity 6: scope (all three apps, not home or sign-in pages), same-area rule, skip the post-redirect copies; `sessionStorage` (per tab, capped at 50) is used so the history survives the phone card's `window.location.reload()`. 2026-12-16 req-coder: implemented. Files: new `src/lib/back.ts` (`areaOf`, `parentOf`, `sameScreen`, `backSteps`, `NAV_KEY` "hrms_nav", `NAV_CAP` 50) and `src/lib/back.test.ts` (every #2 example one case each, the five #3 `backSteps` cases, `sameScreen`, `areaOf`); `src/components/client.tsx` (`NavTracker`: appends pathname+search on each URL change unless it equals the last entry, trims to the last matching entry after `popstate`, capped at 50, every storage access in try/catch; `BackButton`: `<button type="button">` with ChevronLeft and "Back", phone Back look plus a focus ring, `history.go(-n)` when `backSteps` > 0 else `router.push(parentOf(...))`, renders nothing when `parentOf` is null); `src/app/(hr)/layout.tsx`, `src/app/m/layout.tsx`, `src/app/platform/(console)/layout.tsx` (one `NavTracker` in `Suspense` + one `BackButton` above the page); `src/components/phone.tsx` (`PhoneHeader` without `back`); `back=` removed from the six phone pages that passed it. Decisions: `backSteps` follows the literal #3 wording (skips other-area entries and keeps scanning, stops at the first same-area different screen); the month chevrons in `src/app/m/attendance/page.tsx` are month navigation, not a back link, so they stay. tsc exit 0, vitest 268/268. Live after restart: exactly one Back on `/requests`, `/attendance`, `/attendance/day`, `/employees/<id>`, `/employees/<id>/attendance`, `/my-leave`, `/settings/rules`, `/m/requests`, `/m/requests/new`, `/m/attendance`, `/m/attendance/day`, `/m/leave`, `/platform/tenants/<id>`; none on `/`, `/m`, `/platform`, `/login`, `/m/login`, `/platform/login`. Not exercised live: the click behaviour in a real browser (#6, #7). 2026-12-16 req-verifier (Mode B): verified. `back.test.ts` (27 cases) covers #1–#3; a tab model running NavTracker's exact append/trim algorithm with `backSteps`/`parentOf` gave #6 (`/attendance?…` → day → `?ok=` redirect → Back lands on `/attendance?…` with its filters; also with an `?err=` then `?ok=`), #7 (`/employees/<id>` with empty storage → `/employees`; `/m/requests/new` from `/m/attendance/day?d=…` → that day view, then Back → `/m/attendance?month=…`), the reload no-duplicate, the other-area fallback to the parent, and the cap of 50. The #6 result relies on server-action `redirect()` being a push, which Next 16.5.1 does (`redirect.js`: `isAction ? 'push' : 'replace'`). One `NavTracker` (in `Suspense`) and one `BackButton` per area layout; `PhoneHeader` has no `back`; no `back=` left in `src/app/m`. Not clicked in a real browser. 2026-12-16 changed by P-013: #2's `/my-leave` → `/` example is struck, because REQ-021 removes the page; REQ-021 #3 deletes that case from `src/lib/back.test.ts`. `parentOf` itself needs no change. Stays `verified`.

### REQ-018: Richer self check-in card on the phone
- Status: verified
- Source: P-011, P-012   Priority: must
- Description: The phone home's top card shows today in full: every punch of the day as a timeline labelled In and Out, how many check-ins and check-outs there were, hours worked (the sum of the pairs, live while checked in) against the shift (e.g. "7h 42m of 8h 30m"), time on breaks, the late and early flags from REQ-012, and today's overtime where the employee earns it. Device staff see the same card, without the button.
- Acceptance criteria:
  1. Given the pure `todaySummary(punches: { at: Date; source: PunchSource }[], cell, shift)` in a new `src/lib/today.ts`, then in one pass over the punches it returns:
     - `timeline`: each deduplicated punch with `label` "In" / "Out" and `source`, in time order;
     - `ins` and `outs` (the numbers of In and Out labels, so `ins − outs` is 0 or 1);
     - `closedMin` and `openIn` (from `pairPunches`, REQ-016);
     - `breakMin`: the sum of the gaps between each Out and the next In;
     - `shiftMin`;
     - `lateMin` and `earlyMin` (passed through from the cell, REQ-012);
     - `otMin` (the cell's, or null when the employee doesn't earn OT).

     (vitest: no punch; one In; In/Out; In/Out/In; In/Out/In/Out with a 60-minute break; a double read 09:00/09:01 counted once)
  2. Given `todaysPunches` in `src/lib/phone.ts`, then it returns `{ at, source }[]` from the same single query, which also selects `source`. `phonePunch` and the phone home are updated. No query is added. (review)
  3. Given the phone home (`src/app/m/page.tsx`) for any signed-in employee, then the card shows:
     - the live worked figure and ring (REQ-016 #10) with the line "<worked> of <shift>", e.g. "7h 42m of 8h 30m";
     - a line "<ins> check-in(s) · <outs> check-out(s)", plus "· Breaks <duration>" when `breakMin > 0`;
     - a timeline row of chips, one per punch, "In 09:02", "Out 13:01", … with a small source mark (Device, Phone, Manual, and Web once REQ-020 exists). It wraps on narrow screens and never scrolls the page sideways;
     - "Late <n> min" and/or "Left early <n> min" chips in the warning tone when the cell's `lateMin` / `earlyMin` > 0 (not shown for null or 0);
     - "Overtime today <duration>" when `can.overtime` is on, the employee's category is in `sheet.otCategoryIds` and `otMin > 0`; otherwise the existing "Shift done · <x> extra" line.

     The existing In / Out / Today strip stays; Out shows the last Out (REQ-016). (manual on `/m` for an employee with 4 punches today)
  4. Given an employee without phone check-in (device staff, or the `employee-app.checkin` switch off), then the same card shows their device punches, counts and worked figure, with no Check-in button, as today. (manual)
  5. Given no punch today, then the card shows "Not checked in yet", "0 check-ins · 0 check-outs", "0m of <shift>", and no timeline. On a leave, comp-off, on-duty or off day without punches, the existing note ("On leave today" …) shows instead, as today. (manual)
  6. Given the performance rule, then the phone home makes no more database queries than before this REQ (it reuses `todaysPunches`, `loadSheet` and the shift query already there), `todaySummary` is one loop over at most the day's punches, and no library is added. (review: count the `await db` / helper calls in `src/app/m/page.tsx` before and after)
  7. Given `npx vitest run` and `npx tsc --noEmit`, then both pass. (vitest + typecheck)
- Scope:
  - New `src/lib/today.ts` (`todaySummary`) and `src/lib/today.test.ts`; reuses `dedupePunches` and `pairPunches` (REQ-016) and the cell's `lateMin` / `earlyMin` (REQ-012).
  - `src/lib/phone.ts` (`todaysPunches` returns `{at, source}`), `src/app/m/page.tsx`.
  - A new shared card component, e.g. `TodayCard` in `src/components/today-card.tsx` (client, because the worked figure ticks), wrapping `WorkTimer`. It takes a `variant` ("phone" or "web") so REQ-020 can reuse it. (Note 2026-12-16, REQ-021 #2: `variant` and the web branch were removed with REQ-020's web card; the phone card is unchanged.)
  - Switches: `overtime` (OT line only), `employee-app.checkin` (button only, unchanged). No schema change. Role: employees on the phone.
- Out of scope:
  - The missed-punch fix itself (REQ-019, which adds the card's "Missed a punch? Fix it" link).
  - The card in the HR web app (REQ-020).
  - Past days on this card (the phone month and day views show those).
- Open questions:
- History: 2026-12-16 created from P-011 #3 ("self check button … timeline, count, check-in/check-out count, hours"), with worked = pairs per P-012 #1. Gatherer defaults from P-011 ambiguity 4: worked vs the shift length (`shiftMinutes`, default 09:00–17:30), late/early from REQ-012, OT only with `overtime` and an OT category. 2026-12-16 req-coder: implemented (built before REQ-017 and REQ-019 at the user's request; REQ-019's "Missed a punch? Fix it" link is not on the card yet). Files: new `src/lib/today.ts` (`todaySummary(punches, cell, { minutes, earnsOt })`, `dayNoteOf`, `countsLine`, `timelineChips`) and `src/lib/today.test.ts` (the six #1 cases, plus a check that the single loop equals `pairPunches(dedupePunches(…))` and `breakMinutes`, and late/early/OT pass-through); `src/lib/phone.ts` (`todaysPunches` returns `{at, source}[]` from the same query); new `src/components/today-card.tsx` (`TodayCard`, client, `variant` "phone" | "web", slots `header`/`footer`/`action`; chips with a Device/Phone/Manual/Web icon and screen-reader name, wrapping); `src/components/client.tsx` (`WorkTimer` gains `showOf` for "<worked> of <shift>" and `overtimeMin` for "Overtime today …"); `src/app/m/page.tsx` (uses `TodayCard`; the day note moved to `dayNoteOf`; Out tile from the timeline); `src/app/m/attendance/day/page.tsx` (Web source label); `README.md` (phone Home line). Decision: `todaySummary` does its own single loop (dedupe, label, pairs, breaks) rather than calling `dedupePunches` then `pairPunches`, to keep #1/#6's one pass; the test pins it to those functions' results. Query count on `/m` unchanged (todaysPunches, loadSheet, leave book, holiday, comp-off, shift, pendingForManager). tsc exit 0, vitest 226/226. Live: `/m` 200 for AE1004 with "0 check-ins · 0 check-outs", "0m of 8h 30m" and Check in. Not exercised live: the card with 4 punches (#3), device staff (#4) and leave-day note (#5), because the local DB has no punches today and that needs writes. 2026-12-16 req-verifier (Mode B): verified. tsc exit 0, vitest 226/226 (15 files). #1 cases all in `today.test.ts`, plus the pin to `pairPunches(dedupePunches)`/`breakMinutes`; `todaySummary` is one loop after the sort. #2 `todaysPunches` selects `source` in the same query. #3–#5 read in `TodayCard`/`WorkTimer` ("Not checked in yet", "0m of <shift>", counts, breaks, wrapping chips with Device/Phone/Manual/Web marks, warning-tone late/early chips, OT line, day note). Live (rolled back): punches 09:00 device, 09:01 device, 13:00 manual, 14:00 phone plus two web punches gave chips "In 09:00 device, Out 12:48 web, In 12:53 web, Out 13:00 manual, In 14:00 phone", "3 check-ins · 2 check-outs", closed 235 min (= the sheet cell's `workedMin` 235), breaks 65 min, open In 14:00, double read dropped. #6: `/m` query list unchanged, `package.json` unchanged since 2026-12-15 13:21. 2026-12-16 changed by P-013: the card is phone-only. REQ-021 #2 removes `TodayCard`'s `variant="web"` branch (Scope's "variant … so REQ-020 can reuse it" and Out of scope's "card in the HR web app (REQ-020)" no longer apply). The Web source mark in #3 stays, so web punches made before REQ-021 still show. Stays `verified`.

### REQ-019: Missed-punch fix request
- Status: verified
- Source: P-011, P-012   Priority: must
- Description: An employee who forgot to check in or out asks, from the phone, for a punch to be added. They give the day, the real time and a reason. The request waits for their reporting manager or HR, like other requests, and nothing changes while it waits. Once approved, a real punch is added at that time, so worked hours, late, early and OT are computed from it. It has its own switch (`employee-app.punch-fix`) and its own weekly limit in Settings → Rules. Regularisation stays as it is.
- Acceptance criteria:
  1. Given `src/db/schema.ts`, then `entry_type` gains `punch_fix` and `entries` gains `punchAt: timestamp("punch_at", { withTimezone: true })` (nullable; set only for `punch_fix`). `drizzle/0009_*.sql` (renumbered 2026-12-16: REQ-020 took `0008`) from `npx drizzle-kit generate` contains only `ALTER TYPE "entry_type" ADD VALUE 'punch_fix'` and `ALTER TABLE "entries" ADD COLUMN "punch_at" timestamp with time zone`. It has no DROP and no data change. (manual: read the SQL)
  2. Given `FEATURES` in `src/lib/features.ts`, then a new `employee-app.punch-fix` entry, default off, sits after `employee-app.regularise`. Its name is "Missed-punch fixes" and its description: "Employees ask from the phone for a forgotten check-in or check-out to be added at the real time. Once their manager or HR approves, the punch is added. How many a week: Settings → Rules." It follows the `employee-app` chain. Settings → Plan & features shows it with an icon. Only ROQIT staff switch it on, on the platform console. (vitest: the key is in `FEATURES`, off by default, and off when `employee-app` is off)
  3. Given `tenantSettingsSchema`, then it has `punchFixPerWeek: z.number().int().min(1).max(7).default(2)`. `readSettings({}).punchFixPerWeek` is 2, and values 0, 8 and "x" give 2. The `switches.test.ts` default `toEqual` case includes it. Settings → Rules shows "Missed-punch fixes a week" (select 1–7) only when the switch is on, else a hidden input keeps the value, exactly like `regularisePerWeek`. `saveRules` audits it in `rules.edit`. The default of 2 lets a forgotten In and Out on the same day both be fixed. (vitest + manual)
  4. Given `requestRights`, then it gains `punch_fix: f["employee-app.punch-fix"]`. `REQUEST_KINDS`, `ENTRY_LABEL` ("Missed punch fix") and the request kind map in `src/components/requests.tsx` (hint "Forgot to check in or out", verb "Fix a missed punch") include it. (vitest for `requestRights`)
  5. Given the pure `punchFixProblem({ cell, dayPunches, at, now, date })` in `src/lib/rules.ts`, then it returns null when the fix is allowed, or a message:
     - `at` is in the future → "A punch can't be in the future.";
     - `at` is not on `date` (IST) → "The time must be on <date>.";
     - the cell is blank → "There is no attendance for this day yet.";
     - the day is Leave, Comp-Off or On-Duty → "This day is already <Leave/…>.";
     - the day is regularised → "This day is regularised: it already counts the full shift.";
     - an existing non-voided punch is within 2 minutes (`DUPLICATE_WINDOW_MINUTES`) of `at` → "There is already a punch at HH:MM.".

     Off days and absent days are allowed (a forgotten check-in on a day with no punch is exactly the case regularisation can't cover). (vitest, one case each)
  6. Given `submitRequest` with kind `punch_fix` and a new `time` input (HH:MM, `parseHhmm`), then:
     - the request is single-day (`to = from`; `punch_fix` joins `regularise` and `comp_off_claim` in `submitRequest`'s `single` rule), and a date after today is refused;
     - the usual note (3+ letters), 30-days-back and open-month (`assertEditable`) rules apply;
     - `assertNoOverlap` runs as for the other kinds, so a pending or approved leave, comp-off, on-duty or regularisation on that day refuses the fix with its existing message (other `punch_fix` entries are ignored, #7);
     - `punchFixProblem` runs on the day's cell and punches (one `loadSheet` call and one punches query for that day);
     - a pending or approved `punch_fix` for the same day within 2 minutes of the time is refused ("You already asked for a punch at HH:MM on <date>.");
     - the week's limit counts `punch_fix` entries (pending or approved) in that Monday–Sunday week and refuses at `punchFixPerWeek` with "You can fix <n> missed punch(es) a week. The week <from> – <to> already has <used>.";
     - the entry stores `punch_at` and `status: "pending"`, `source: "employee"`, and is audited `punch_fix.request` with `details.time`.

     (manual, plus vitest for the pure parts)
  7. Given `assertNoOverlap`, then it ignores `punch_fix` entries as it ignores `comp_off_claim`, so a pending fix doesn't block leave on that day. Given `eligibleDays` (regularisation and comp-off claim day lists) and `regularisedInWeek`, then `punch_fix` entries neither take a day nor count toward the regularisation limit. Given `loadSheet`, then a `punch_fix` entry never changes a day (`isDayEntryType` stays false for it): it is neither a day entry nor a regularisation. Only the punch added on approval does. (vitest or manual: a pending fix, then HR adds leave on that day → allowed; on approval of the fix the re-check (#8) refuses it with "This day is already Leave.")
  8. Given `decideRequest` approving a `punch_fix`, then it:
     - re-runs `assertEditable` and `punchFixProblem` with the current punches (so a punch HR already added at that time refuses the approval with "There is already a punch at HH:MM.");
     - in the same transaction as the status update, inserts one `punches` row (`source: "manual"`, `at: punch_at`, `note: "Missed punch fixed: <reason>"`, `createdBy` = the HR user, or null when a manager decides on the phone);
     - writes the existing `punch_fix.approve` audit row with `details.time` and `details.punchId`.

     Rejecting adds no punch. The existing self-checks still hold: a manager can't decide their own request, and a linked HR user can't decide their own (REQ-010 #7). (manual: approve, then the day page lists the punch as Manual with the note, and worked/late/early change)
  9. Given the phone:
     - `/m/requests/new?type=punch_fix&d=<date>` shows the day picker (the last 30 days, open months, days `punchFixProblem` allows for some time), the selected day's current punches labelled In/Out, a time input (`type="time"`, required) and the reason. The intro reads "Forgot to check in or out? Give the real time. Once approved, the punch is added and your hours are worked out from it. You can fix <n> a week.";
     - the phone day view (`/m/attendance/day`) shows "Fix a missed punch" for an allowed day when the switch is on;
     - the home card (REQ-018) shows "Missed a punch? Fix it" when the switch is on and the month already loaded on the home has a `missingPunch` day in the last 7 days, or today has no punch and the time is past the shift start. The link goes to the newest such day.

     (manual)
  10. Given HR's Requests inbox (`src/app/(hr)/requests/page.tsx`) and the manager's `/m/team`, then a `punch_fix` row reads "Missed punch fix · <date> · add <In/Out by position> at HH:MM", with the day's current punches. The inbox gets a "Missed punch" filter tab. (manual)
  11. Given the performance rule, then submitting, approving and listing use a fixed number of queries (no query per day or per punch). `eligibleDays`-style day listing reuses one `loadSheet` and one entries query for the 30-day window, as `eligibleDays` does today. No new library. (review)
  12. Given `README.md`, then the switch table gains `employee-app.punch-fix`, the Rules bullet names the weekly limit, and "The rules → Requests" says an approved fix adds a manual punch at the given time. (manual)
  13. Given `npx vitest run` and `npx tsc --noEmit`, then both pass. (vitest + typecheck)
- Scope:
  - `src/db/schema.ts` (`entry_type`, `entries.punchAt`), new `drizzle/0009_*.sql`.
  - `src/lib/features.ts`, `src/lib/tenant-settings.ts`, `src/lib/switches.test.ts`, `src/lib/requests.test.ts`.
  - `src/lib/rules.ts` (`punchFixProblem`, `ENTRY_LABEL`), `src/lib/requests.ts` (`REQUEST_KINDS`, `requestRights`, `submitRequest`, `checkKind`, `decideRequest`, a day-listing helper beside `eligibleDays`), `src/lib/ops-attendance.ts` (`assertNoOverlap` ignores `punch_fix`).
  - `src/app/actions/phone.ts` (`submitRequestAction` passes `time`), `src/app/actions/config.ts` (`saveRulesAction` passes `punchFixPerWeek`), `src/app/(hr)/settings/rules/page.tsx`, `src/app/(hr)/settings/features/page.tsx` (icon).
  - Screens: `src/app/m/requests/new/page.tsx`, `src/app/m/requests/page.tsx`, `src/app/m/attendance/day/page.tsx`, `src/app/m/page.tsx` / `src/components/today-card.tsx` (link), `src/app/m/team/page.tsx`, `src/app/(hr)/requests/page.tsx`, `src/components/requests.tsx`.
  - `README.md`.
  - Roles: employees ask; the reporting manager (`managers` on) or HR (HR Admin anywhere, Unit HR in its unit) decides. Switch `employee-app.punch-fix`, set by ROQIT staff.
- Out of scope:
  - Removing a wrong punch by request (HR voids punches on the day page).
  - Fixes from the HR web app for one's own record (a linked HR user uses the phone, or another HR user adds the punch).
  - Changing regularisation, its switch or its limit.
  - Days more than 30 days back, or in a verified or locked month.
  - Storing whether the missing punch was an In or an Out. Labels come from order (P-006, P-012), so the position decides it.
- Open questions:
- History: 2026-12-16 created from P-011 #3b and P-012 #2. Gatherer defaults: P-012 ambiguity 2 (own switch and own limit, the superset reading of "all"; to be confirmed by the user, and cheap to change), ambiguity 3 (ROQIT sets the switch; the HR Admin sets the limit, default 2); P-011 ambiguity 5 otherwise (30 days back, open month, manual punch on approval). The In/Out choice is not stored, because order decides labels. 2026-12-16 req-verifier (Mode A): #6 adds `punch_fix` to the single-day rule and states `assertNoOverlap` runs on submit; #7 keeps `punch_fix` out of `eligibleDays`, `regularisedInWeek` and `isDayEntryType`. 2026-12-16 req-coder: implemented. Migration `drizzle/0009_flawless_electro.sql` (only `ALTER TYPE "public"."entry_type" ADD VALUE 'punch_fix'` and `ALTER TABLE "entries" ADD COLUMN "punch_at" timestamp with time zone`), applied with `npm run db:migrate`. Files: `src/db/schema.ts`; `src/lib/features.ts` (`employee-app.punch-fix` after regularise); `src/lib/tenant-settings.ts` (`punchFixPerWeek`, default 2); `src/lib/rules.ts` (`punchFixProblem`, `punchFixLabel`, `ENTRY_LABEL.punch_fix`); `src/lib/requests.ts` (`REQUEST_KINDS`, `requestRights`, `SubmitInput.time`, single-day rule, time parsing, one week query for the 2-minute duplicate and the limit, `checkKind` case with one `loadSheet` + one punches query, `punch_at` stored, `details.time`; `decideRequest` re-runs `checkKind` and inserts the manual punch in the decision's transaction with `details.time`/`punchId`; `eligibleDays` ignores fixes; new `punchFixDays` (one loadSheet, month states, one entries and one punches query) and `punchFixFacts` (one punches query for a list)); `src/lib/ops-attendance.ts` (`assertNoOverlap` ignores `punch_fix`); `src/lib/today.ts` (`punchFixLinkDay`); tests in `switches.test.ts`, `requests.test.ts`, `today.test.ts`; `src/app/actions/phone.ts`, `src/app/actions/config.ts`; screens `src/app/(hr)/settings/rules/page.tsx`, `src/app/(hr)/settings/features/page.tsx` (AlarmClockPlus), `src/app/m/requests/new/page.tsx`, `src/app/m/requests/page.tsx`, `src/app/m/attendance/day/page.tsx`, `src/app/m/page.tsx`, `src/components/today-card.tsx` (`fixHref`), `src/app/m/team/page.tsx`, `src/app/(hr)/requests/page.tsx` ("Missed punch" tab, "add In/Out at HH:MM" and "now: …"), `src/components/requests.tsx`; `src/app/(hr)/attendance/day/page.tsx` (a fix is not taken as the day's entry; a pending fix shows beside it); `README.md`. Seed: `enablePunchFixDemo` turns the switch on for Ardee only when it has no row for it (so a later Off sticks), and a line in `out/demo-logins.txt`; a fresh seed has it on with every switch. Decisions: the 2-minute checks use the dedupe window (`< 2 min`); the home link's "today" case needs today to be an absent working day past the shift start. tsc exit 0, vitest 268/268. Live (one rolled-back transaction, AE1002, approved by unit1.hr): 16 fixable days listed; a fix at 19:45 on 15 Dec stored `punch_fix`/pending/employee/`punch_at` 19:45; the same time again refused ("You already asked for a punch at 19:45 on …"); `assertNoOverlap` allowed leave over the pending fix; a future day refused; approval added one `manual` punch at 19:45 with `createdBy` = the HR user and note "Missed punch fixed: …", audit `punch_fix.approve` with `time` and `punchId`; a second fix approved after a punch at 21:01 refused ("There is already a punch at 21:01."); a third in the week refused ("You can fix 2 missed punches a week. …"); 0 `punch_fix` rows after rollback. GET 200: `/m/requests/new?type=punch_fix` (intro, time input), `/m/attendance/day` ("Fix a missed punch"), `/m` ("Missed a punch? Fix it"), `/requests?type=punch_fix`, `/settings/rules` (admin, the select), `/settings/features`. Not exercised live: a manager deciding on `/m/team` (code path shared, `createdBy` null). 2026-12-16 req-verifier (Mode B): verified. Every criterion read in the code (messages verbatim). Live, one rolled-back transaction for AE1005 (manager AE1002, the `decideTeamRequestAction` path): submit stored `punch_fix`/pending/employee/`punch_at`, audit `details.time`, no punch while pending; same time ±1 min, a future day, a future time today, a 1-letter note, no time and 40 days back were refused with the REQ's messages; `assertNoOverlap` allowed leave over the pending fix; `pendingForManager` + `punchFixFacts` gave "add In at 06:05 · now: no punches"; another employee deciding refused; the manager's approval added one `manual` punch (`createdBy` null, "Missed punch fixed: …"), audit `time` + `punchId`, and the day's cell changed (off → present with the In); a third fix in the week refused ("You can fix 2 missed punches a week. The week Mon 7 Dec 2026 – Sun 13 Dec 2026 already has 2."); approval after a punch 1 min later refused ("There is already a punch at 20:04."); reject added no punch; leave added over a pending fix, then approval refused ("This day is already Leave."); switch off refused. Counts before/after: 0 fixes, 4737 punches, 148 audit rows.

### REQ-020: Check in and out from the HR web app
- Status: dropped (withdrawn by P-013; superseded by REQ-021)
- Source: P-011, P-012, P-013   Priority: must
- Description: An HR user linked to their employee record (REQ-010) sees "My attendance today" on the HR Today page. It is the same card as the phone's (REQ-018). Where phone check-in applies to that employee, it also has a Check in / Check out button that uses the browser's location, the unit's geofence and the open-month rule, exactly as the phone does. Web punches are stored with the new source `web`.
- Acceptance criteria:
  1. Given `src/db/schema.ts`, then `punch_source` gains `web`. `drizzle/0008_*.sql` (renumbered 2026-12-16: built before REQ-019) from `npx drizzle-kit generate` contains only `ALTER TYPE "punch_source" ADD VALUE 'web'`. (manual: read the SQL)
  2. Given `phonePunch` in `src/lib/phone.ts`, then it takes a `source: "phone" | "web"` argument (default `"phone"`) and stores it. All its checks are unchanged: active, `phoneCheckin`, a finite location, the unit's location set, `checkFence`, the open month. The phone action passes `"phone"`. (review, plus manual)
  3. Given the Today page (`src/app/(hr)/page.tsx`) and an HR user whose `users.employee_id` links an active employee of the tenant (REQ-010), then a "My attendance today" card shows above the KPIs, built with `TodayCard` (REQ-018, `variant="web"`): the timeline, counts, worked of shift, breaks, late/early and OT as on the phone. An unlinked HR user, or one whose employee is inactive, sees no card. (manual: `unit1.hr@ardee.example` from the REQ-010 seed link)
  4. Given that card, when `employee-app.checkin` is on for the tenant and the linked employee has `phone_checkin`, then a "Check in" / "Check out" button (label by punch-count parity, REQ-016 #10) asks the browser for its location and posts it to a new server action `webPunchAction(pos)` in `src/app/actions/hr.ts`. The action:
     - signs the HR user in (`requireHr`) and loads the linked employee by `tenant_id` and id;
     - refuses with "Check-in from the web is not on for you." when the switch or `phone_checkin` is off, and with "Your HR account isn't linked to an active employee record. Ask an HR Admin." when there is no link;
     - calls `phonePunch(db, emp, pos, now, "web")`.

     The same fence and closed-month messages as on the phone come back. Otherwise the card is shown read-only, with the line "Your attendance comes from the face device at <unit>." (manual)
  5. Given the browser blocks location or has none, then the button shows the same messages as `CheckInButton` on the phone, worded for a computer: "Location is blocked. Allow location for this site in the browser, then try again." (manual)
  6. Given a web punch, then it appears on the HR day page and the employee's range view (REQ-014) with the source "Web", and on the phone card with the Web mark. Like phone punches, it writes no `audit_log` row: the punch row (source, lat, lng, accuracy) is the record. (manual)
  7. Given REQ-010 #13, then it still refuses a linked HR user adding or removing **manual** punches on their own record on the day page. A web self check-in is allowed, because it is a geofenced punch, not a manual one. (manual)
  8. Given the performance rule, then the Today page adds at most two queries for the card (the linked employee with its unit, and `todaysPunches`), plus one single-employee `loadSheet` for today, and none when the user is unlinked. No new library. (review)
  9. Given `README.md`, then the Sign-in / HR section says linked HR users can check in from the web under the same switch and geofence. The punch sources list gains "web". (manual)
  10. Given `npx vitest run` and `npx tsc --noEmit`, then both pass. (vitest + typecheck)
- Scope:
  - `src/db/schema.ts` (`punch_source`), new `drizzle/0008_*.sql`.
  - `src/lib/phone.ts` (`phonePunch` source), `src/app/actions/phone.ts` (passes `"phone"`), new `webPunchAction` in `src/app/actions/hr.ts`.
  - `src/components/client.tsx` (`CheckInButton` takes the action and wording as props), `src/components/today-card.tsx` (REQ-018), `src/app/(hr)/page.tsx`.
  - The source label wherever punch sources are shown: `src/app/(hr)/attendance/day/page.tsx` and the REQ-014 page.
  - `README.md`.
  - Roles: any HR user (HR Admin or Unit HR) linked to an employee record. Switch `employee-app.checkin`, plus `employees.phone_checkin`.
- Out of scope:
  - Check-in for HR users with no employee record (REQ-010, P-012 #3).
  - A location accuracy threshold. The phone has none either; the fence uses distance only.
  - Missed-punch fixes or leave from this card (REQ-019 on the phone; `/my-leave` from REQ-010).
  - Kiosk or shared-computer check-in for other employees.
- Open questions:
- History: 2026-12-16 created from P-012 #4 ("Phone and HR web"; reverses P-011 ambiguity 3 and REQ-010's "own punches" out-of-scope line). Gatherer defaults: P-012 ambiguity 4 (same rules as the phone; the card is on the Today page; read-only for linked users without check-in) and ambiguity 5 (new `web` source, migration `0010`). 2026-12-16 req-coder: implemented, before REQ-019 at the user's request, so the migration is `drizzle/0008_huge_vapor.sql` (only `ALTER TYPE "public"."punch_source" ADD VALUE 'web';`), applied with `npm run db:migrate`; REQ-019 now takes `0009`. Files: `src/db/schema.ts`, `src/lib/phone.ts` (`phonePunch(..., source = "phone")`, checks unchanged), `src/app/actions/phone.ts` (passes `"phone"`), `src/app/actions/hr.ts` (`webPunchAction`: `requireHr`, the linked employee is `ctx.self`, already loaded by `getHr` by `tenant_id` and id and active only; link message, then switch/`phone_checkin` message, then `phonePunch(..., "web")`), `src/components/client.tsx` (`CheckInButton` takes `action` and `device` "phone" | "web" for the wording), `src/app/(hr)/page.tsx` (`myToday`: one units⟕shifts query, `todaysPunches`, one single-employee `loadSheet` for today, in parallel with the page's sheet; none when unlinked; card above the unit filter and KPIs; read-only face-device line otherwise), `src/app/(hr)/attendance/day/page.tsx` ("Web" label, accuracy shown as for phone), `README.md` (Today, Sign-in / HR, punch sources in The rules #1). Demo seed (`src/db/seed.ts`, idempotent backfills, also on a fresh seed): AE1004 gets `phone_checkin` once (the new demo-logins line is the marker, so turning it off later sticks), and at the user's request admin@ardee.example gets its own employee record AE1071 (Meera Rao, Unit 1, Regular, General shift, reports to AE1001, joins today, phone check-in on, PL opening 6 for 2026, mobile = the admin's HR mobile) linked with saveUser's rules (active, not linked to another HR user); both lines are in `out/demo-logins.txt`. Not done: #6 for the REQ-014 range view: that page lists punch times only, with no source for any punch, and it is batch 2 under verification, so a "Web" mark there is left as a follow-up. tsc exit 0, vitest 226/226. Live after `docker restart`: `/` 200 for unit1.hr and admin (card, "Check in", "Works within 300 m of Unit 1"), no card for unit2.hr (unlinked); `/m` 200. In one rolled-back transaction for AE1004 and AE1071: a far-away position is refused ("You are 5,17,567 m from Unit 1 …"), then a web check-in and a check-out 5 minutes later succeed, store `source = web` with lat/lng/accuracy, read back as In:web Out:web, and write no audit row; 0 web punches remain after rollback. Not exercised live: the button in a real browser (location prompt, #5 wording) and the REQ-010 #13 own-manual-punch refusal (code unchanged). 2026-12-16 req-verifier (Mode B): sent back to `in-progress` for #6 only. Missing: the REQ-014 range view shows no punch source. `src/app/(hr)/employees/[id]/attendance/page.tsx:31-43` selects only `punches.at` and passes bare dates to `punchTimesByDay` (`src/lib/attendance.ts:348`), and the Punches column (`page.tsx:116`) prints "In 09:00" with no source, so a web punch is not marked "Web". To do: also select `punches.source` in that one query (no new query), carry it through `punchTimesByDay`'s items (keep the existing vitest cases green; add one for the source), and show the source on each Punches item, at least "Web" for `web` (e.g. "In 09:00 (Web)", or the same Device/Phone/Manual/Web labels as the day page). Everything else passes: tsc exit 0, vitest 226/226; `drizzle/0008_huge_vapor.sql` is only `ALTER TYPE "public"."punch_source" ADD VALUE 'web';` and is in the journal (#1); `phonePunch` checks unchanged, phone action passes "phone" (#2); card on Today above the filter and KPIs via `TodayCard variant="web"`, only when `ctx.self` (active, tenant-filtered) is set (#3); `webPunchAction` messages and order match #4; web wording for blocked location matches #5; HR day page and phone day page label "Web" (#6, partly); `assertNotOwnRecord` still on `addManualPunch`/`voidPunch` (#7); `myToday` = one units⟕shifts query + `todaysPunches` + one single-employee `loadSheet`, none when unlinked (#8); README Sign-in / HR and rule #1 (#9). Live, in rolled-back transactions for AE1071 (admin) and AE1004 (unit1.hr), both linked, active, `phone_checkin` on, switch on: a far position refused ("You are 12,34,372 m from Unit 1. Check-in works within 300 m of the site."), NaN refused, two web punches at the Unit 1 point stored `source = web` with lat/lng/accuracy and the right Checked out / Checked in by parity, no `audit_log` row (142 before and inside); 0 web punches after rollback. 2026-12-16 req-coder: #6 done. `src/app/(hr)/employees/[id]/attendance/page.tsx` selects `punches.source` in the same query and passes the rows to `punchTimesByDay`, which now takes `Date` or `{ at, source }` items and carries `source` on each item (the two existing cases unchanged, one new case in `src/lib/attendance.test.ts`); the Punches column shows e.g. "In 09:00 (Web)" with Device/Phone/Manual/Web, and "(09:01 double read, Device)". tsc exit 0, vitest 268/268; live the page shows "In 08:45 (Device)". 2026-12-16 req-verifier (Mode B): verified. `page.tsx:32-43` selects `source` in the same single query, `punchTimesByDay` (`src/lib/attendance.ts:351`) carries it, the Punches column prints "(Web)" etc. (`page.tsx:118-119`), new case in `attendance.test.ts`. The other criteria were already verified. 2026-12-16 dropped by P-013 ("HR web doesn't need check-in / check-out; it is only for managing; everything for oneself is in the `/m` app"; reverses P-012 #4). It was built and verified; REQ-021 removes the feature. What goes: #3 (the "My attendance today" card), #4 (the button and `webPunchAction`), #5 (the web wording of `CheckInButton`), #8 (`myToday`'s queries), #9 (the README web check-in text). What stays in the code, kept as harmless and needed to display old data: #1 (the `web` value in `punch_source` and migration `0008_huge_vapor`; removing an enum value is destructive), #2 (`phonePunch`'s `source` argument; the phone passes `"phone"`), #6 (the "Web" labels on the HR day page, the REQ-014 range view and the phone card), #7 (unchanged REQ-010 #13). No new `web` punch can be created after REQ-021.

### REQ-021: HR web is for managing others: remove own check-in card and My leave
- Status: verified
- Source: P-013   Priority: must
- Description: The HR web app is only for managing other people. Everything an HR user does for themselves (asking for and cancelling their own leave, checking in and out, asking for punch fixes) happens on the phone app (`/m`), signed in with their employee mobile, like every employee. This REQ removes the "My attendance today" card with its Check in / Check out button from the HR Today page, the `/my-leave` page and its sidebar item, and the server actions behind them, and rewords every message, hint, README line, comment and demo-login line that pointed HR users to them. Managing stays: HR applies leave on others' behalf (REQ-011), decides leave and missed-punch fixes in the Requests inbox (REQ-009, REQ-019), and sees punch source labels. The `users.employee_id` link and every self-check (REQ-010) stay.
- Acceptance criteria:
  1. Given the HR Today page (`src/app/(hr)/page.tsx`), for any HR user (linked or not, HR Admin or Unit HR), then it shows no "My attendance today" card and no Check in / Check out button. `myToday`, its `TodayCard`, `CheckInButton`, `webPunchAction`, `todaysPunches`, `todaySummary`/`timelineChips`/`dayNoteOf` imports (where only the card used them) and the `MapPin` header are gone from that file, and the page makes no query for the user's own employee (only the page's own `loadSheet` and what it had before REQ-020). (manual: `/` as `admin@ardee.example` and `unit1.hr@ardee.example`, both linked; review: `grep -n "myToday\|webPunchAction\|TodayCard\|CheckInButton" "src/app/(hr)/page.tsx"` finds nothing)
  2. Given `src/app/actions/hr.ts`, then `webPunchAction` is removed, and nothing in `src` imports it. Given `src/components/client.tsx`, then `CheckInButton` no longer takes `device` and its `WORDING.web` entry is removed (the phone wording is unchanged), and the comment on it names only the phone (`phonePunchAction`). Given `src/components/today-card.tsx`, then the `variant` prop and its `"web"` branch are removed, and so is the `action` prop (only the web branch rendered it); the `header` comment no longer mentions the web (the card renders as the phone variant does today, and `src/app/m/page.tsx` stops passing `variant`); the Device/Phone/Manual/Web source marks stay. `phonePunch(..., source = "phone")` in `src/lib/phone.ts` and the `web` value of `punch_source` stay unchanged. (review: `grep -rn "webPunchAction\|device=\"web\"\|variant=\"web\"" src` finds nothing; manual: `/m` home card looks and works as before for AE1004)
  3. Given the HR app, then:
     - `src/app/(hr)/my-leave/page.tsx` is deleted (the folder is gone) and any request to `/my-leave` gets the HR app's normal 404 page, for every user. No redirect and no flash message (decided: a removed page is simply not found; nothing links to it any more);
     - the sidebar in `src/app/(hr)/layout.tsx` has no "My leave" item for any user;
     - `submitOwnLeaveAction` and `cancelOwnRequestAction` are removed from `src/app/actions/hr.ts`;
     - `LeaveFields` in `src/components/apply-leave.tsx` loses its "My leave" mode: `employeeId` becomes required (both remaining callers, the employee page and the Requests inbox, pass it), and the comment "left out for "My leave"" goes;
     - the `["/my-leave", "", "/"]` case is removed from `src/lib/back.test.ts` (REQ-017 #2).

     (manual: GET `/my-leave` → 404 as a linked and an unlinked HR user; no "My leave" in the sidebar; review: `grep -rn "my-leave\|submitOwnLeaveAction\|cancelOwnRequestAction" src` finds nothing)
  4. Given `OWN_ADD` in `src/lib/scope.ts`, then it reads "Ask another HR user to add this for you, or ask for it on the phone app." (was "…, or use My leave."). The hard-coded copy at `src/app/(hr)/requests/page.tsx:116` is replaced by the `OWN_ADD` constant (no second copy of the text). `OWN_REMOVE` and `OWN_CHANGE` are unchanged. The day page's `addEntry`, `applyLeaveFor` (REQ-011 #1) and the inbox's "Apply leave for someone" with one's own record all show the new text. (manual: as `unit1.hr`, try to add a Leave for AE1004 on the attendance day page and to apply leave for AE1004 from the inbox; both show the new message; review: `grep -rn "use My leave" src` finds nothing)
  5. Given Settings → HR users (`src/app/(hr)/settings/users/page.tsx`), then the "Employee record (optional)" hint reads "Their own Employee ID, so they can't approve or change their own record. Blank: no link." (was "…, for My leave. …"). Saving, validation and audit of the link are unchanged (REQ-010 #1, #2). (manual)
  6. Given the code comments that describe the removed features, then they are reworded with no behaviour change:
     - `src/db/schema.ts:185` (`users.employeeId`): "The HR user's own employee record (REQ-010): no deciding or editing their own record. Their own leave and check-in are on `/m`.";
     - `src/lib/requests.ts` `submitRequest` doc comment (~line 170) and `cancelRequest` (~line 284): no mention of "My leave". The optional `by` / `via` parameters stay as they are (unused now by the app, harmless; removing them is not required);
     - `src/lib/session.ts:95` (`HrPage.self`): since nothing reads `ctx.self` after #1–#3, the `self` field and its query in `getHr` are removed (one query fewer per HR page). Self-checks use `ctx.user.employeeId` through `isOwnRecord` / `assertNotOwnRecord` and are unaffected;
     - `src/components/client.tsx:35` (see #2);
     - `src/db/seed.ts` comments at lines ~69, ~573–574, ~589, ~689 (see #7).

     (review: `grep -rn "My leave" src` finds only `src/app/m/leave/page.tsx`'s phone header "My leave", which stays, and the pre-REQ-021 legacy demo-login texts in `src/db/seed.ts` (`LEGACY_LINK_LINE`, `legacyAdminLine`), which #7 requires to hold the old text exactly; no comment, message or UI text names "My leave"; `npx tsc --noEmit` passes with `self` removed) (wording amended by req-verifier, Mode B, 2026-12-16: conflict with #7)
  7. Given `src/db/seed.ts` and `out/demo-logins.txt`, then:
     - `LINK_LINE` reads `    unit1.hr@ardee.example is linked to employee AE1004: for own leave and check-in, sign in to /m with AE1004's mobile 9000000004 (asks go to AE1004's manager or another HR user).`;
     - `adminLine(code)` reads `    admin@ardee.example is linked to employee <code> (Unit 1, phone check-in on, reports to AE1001): for own leave and check-in, sign in to /m with mobile <the admin's HR mobile> (within Unit 1's 300 m).`;
     - `WEB_LINE` (renamed e.g. `CHECKIN_LINE`) reads `    AE1004 has phone check-in on: unit1.hr checks in on /m, within Unit 1's radius (300 m).`;
     - the console log "Web check-in demo: …" becomes "Phone check-in demo: …".

     Idempotency (P-013 ambiguity 4, decided): the AE1004 `phone_checkin` backfill (`enableSampleWebCheckin`, may be renamed) runs only when the file contains **neither** the new line **nor** the pre-REQ-021 line (kept as a `LEGACY_*` constant holding the old text exactly). When the file has a legacy line (for the link, the check-in or the admin line), the seed replaces it **in place** with the new text, without calling the backfill and without adding a second line. A fresh seed (`db:reset`, only with the user's OK) writes only the new lines. The AE1004 → unit1.hr and AE1071 → admin links and both employees' `phone_checkin` stay as seeded. (manual, no `db:reset`: with the current `out/demo-logins.txt`, set AE1004's `phone_checkin` to false, run the seed against the existing DB, then AE1004's `phone_checkin` is still false, the file has each new line exactly once and none of the old lines; running the seed a second time changes nothing)
  8. Given `README.md`, then:
     - **Today** (line ~77): the sentence about "My attendance today" and the Check in / Check out button is removed;
     - **My leave** (line ~84): the bullet is removed. The "nobody decides, enters or removes their own leave, punches or opening balance" rule moves to the Requests bullet or the HR users text, worded e.g. "An HR user linked to their own employee record (Settings → HR users) can't decide, enter or remove their own leave, punches or opening balance.";
     - **Sign-in → HR** (line ~100): the web check-in sentence is replaced by "An HR user linked to an employee record asks for their own leave and checks in on the phone app (`/m`), signed in with that employee's mobile, like any employee (needs `employee-app`). The HR web app is for managing others.";
     - **The rules → Attendance #1** (line ~110): the punch sources read device, phone, manual, and `web` "(only from the earlier HR web check-in, which is no longer offered)", or equivalent; "Phone and web punches are geofenced" may stay.

     (manual: `grep -n "My attendance today\|My leave\|check in and out from the web" README.md` finds nothing)
  9. Given the managing features, then they behave exactly as before: REQ-011 "Apply leave" on the employee page and "Apply leave for someone" in the inbox (own record still excluded); REQ-009 and REQ-019 deciding in the Requests inbox, with "Your request" on the HR user's own linked employee's rows (REQ-010 #7); REQ-010 #8, #13 self-checks; the "Web" source label on the HR day page and the REQ-014 range view; REQ-018's phone card and REQ-019's phone flows for AE1004 and AE1071 on `/m`. (manual on Ardee: sign in to `/m` with 9000000004 as AE1004, send a leave request; as unit1.hr in the inbox the row shows "Your request"; as admin it can be decided)
  10. Given the performance rule, then the HR Today page makes fewer queries than before (the `myToday` queries are gone), every HR page makes one query fewer (`getHr` no longer loads `self`), and no dependency is added. (review)
  11. Given `npx vitest run` and `npx tsc --noEmit`, then both pass. (vitest + typecheck)
- Scope:
  - Remove: `src/app/(hr)/my-leave/page.tsx`; the nav item in `src/app/(hr)/layout.tsx`; `submitOwnLeaveAction`, `cancelOwnRequestAction`, `webPunchAction` in `src/app/actions/hr.ts`; `myToday` and the card in `src/app/(hr)/page.tsx`; `CheckInButton`'s `device` prop and web wording in `src/components/client.tsx`; `TodayCard`'s `variant` in `src/components/today-card.tsx` (and the `variant` argument in `src/app/m/page.tsx`); `LeaveFields`' optional-`employeeId` mode in `src/components/apply-leave.tsx`; `HrPage.self` and its query in `src/lib/session.ts`; the `/my-leave` case in `src/lib/back.test.ts`.
  - Reword: `OWN_ADD` in `src/lib/scope.ts` and `src/app/(hr)/requests/page.tsx:116`; `src/app/(hr)/settings/users/page.tsx` hint; comments in `src/db/schema.ts`, `src/lib/requests.ts`, `src/components/client.tsx`; `src/db/seed.ts` (`LINK_LINE`, `WEB_LINE`, `adminLine`, legacy-line replacement, log text, comments) and through it `out/demo-logins.txt`; `README.md`.
  - Keep (no change): `users.employee_id` and Settings → HR users linking; `isOwnRecord` / `assertNotOwnRecord` and every self-check; `applyLeaveFor` / `applyLeaveAction` (REQ-011); `submitRequest` / `cancelRequest` signatures; `phonePunch`'s `source`; `punch_source` `web`; the "Web" labels; REQ-018 / REQ-019 phone flows; `/m` sign-in (`src/app/actions/auth.ts`, gated by `employee-app` in `src/lib/session.ts`).
  - No schema change, no migration, no switch change, no new audit action. Roles: all HR users (HR Admin, Unit HR).
- Out of scope:
  - Migrating requests already sent from `/my-leave`: they are ordinary `pending` employee entries, cancelled on `/m` or decided in the inbox; their audit rows keep `via: "web"` (P-013 ambiguity 5, decided).
  - Removing the `web` value from `punch_source`, migration `0008`, `phonePunch`'s `source` argument, or the "Web" labels (destructive or needed to display existing punches; P-013 ambiguity 2).
  - Removing `users.employee_id` or any self-check (P-013 ambiguity 3).
  - Any self-service route for a linked HR user in a tenant without `employee-app`: another HR user adds their leave with REQ-011, approved at once (P-013 ambiguity 1; confirmed by the user, 2026-12-16: "ok"). HR users with no employee record still can't apply (REQ-010).
  - Opening `/m` where `employee-app` is off, or signing in to `/m` with the HR email.
  - Changes to `/m` itself (it already does everything an HR user needs for themselves).
- Open questions:
- History: 2026-12-16 created from P-013 ("hrms don't require checkin check out its only for managing purpose, all things will be in .m app"; answer "Move own leave to /m too"). Reverses P-012 #4 and REQ-010's web self-service; REQ-020 dropped. Decided at the user's request without further questions, taking P-013's defaults: ambiguity 1 (no-`employee-app` tenants: REQ-011 by another HR user), 2 (keep `web` enum, `source` arg, labels; remove the web-only UI wording), 3 (keep the link and self-checks; new hint), 4 (demo-logins reworded; the AE1004 backfill must not re-run: legacy lines replaced in place), 5 (no migration of `/my-leave` requests), 6 (REQ-010 → `ready`, REQ-020 → `dropped`). Gatherer choices: `/my-leave` becomes a plain 404 (no redirect stub); `HrPage.self` is removed because nothing reads it after the removal; `submitRequest`/`cancelRequest` keep their optional `by`/`via`. 2026-12-16 req-verifier (Mode A): checked against P-013 and the code (every "My leave" / web check-in hit in `src` and `README.md` is covered by #1–#8; the current `out/demo-logins.txt` holds the three legacy lines #7 replaces); #2 also removes `TodayCard`'s web-only `action` prop. Stays `ready`. 2026-12-16 req-coder: implemented (built together with REQ-010's changed criteria). Removed: `src/app/(hr)/my-leave/` (now the HR app's 404), the nav item in `src/app/(hr)/layout.tsx`, `submitOwnLeaveAction`, `cancelOwnRequestAction`, `webPunchAction` (and the unused `phonePunch`/`submitRequest`/`cancelRequest` imports) in `src/app/actions/hr.ts`, `myToday` and the card in `src/app/(hr)/page.tsx` (back to a single `loadSheet` plus `monthStates`), `CheckInButton`'s `device` and `WORDING.web` in `src/components/client.tsx`, `TodayCard`'s `variant`/`action` and web branch in `src/components/today-card.tsx` (`src/app/m/page.tsx` stops passing `variant`), `LeaveFields`' optional `employeeId` in `src/components/apply-leave.tsx`, `HrPage.self` and its query in `src/lib/session.ts`, the `/my-leave` case in `src/lib/back.test.ts`. Reworded: `OWN_ADD` in `src/lib/scope.ts`, `src/app/(hr)/requests/page.tsx` now throws `OWN_ADD`, the Settings → HR users hint, comments in `src/db/schema.ts` and `src/lib/requests.ts`, `src/db/seed.ts` (`LINK_LINE`, `CHECKIN_LINE` (was `WEB_LINE`), `adminLine`, `LEGACY_LINK_LINE`/`LEGACY_WEB_LINE`/`legacyAdminLine` with `replaceLegacyLines` replacing them in place before any other demo-logins step, `enableSamplePhoneCheckin` (was `enableSampleWebCheckin`) guarded by neither the new nor the legacy check-in line, log "Phone check-in demo"), `README.md` (Today, My leave bullet folded into Requests, Sign-in → HR, rule #1 sources). Kept: `phonePunch`'s `source`, `punch_source` `web`, the Web labels, every self-check, `submitRequest`/`cancelRequest` signatures. No schema change, no migration. Results: tsc exit 0 (after the rebuild cleared stale `.next/types` for `/my-leave`), vitest 267/267 (one fewer: the removed back case). #7 without `db:reset`: AE1004 `phone_checkin` set to false, `npm run db:seed` run twice: the three legacy lines were replaced in place (each new line once, no old line), AE1004 stayed false, the second run left the file byte-identical; the flag was then set back to true (as seeded) and `docker restart roqit-hrms-app` left the file and AE1004/AE1071 `phone_checkin` unchanged. Live GETs after restart with signed cookies: `/` 200 for unit1.hr, admin (both linked) and unit2.hr with no card, no "Check in" and no My leave link; `/my-leave` 404 for all three; `/requests` 200; `/requests?employee=<AE1004>` as unit1.hr shows the new OWN_ADD text; `/settings/users` shows the new hint; `/m` as AE1004 shows the card with Check in/out and punch chips. Grep checks #1–#4 and #8 find nothing. #6 grep: besides `src/app/m/leave/page.tsx`, `"My leave"` also appears in `src/db/seed.ts` `LEGACY_LINK_LINE` and `legacyAdminLine`, which #7 requires to hold the old text exactly. Not exercised live: the write paths of #4 (day page `addEntry`) and #9 (send from `/m`, decide in the inbox); code unchanged apart from the message constant. 2026-12-16 req-verifier (Mode B): verified. Every criterion checked against the code (#1–#8 greps find nothing beyond what is allowed; #6 grep wording amended to also allow the `LEGACY_*` seed texts that #7 requires verbatim: doc fix, no code change). tsc exit 0, vitest 267/267 (16 files). #4 and #9 exercised against the local DB in one rolled-back transaction: unit1.hr `addEntry` and `applyLeaveFor` on AE1004 both refused with the new `OWN_ADD` text; AE1004 sent a PL request via `submitRequest` (as `submitRequestAction` calls it): `pending`, `source: "employee"`, audit actor `employee` with no `via`, waiting for the manager; `isOwnRecord` true for unit1.hr (inbox shows "Your request") and false for admin; unit1.hr's `decideRequest` refused ("You can't decide your own request…"); admin approved it. Rollback confirmed (no test rows left). The no-`employee-app` default (REQ-011 by another HR user) confirmed by the user on 2026-12-16.

### REQ-022: Employee app (`/m`) layout for phone, tablet and laptop
- Status: implemented
- Source: P-014   Priority: must
- Description: The employee app keeps its phone look on phones and uses the extra width on tablets and laptops, instead of a 448 px strip in the middle of the screen. Phone (under 640 px): unchanged. Tablet (640–1023 px, portrait and landscape): a wider content column (up to 720 px), Home tiles 3–4 per row, the bottom bar stays (centred, no wider than the content). Laptop/desktop (1024 px and up): a left side nav replaces the bottom bar (same items, order, badge and current-page highlight), content sits in a centred column up to 1024 px, Home shows the today card on the left and the tiles on the right, and lists use the width. The look stays the phone app's (cards, colours, type); it does not become the HR web layout. Layout only: no data, rule, query or schema change.
- Acceptance criteria:
  1. Breakpoints are Tailwind's defaults and are applied with CSS classes only: phone `< sm` (640 px), tablet `sm`–`< lg` (640–1023 px), laptop `lg`+ (1024 px). No `window.innerWidth`, `matchMedia`, resize listener or user-agent sniffing decides the layout (no flash on load, server and client render the same HTML). (review: `grep -rn "innerWidth\|matchMedia\|userAgent" src/app/m src/components/nav.tsx src/components/phone.tsx src/components/today-card.tsx` finds nothing new)
  2. Given `src/app/m/layout.tsx`, then below 640 px the content column is exactly as today (`max-w-md`, 448 px, same padding, `pb-28` for the bar). From 640 px the column's max width is 45rem (720 px), centred. From 1024 px the page is a side nav plus a content column of max 64rem (1024 px) centred in the space right of the nav, and the bottom padding reserved for the bar is removed. The layout comment ("phone-sized, a floating bottom bar instead of a sidebar") is updated to describe the three sizes. (manual: emulation at 390, 768, 1280; review)
  3. Given `PhoneNav` in `src/components/nav.tsx`, then below 1024 px it is the floating bottom bar as today, and from 640 px its max width matches the content column (45rem) so it never spans a wide tablet screen. From 1024 px the bottom bar is not shown (`lg:hidden` or equivalent) and a vertical side nav is shown instead (in `PhoneNav` or a new `PhoneSideNav` in the same file): fixed or sticky at the left, full visible height (`dvh`), app logo and name at the top, then the same `items` in the same order with icon and label in a row (label at least 13 px), the same pending badge on Team, `aria-current="page"` and the `bg-primary-soft text-primary` highlight on the current item, and a hover state. Both navs are rendered from the one `items` array the layout already builds: no extra query, no second call to `directReports` / `pendingForManager`. Exactly one nav is visible at any width. (manual: 360, 820, 1024, 1440; review)
  4. Given Home (`src/app/m/page.tsx`), then:
     - below 640 px it looks as today (TodayCard, Flash, waiting card, Check in block, "Your month", 2-column tiles);
     - 640–767 px: the tile grid has 3 columns; 768–1023 px: 4 columns. The wide attendance tile keeps spanning 2 columns. No tile is narrower than 150 px;
     - from 1024 px: two columns side by side. Left: TodayCard (with WorkTimer and the In/Out/Today stats), Flash, the "waiting for you" card and the Check in / Check out block (or the face-device note). Right: "Your month" with the tiles in 2 columns;
     - the source order stays TodayCard → Check in → tiles, so keyboard and screen-reader order matches the phone. No content is added, removed or reworded. (manual: 390, 768, 820, 1024, 1440)
  5. Given the attendance month (`src/app/m/attendance/page.tsx`), then below 1024 px it is one column as today. From 1024 px the header, the 7-column calendar and the totals sit in a left column and the "Days" list in a right column. At 320 px the 7-column calendar fits the width (cells shrink, text stays readable at least 11 px) with no horizontal scroll. (manual: 320, 390, 1280)
  6. Given the list pages `/m/requests` (incl. punch fixes), `/m/team`, `/m/payslips`, `/m/documents`, `/m/holidays`, then from 640 px each list fills the content column (wider rows; long names, notes and reasons wrap or truncate with no overflow), and from 1024 px:
     - `/m/requests`: the "New request" buttons grid goes from 2 to 4 columns; "My requests" stays one list of full-width rows;
     - `/m/team`: "Waiting for you" cards are in a 2-column grid; "Team today" and "Decided by you" stay full-width lists;
     - `/m/payslips`, `/m/documents`, `/m/holidays`: full-width rows in one card (no change other than width).

     Buttons inside rows (Cancel, Approve, Reject, Download) keep their size and do not stretch to the row width. (manual: 390, 820, 1280)
  7. Given the forms `/m/requests/new` (leave, on duty, punch fix; also regularise and comp-off, which share the page) and the apply section of `/m/leave`, then at every width the form card is at most 36rem (576 px) wide, so date, time and select inputs never stretch across a laptop screen; the From/To date pair stays 2 columns. `/m/leave`'s balance grid keeps 3 columns below 640 px and may grow to 4–6 columns from 640 px; balances never wrap mid-number. (manual: 390, 1024, 1920)
  8. Given `/m/attendance/day`, `/m/me` and `/m/leave`'s history, then from 640 px they use the content column width with no side-by-side requirement, and text lines are never wider than the column. (manual: 820, 1440)
  9. Given `/m/login` (`src/app/m/login/page.tsx`, its own layout, not `AuthShell`), then below 640 px it looks as today; from 640 px the brand header and the sign-in card stay within a centred column of max 28rem (448 px) even though the `/m` layout column is wider, and the page shows no nav (as today, signed out). Every sign-in step (today the mobile step and the code step; also any identifier step a later REQ adds, e.g. email from P-015) fits 1024×768 and 844×390 without its submit button (today "Send code" / "Sign in") being cut off (it may need one scroll at 844×390). This criterion is about layout only: it does not fix the login's field labels, attributes or texts, which REQ-003 (and the REQ from P-015) own. (manual: 390, 844×390, 1280)
  10. Given `PhoneHeader` and `Tile` (`src/components/phone.tsx`), `TodayCard` (`src/components/today-card.tsx`), `CheckInButton` / `WorkTimer` / `BackButton` (`src/components/client.tsx`), then they render at every width without overflow; on laptop the Check in button is no wider than the left Home column. `BackButton` stays one control above the page content (REQ-017 #5) and on laptop sits at the top of the content column, not under the side nav.
  11. Given every `/m` page listed in P-014 at each of these emulated sizes: 320, 360×640, 390×844, 430×932, 768×1024, 820×1180, 1024×768, 1180×820, 1280×800, 1440×900, 1920×1080, and 844×390 (phone landscape), then `document.documentElement.scrollWidth <= window.innerWidth` (no horizontal page scroll), the nav is reachable, nothing overlaps the fixed bottom bar (the last list row can be scrolled above it), and every action of REQ-003, REQ-009, REQ-017, REQ-018, REQ-019 and REQ-021 still works there. Signed in as a demo employee (AE1004, mobile 9000000004, phone check-in on) and a demo manager with reports (AE1001, 9000000001) so Team and its badge show. (manual checklist in the verification log: page × width, pass/fail)
  12. Given the speed rule, then no page or the layout makes a new query or a per-row query; the side nav reuses the layout's `items`; no new dependency (`package.json` unchanged); no new client component other than the side nav (if it is split out). (review: diff of `src/app/m/**` touches only JSX/classNames; `package.json` unchanged)
  13. Given `npx vitest run` and `npx tsc --noEmit`, then both pass. (vitest + typecheck)
- Scope:
  - `src/app/m/layout.tsx` (column widths, side nav slot, bottom padding), `src/components/nav.tsx` (`PhoneNav` and the side nav), `src/components/phone.tsx` (`PhoneHeader`, `Tile`), `src/components/today-card.tsx` (only if needed to fit the left column), `src/components/client.tsx` (`CheckInButton`, `BackButton` widths only).
  - Pages: `src/app/m/page.tsx`, `src/app/m/attendance/page.tsx`, `src/app/m/attendance/day/page.tsx`, `src/app/m/leave/page.tsx`, `src/app/m/requests/page.tsx`, `src/app/m/requests/new/page.tsx`, `src/app/m/team/page.tsx`, `src/app/m/payslips/page.tsx`, `src/app/m/documents/page.tsx`, `src/app/m/holidays/page.tsx`, `src/app/m/me/page.tsx`, `src/app/m/login/page.tsx`.
  - Reused as is: the `items` array and its switch/category rules in the layout, `isActive` and `ICONS` in `nav.tsx`, every server action and `src/lib/*` function.
  - No server action, no `src/lib/*` logic, no schema, no migration, no switch, no audit. Role: employees (and linked HR users) on `/m`.
- Out of scope:
  - HR web (`src/app/(hr)/**`), the platform console, `AuthShell` (`src/components/auth.tsx`) and the HR login: no visible change.
  - Dark mode; new features, content or wording on any page; a different navigation structure (same items, same order).
  - Platform fixes (safe areas, `dvh`, input zoom, icons, manifest, focus rings, touch targets): REQ-023.
  - Automated screenshot or device tests (Playwright etc.): the user chose emulation only, no new dependency.
- Open questions:
- History: 2026-12-16 created from P-014 ("now make employee site responsive with all types of devices laptop tab mobile ios , anroid windows"). Confirmed by the user on 2026-12-16: wide layout "Side nav + 2 columns" (phone unchanged; tablet ~720 px column, Home tiles 3–4 per row, bottom bar kept; laptop left side nav instead of the bar, ~1024 px content, Home TodayCard left + tiles right, lists widen; keep the phone look, not HR web); testing "Emulation only" (no new dependency). Gatherer choices: exact widths 45rem / 64rem / 36rem forms / 28rem login; tile columns 3 at `sm`, 4 at `md`; per-page laptop arrangement in #5–#8; note that `/m/login` does not use `AuthShell` (P-014 "What the code has today" said it did; checked: it has its own markup), so `AuthShell` is untouched. 2026-12-16 req-verifier (Mode A): checked against P-014, the user's answers and the code; #9 reworded so it constrains only layout, not the login's fields or texts (P-015 will change them). Stays `ready`. 2026-12-16 req-coder: implemented (with REQ-023). Files: `src/app/m/layout.tsx` (comment for three sizes; column `max-w-md` → `sm:max-w-[720px]` → `lg:max-w-[1024px]` right of the side nav, `pb-28 lg:pb-0`), `src/components/nav.tsx` (`PhoneNav` `sm:max-w-[720px] lg:hidden`; new client `PhoneSideNav` from the same `items`, `hidden lg:flex`, `h-dvh`, logo + "ROQIT HRMS", 14 px labels, badge, `aria-current`, `bg-primary-soft text-primary`, hover), `src/app/m/page.tsx` (two wrappers, `lg:grid-cols-2`; tiles `grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-2`), `src/app/m/attendance/page.tsx` (left month / right Days at `lg`; calendar gap/padding smaller below 360 px; status code 10 → 11 px), `src/app/m/requests/page.tsx` (`lg:grid-cols-4`, odd last button `lg:col-span-1`, notes wrap), `src/app/m/team/page.tsx` (waiting cards `lg:grid-cols-2`), `src/app/m/requests/new/page.tsx` (page max 576 px + gutter), `src/app/m/leave/page.tsx` (balances `whitespace-nowrap`), `src/app/m/payslips|me/page.tsx` (min-w-0 / wrap), `src/app/m/login/page.tsx` (`mx-auto max-w-md` column), `src/components/phone.tsx` (wrap, hover). Deviation: widths are written in px (720/1024/576), not rem: the app's root font is 14 px, so `45rem` would be 630 px and the 4-column tiles at 768 px only 141 px (fails #4); px gives the agreed 720 px and 165 px tiles. `/m/login` stays `max-w-md` (392 px at the 14 px root, the same as today) rather than a literal 448 px. `/m/leave` has no apply form today (links only), so #7 applies to `/m/requests/new` only; the balance grid kept at 3 columns (it shows at most 3). No new query, no `package.json` change. Results: tsc exit 0; vitest 271/271 (17 files). Emulation with headless Chrome via CDP (a scratch script outside the repo, no dependency) as AE1004 and AE1001 over 12 pages × the 12 sizes of #11 (276 loads): no horizontal scroll, exactly one nav visible (side nav only from 1024), no `/m` field under 16 px, 0 failures; min Home tile 165 px at 768/820, 186 px at 1024; `/m/login` 392 px wide at 844–1280, Send code at y=375 (844×390 needs one scroll, page 430 px). Not exercised: the write actions of REQ-003/009/017/018/019/021 at each width (layout-only change; no action or handler touched).

### REQ-023: Employee app works properly on iOS, Android and Windows (PWA, safe areas, input zoom, focus, touch)
- Status: implemented
- Source: P-014   Priority: must
- Description: The employee app behaves well on each platform, in the browser and installed to the home screen. iOS: content clears the notch and home indicator, pages fit the visible height under the Safari toolbar, tapping an input does not zoom the page, and "Add to Home Screen" gives a proper icon and full-screen app. Android: the app is installable with proper icons and one theme colour, and the installed app stays on `/m` (HR links open in the browser). Windows and keyboards: every control shows a visible focus ring, layouts hold at 125%/150% display scaling and 200% zoom. Touch targets are big enough everywhere. HR web screens do not change.
- Acceptance criteria:
  1. **Viewport and safe areas.** Given `viewport` in `src/app/layout.tsx`, then it keeps `themeColor: "#2b2f6b"`, `width: "device-width"`, `initialScale: 1`. Given a `viewport` export in `src/app/m/layout.tsx` (Next merges segment viewports), then `/m` pages get `viewportFit: "cover"`; the root viewport does **not** get it, so HR and console pages on a notched phone in landscape are unchanged (amended by req-verifier, Mode A: `viewportFit` on the root would let HR content run under the notch). Neither sets `maximumScale` or `userScalable: false` (zoom stays allowed). (review: `curl -s <app>/m/login` has `viewport-fit=cover` in the viewport meta, `curl -s <app>/login` does not) Given `/m`, then the content and both navs pad with `env(safe-area-inset-top/left/right/bottom)` so nothing sits under the notch, the rounded corners or the home indicator in portrait or landscape: the layout's top padding uses `max(env(safe-area-inset-top), <today's top padding>)`, left/right use `env(safe-area-inset-left/right)` added to today's 16 px gutter, the bottom bar keeps its existing `max(env(safe-area-inset-bottom),0.75rem)`, the side nav pads top and bottom with the insets, and `/m/login`'s brand header extends under the status bar with its text below the inset. HR pages: no visible change (insets are 0 on desktop; the HR layout is not edited). (review; manual: Chrome DevTools iPhone 14/15 Pro emulation portrait and 844×390 landscape)
  2. **Visible height.** Given `src/app/m/layout.tsx` and `src/app/m/login/page.tsx`, then `min-h-screen` is replaced with `min-h-dvh` (Tailwind v4 `100dvh`); the side nav's height uses `h-dvh`. The root `body` in `src/app/layout.tsx` and the HR/console layouts are unchanged. (review: `grep -rn "min-h-screen\|h-screen\|100vh" src/app/m` finds nothing)
  3. **No zoom on focus.** Given any text-entry `<input>` (text, tel, email, number, date, time; file, radio and checkbox excluded), `<select>` or `<textarea>` on any `/m` page, then its computed font size is at least 16 px at every width (mobile and OTP fields already are; the `.input` default 13.5 px, the date/time inputs in `src/app/m/requests/new/page.tsx` and the selects/notes are not). This is done by a rule scoped to `/m` only (e.g. a `phone-app` class on the `/m` layout root with `.phone-app .input, .phone-app select, .phone-app textarea { font-size: 16px }` in `src/app/globals.css`, or `text-base` on each `/m` field), so `.input` stays 13.5 px on HR web and the console. If it is a stylesheet rule, it goes inside the existing `@layer components` block (after `.input`), not unlayered, so a field's own larger size utility still wins (the OTP field's `text-[18px]` stays 18 px). (amended by req-verifier, Mode A: an unlayered rule would beat Tailwind v4's utilities layer and shrink the OTP field) Native date and time inputs on `/m` have the same height (`h-11`) and full width as the other fields, including on iOS (`appearance` / `min-width: 0` fix so iOS Safari's date field does not collapse or overflow). (manual: DevTools computed style on `/m/requests/new?type=punch_fix` and `/m/login`, and on HR `/requests` "Apply leave" still 13.5 px; review)
  4. **iOS home screen.** Given `metadata` in `src/app/layout.tsx`, then it has `appleWebApp: { capable: true, title: "ROQIT HRMS", statusBarStyle: "default" }` and the page HTML has exactly one `<link rel="apple-touch-icon">`, pointing to a 180×180 PNG (opaque background, logo centred). Since `public/roqit-logo.png` is 281×294 (not square, no other sizes) and no image tool is in `package.json` (`sharp` exists in the container only as Next's own optional transitive dependency; importing it directly would be an undeclared dependency), the icons are produced with Next's built-in `ImageResponse` from `next/og` (no new dependency; checked present in the container, Next 16.5.1) in a route handler (e.g. `src/app/icons/[size]/route.tsx` serving `/icons/180`, or a fixed `src/app/icons/apple/route.tsx`) drawing the existing logo (read from `public/roqit-logo.png`) on the brand colour. `metadata.icons.apple` points to that route URL (replacing `"/roqit-logo.png"`), so there is exactly one apple link; `icons.icon` keeps `/roqit-logo.png` (the HR/console favicon is unchanged). Do **not** use the `apple-icon.tsx` / `icon.tsx` file conventions: Next 16 drops file-based icons whenever `metadata.icons` is set (checked in `next/dist/lib/metadata/resolve-metadata.js`: leaf static icons are added only `if (!resolvedMetadata.icons)`), so the apple link would silently disappear, and removing `metadata.icons` instead would change the HR favicon (amended by req-verifier, Mode A). Also check that the HTML of `/` and `/m/login` still has one `<link rel="icon" href="/roqit-logo.png">`. (manual: `curl -s <app>/m/login | grep -o '<link[^>]*apple[^>]*>'` shows one link and `<meta name="apple-mobile-web-app-capable"` or `mobile-web-app-capable`; fetching the icon returns `image/png` with IHDR width = height = 180, read with `node -e` on the downloaded bytes 16–23)
  5. **Android install.** Given `src/app/manifest.ts`, then: `start_url: "/m"`, `scope: "/m"` (was `/`; confirmed by the user: links to HR pages open in the browser, not inside the installed app), `id: "/m"`, `display: "standalone"`, `background_color: "#fcfcfe"`, `theme_color: "#2b2f6b"` (the same value as the viewport `themeColor`; the old `#3b4fd0` is gone), and `icons` with at least: a 192×192 PNG (`purpose: "any"`), a 512×512 PNG (`purpose: "any"`) and a 512×512 PNG with `purpose: "maskable"` whose logo lies inside the central 80 % safe zone on a solid full-bleed background. The icons are generated with `next/og` `ImageResponse` in the same route handler(s) as #4 (not the `icon.tsx` file convention, see #4), cached as static (e.g. `generateStaticParams` for the sizes, or `export const dynamic = "force-static"`) (no per-request work beyond Next's build-time or first-request generation), and served without sign-in. The `/roqit-logo.png` entry with `sizes: "any"` is removed from the manifest (its real size is 281×294). (manual: `curl -s <app>/manifest.webmanifest` shows the values; each icon URL returns 200 `image/png` with IHDR width/height equal to the declared `sizes`; Chrome DevTools → Application → Manifest shows no errors or install warnings other than the missing service worker, if Chrome reports one)
  6. **Android back gesture.** Given the installed app or Chrome on Android, when the user uses the system back gesture on any `/m` page, then it goes back like the browser history (and so like REQ-017's Back button when the previous page is in `/m`); no code is needed beyond not breaking history. (manual: emulation, browser back button as stand-in)
  7. **Keyboard focus (Windows/desktop).** Given keyboard Tab navigation on `/m` at 1280 px and at 390 px, then every focusable element shows a visible focus ring (`focus-visible:ring-2 focus-visible:ring-ring` or equivalent, at least 2 px and visible on its background): bottom-bar and side-nav links, `Tile`, the Home "waiting for you" card link, `CheckInButton`, `BackButton` (already has one), list-row links and row buttons on requests/team/payslips/documents/holidays/attendance, the calendar day links, and `.btn`/`.input` (already have one). On the dark TodayCard and login brand header, rings use a light colour (e.g. `ring-white/70`) so they are visible. Mouse clicks do not show the ring (`focus-visible`, not `focus`). (manual: Tab through Home, attendance, requests/new at 1280 and 390)
  8. **Hover (desktop).** Given a mouse at 1024 px and up, then nav items, tiles and list-row links have a hover state (background or text change), and `active:scale-*` press effects remain for touch. (manual)
  9. **Touch targets.** Given every interactive element on `/m` (nav links, tiles, buttons, inputs, selects, the radio rows of the punch-fix / regularise day pickers, row actions like Cancel/Approve/Reject/Download, calendar days, Back, "Send a new code" / "Use a different mobile" (or its successor text from P-015) on login), then its hit area is at least 44×44 CSS px at every width, using padding or a larger invisible hit area where the visual stays smaller. Exceptions: links inside running text, and calendar day cells at 320–359 px where seven columns cannot reach 44 px (they must be at least 32 px there and 44 px tall). `BackButton` gets its larger hit area on `/m` only (via its `className` prop or the `/m` wrapper), so the HR and console Back button look and size are unchanged. (manual: DevTools element box sizes at 360 and 390; review)
  10. **Scaling and zoom.** Given Windows display scaling, emulated with DevTools device pixel ratio 1.25 at 1536×864 and 1.5 at 1280×720, then the laptop layout (REQ-022) shows without overlap, cut-off text or horizontal scroll. Given 200% browser zoom at 1280×800 (= 640 px CSS width, the tablet layout), and Chrome's "large" font size setting at 390 px, then every page stays usable: no horizontal page scroll, the nav reachable, no text clipped inside fixed-height boxes (bottom-bar labels may wrap or the bar may grow, but not overflow). (manual)
  11. **Check in reachable.** Given Home at 360×640 for an employee with phone check-in on (AE1004), no punches yet today and no "waiting for you" card, then the Check in button is fully visible without scrolling, above the bottom bar. If it is not today, the coder may tighten TodayCard and Home vertical spacing below 640 px (padding, margins, gaps only; no content removed or moved), and reports the change. (manual: 360×640 emulation; if AE1004 has punches today, check the Check out button the same way with the punch chips showing, as long as they fit on one line)
  12. **Location denied.** Given `CheckInButton`, when location permission is denied (DevTools sensor override / blocked permission), then the existing `WORDING.phone.blocked` message shows; wording may be made platform-neutral ("Allow location for this site in your browser or phone settings, then try again.") since it now also runs on laptops. No other change to check-in logic (REQ-018). (manual)
  13. **Reduced motion.** Given `prefers-reduced-motion: reduce` (DevTools rendering emulation), then the existing rule in `src/app/globals.css` still disables `rise` animations, and no new animation (side nav, hover) ignores it. (manual; review)
  14. **HR unaffected.** Given the HR web app (`/`, `/requests`, `/attendance`, `/login`) and the console (`/platform/login`) at 1280 px, then they look as before: `.input` 13.5 px, `.btn` h-9, the HR Back button size, `AuthShell` and the HR layout unchanged. Any change to `src/app/globals.css` is either scoped under the `/m` root class or touches only `/m`-only classes. (manual side-by-side; review: `git diff`/file compare shows no edit to `src/app/(hr)/**`, `src/app/platform/**`, `src/components/auth.tsx`)
  15. **No offline work and no new dependency.** No service worker, no `next-pwa` or image library; `package.json` unchanged. Icons come from `next/og` (bundled with Next). (review)
  16. Given `npx vitest run` and `npx tsc --noEmit`, then both pass. (vitest + typecheck)
- Scope:
  - `src/app/layout.tsx` (`metadata`: `appleWebApp`, `icons.apple` → the generated route; `viewport` unchanged), `src/app/m/layout.tsx` (`viewport` export with `viewportFit: "cover"`), `src/app/manifest.ts` (`scope`, `id`, `theme_color`, `icons`).
  - New icon route handler(s) with `next/og` `ImageResponse`, e.g. `src/app/icons/[size]/route.tsx` (coder's choice of paths; not the `apple-icon.tsx`/`icon.tsx` file conventions, see #4), drawing `public/roqit-logo.png`. No new files in `public/` are required.
  - `src/app/globals.css` (a `/m`-scoped rule for field font size and date/time input fix; focus ring utilities if added), `src/app/m/layout.tsx` (root class, `min-h-dvh`, safe-area padding), `src/app/m/login/page.tsx` (`min-h-dvh`, top inset), `src/components/nav.tsx` (focus rings, hover, hit areas, safe-area padding for the side nav), `src/components/phone.tsx` (`Tile` focus ring), `src/components/client.tsx` (`CheckInButton` focus ring, optional `blocked` wording), and the `/m` pages' row links and buttons (focus rings, hit areas).
  - No server action, no `src/lib/*` logic, no schema, no migration, no switch, no audit.
- Out of scope:
  - Service worker, offline caching, push notifications, an install prompt button.
  - Dark mode; changing `statusBarStyle` to translucent; iOS splash screens (`apple-touch-startup-image`).
  - HR web, platform console, HR login (`AuthShell`): no visible change.
  - Proving iOS-only behaviour (safe-area insets in standalone mode, focus zoom, home-screen icon) on a real device: checked in code review, and on a real iPhone/Android only if the user has one. Emulation is the agreed test method (user, 2026-12-16).
  - New tooling for screenshots or device tests.
- Open questions:
- History: 2026-12-16 created from P-014. Confirmed by the user on 2026-12-16: manifest `scope` becomes `/m` ("Limit to /m"); testing is emulation only with no new dependency ("Emulation only"). Taken as P-014's ASSUMED defaults (not separately confirmed): iOS safe areas with `viewportFit: "cover"`, `dvh`, 16 px fields on `/m`, `appleWebApp` + 180 px apple icon; Android 192/512/maskable icons and one theme colour; Windows focus rings and 125/150 % scaling; 44 px touch targets; no horizontal scroll from 320 px; usable at 200 % zoom; Check in visible at 360×640; dark mode, service worker, HR web, console and HR login out of scope. Gatherer choices: theme colour `#2b2f6b` (the viewport value, the dark brand navy of the login header and TodayCard; drops the manifest's `#3b4fd0`); `statusBarStyle: "default"` (no content under the iOS status bar in standalone, so less risk); icons via `next/og` `ImageResponse` because `public/roqit-logo.png` is 281×294 only and no image tool (sharp etc.) is installed; manifest `id: "/m"`. 2026-12-16 req-verifier (Mode A): `next/og` confirmed in the container (Next 16.5.1, `node_modules/next/og.js`, bundled `@vercel/og`); `sharp` is there only as Next's transitive dependency, not ours. Changed: #1 `viewportFit: "cover"` moves to a `viewport` export in `src/app/m/layout.tsx` (root unchanged, so HR is unaffected on notched phones); #3 covers `email` inputs, excludes radio/checkbox, and puts the `/m` font rule inside `@layer components` so the OTP field's 18 px stays; #4/#5 use route handlers with `metadata.icons.apple` pointing at them, not the `apple-icon.tsx`/`icon.tsx` conventions (Next drops file icons when `metadata.icons` is set; removing it would change the HR favicon); #9 names the real login link ("Use a different mobile"). Stays `ready`. 2026-12-16 req-coder: implemented (with REQ-022). Files: `src/app/m/layout.tsx` (`viewport` export `viewportFit: "cover"`, root class `phone-app`, `min-h-dvh`, top/left/right safe-area padding, `back-hit` on the `/m` Back), `src/app/layout.tsx` (`icons.apple` → `/icons/180` 180×180, `icons.icon` unchanged, `appleWebApp`), `src/app/manifest.ts` (`id`/`scope` `/m`, `theme_color #2b2f6b`, icons 192/512/maskable-512), new `src/app/icons/[size]/route.tsx` (`next/og` `ImageResponse`, `force-static` + `generateStaticParams`, `dynamicParams = false`: logo on a white rounded tile on the navy), new `src/lib/app-icons.ts` + `app-icons.test.ts` (sizes, maskable tile reach ≤ 40 %, manifest values), `src/app/globals.css` (inside `@layer components`, all under `.phone-app`: 16 px for `.input`/select/textarea, iOS date/time fix, `:focus-visible` 2 px outline ring on links/buttons/summary/radio/checkbox (white on `.brand-surface`), `.hit`/`.back-hit` 44×44 invisible hit area), `src/components/nav.tsx` (bar and side nav insets, `min-h-11`, hover), `src/components/client.tsx` (`blocked` wording made platform-neutral; WorkTimer regularise link `hit`), `src/components/today-card.tsx` (fix link `hit`), `src/components/phone.tsx` (Tile hover), `/m` pages (`hit` on Cancel, payslip View/Download, call buttons, text links; attendance month arrows 40 → 44 px; row `min-h-11` and hover), `src/app/m/login/page.tsx` (`min-h-dvh`, header `pt-[calc(env(safe-area-inset-top)+3.5rem)]`, `hit` on Send a new code / Use a different mobile). Focus rings are one `/m`-scoped CSS rule (outline, the "or equivalent" of #7) rather than classes on each element. Deviations: the attendance calendar day cells are not links today (the Days list rows are), so #7/#9's calendar-day items do not apply; making them links would add behaviour. #11 needed no spacing change (Check in bottom at 528 px vs bar top 572 px at 360×640). Not changed: `src/app/(hr)/**`, `src/app/platform/**`, `src/components/auth.tsx`, root `viewport`, root `body`; `package.json` unchanged, no service worker. Results: tsc exit 0; vitest 271/271. After `docker restart`: `/m/login` viewport meta has `viewport-fit=cover`, `/login` does not; `/m/login` has one `<link rel="apple-touch-icon" href="/icons/180">`, `mobile-web-app-capable`, apple title/status-bar metas, and `/`, `/login`, `/m/login` keep `<link rel="icon" href="/roqit-logo.png">`; `/manifest.webmanifest` shows the values; `/icons/180|192|512|maskable-512` 200 `image/png` with IHDR 180/192/512/512 (no cookie), `/icons/999` 404. Emulation (see REQ-022): all `/m` fields ≥ 16 px computed, no horizontal scroll at any size. Not exercised: real iOS/Android devices, DevTools manifest panel, location-denied, reduced-motion, 125/150 % scaling and 200 % zoom (manual checks for the verifier).

### REQ-024: Employee app sign-in by work email as well as mobile
- Status: ready
- Source: P-015   Priority: must
- Description: An employee can sign in to the employee app (`/m/login`) with either the mobile on record (as today, code by SMS) or their **work email** (code by email). The page has one field, "Mobile number or email", that works like the HR login. HR enters the work email on the employee form and in the Excel import. It is a new field on the employee record. HR users' own login email (`users.email`) is not used for `/m`. Sign-in stays OTP only, with the same rules and gates as the mobile sign-in. This changes REQ-003, whose "Out of scope: sign-in by email for employees" is reversed.
- Acceptance criteria:
  1. **Column and migration.** `employees` in `src/db/schema.ts` gets `email: text("email").notNull().default("")` (comment: work email, trimmed and lower-cased, `''` when none, used for `/m` sign-in codes). It also gets a non-unique partial index `employees_tenant_email` on (`tenant_id`, `email`) `where email <> ''`, for the sign-in lookup. Uniqueness is checked when saving, as for mobiles (#3, #4). The migration is `drizzle/0010_*.sql`, made with `npx drizzle-kit generate`. It is additive only (`ADD COLUMN … DEFAULT '' NOT NULL` and `CREATE INDEX`), with no DROP or rewrite, so applying it needs no destructive-step OK. Existing rows get `''`. (review; manual: `db:migrate` on the local DB, then `\d employees` shows the column and index)
  2. **Input rule.** `employeeInput` in `src/lib/ops-employees.ts` gets `email`, which is trimmed and lower-cased. `''` is allowed (no email). Anything else must pass `normaliseEmail` and be at most 254 characters, or it is refused with "Email: enter a valid work email". The value is stored lower-cased. (vitest: `" AE1004@Ardee.Example "` → `"ae1004@ardee.example"`; `"ae1004@"` refused; `""` accepted)
  3. **Form save, no duplicates.** HR saves an employee who is active and has a non-empty email. If another **active** employee of the same tenant already has that email, `saveEmployee` refuses with a message naming the Employee IDs, in the style of REQ-003 #7: "Email <email> is on more than one active employee: AE1001, AE1004. Each employee needs their own email to sign in on the phone." An inactive employee's email does not block, and neither does an older clash elsewhere that doesn't involve the saved employee. Other tenants never block. The check is a pure helper (`emailClashes` / `emailClashMessage` in `src/lib/otp.ts`, or a generalised form of `mobileClashes`) with its vitest. It uses the same single owners query as the mobile check (extend `mobileOwners` to also select `email`, filtered by `mobile <> '' or email <> ''`), so no extra query is added. (vitest; manual: give AE1002 AE1004's email on the form → refused, nothing written)
  4. **Excel import.** `src/lib/excel.ts` gets an **optional** column `EMAIL_HEADER = "Email"`, handled like `MANAGER_HEADER`. It is not in the required `IMPORT_HEADERS`, so older files still import.
     - The template has an "Email" column after "Mobile", with the sample row value `sample@company.example`, and a Help row: "Email: work email, used for sign-in codes on the phone app. Can be empty."
     - When the column is present, the cell is validated as in #2 (a bad value gives a row error "Row N: Email: enter a valid work email") and an empty cell sets `''`.
     - When the column is absent, existing employees keep their email and new ones get `''`. Because the form and the import share `employeeInput`, `email` is optional there (`undefined` = not given): the form always passes it, while the parser leaves it out when the column is absent, so the `update … set({...row})` leaves the stored email alone and an insert gets the column default `''`. For such rows the clash check uses the existing employee's stored email (from the owners query).
     - `importEmployees` refuses the whole file ("Nothing imported. <message as #3>") when, after the import, two active employees of the tenant share an email (in the file or against existing employees), as it does for mobiles today. It uses the same one owners query, with no per-row query.
     - `src/app/(hr)/employees/import/page.tsx` mentions the optional Email column.

     (vitest for the parse of a sheet with and without the column; manual: import a file where two rows share an email → refused)
  5. **HR screens.**
     - `src/components/employee-form.tsx` has an "Email" field after Mobile: `name="email"`, `type="email"`, `defaultValue` from the record, placeholder "name@company.com", hint "Work email. Used for sign-in codes on the phone app."
     - `saveEmployeeAction` in `src/app/actions/hr.ts` passes `email: str(fd, "email")`.
     - The `employee.edit` audit details include an email change (from/to), which the existing changed-fields loop gives for free.
     - On the employee page (`src/app/(hr)/employees/[id]/page.tsx`), the details grid shows "Email" (the full address, or "—"), and the grid's column count grows by one so it still fits.
     - The `employee-app` sign-in note reads:
       - "Signs in on the phone with a code sent to <masked mobile> or <masked email>" when both are usable;
       - only the one that is usable when there is just one;
       - "No mobile or email on record: add one so they can sign in on the phone." when there is neither.
     - The Employees list text search also matches email (`ilike` on `employees.email`; placeholder "Name, ID, mobile or email").
     - The "Missing mobile" filter (REQ-003 #13) is unchanged.

     (manual)
  6. **Employee profile.** `/m/me` (`src/app/m/me/page.tsx`) shows an "Email" row after "Mobile" (`emp.email || "—"`). (manual)
  7. **Login field.** The first step of `/m/login` (`src/app/m/login/page.tsx`) has one field labelled "Mobile number or email", with these attributes: `name="identifier"`, `type="text"`, `inputMode="email"`, `autoComplete="username"`, `autoCapitalize="none"`, `autoCorrect="off"`, `spellCheck={false}`, `required` and the placeholder "98xxxxxxxx or name@company.com". Its font size is at least 16 px and its height at least 44 px (today `h-12 text-[16px]`). It keeps the REQ-022 layout and the REQ-023 focus-ring, touch-target and safe-area rules. The code step says "We sent a code to <masked>". The mask is `maskEmail` when the challenge's channel is `email` and `maskMobile` when it is `sms`, both read from `challengeInfo` as today. The link reads "Use a different email or mobile", and the footer reads "Email or mobile changed? Ask HR to update it." (manual, plus grep; REQ-023 #9's "Use a different mobile" now has this new text)
  8. **Request by email.** Given an active tenant with `employee-app` on and an active employee whose email is `ae1004@ardee.example`: they enter ` AE1004@Ardee.Example ` on `/m/login`. `requestEmployeeCode` uses `identifierKind` → `normaliseEmail` and looks the employee up with **one indexed query**: `tenant_id = ? and email = ? and email <> '' and active`, limit 2 (the explicit `email <> ''` repeats the partial index's predicate so Postgres can use the index even with a generic plan for the bound parameter). A code is issued with `channel: "email"` and subject = that employee. In dev the app log gets `[otp-dev] audience=emp tenant=ardee-engineering channel=email to=ae1004@ardee.example code=…`. The code step shows `ae***@ardee.example`. Entering the code signs them in to `/m` with the `hrms_emp` session, and the pending cookie is cleared. An existing `hrms_hr` session is neither set nor cleared (no cross-sign-in). (manual)
  9. **Mobile path unchanged.** Entering a mobile (e.g. `9000000001` or `+91 90000 00001`) in the same field behaves exactly as REQ-003 #1, #4–#6 and #8, with `channel: "sms"`. Input that is neither an email nor a mobile (`identifierKind` returns null) shows "Enter your mobile number or email." and creates no code. (manual)
  10. **No enumeration.** An email that matches no active employee of this tenant gets the same code step with the masked email: unknown, an inactive employee's, another tenant's employee's, or an HR user's `users.email` that is on no employee record. A row is stored with a null subject (so cooldown and limits apply the same way), nothing is sent, and any code fails with "Wrong or expired code." (manual)
  11. **Shared email.** Two active employees of one tenant share a lower-cased email (set up via SQL; #3 and #4 prevent it otherwise) and someone enters it. Sign-in is refused with "This email is on more than one employee. Ask HR to fix it." No code row is created and nothing is sent, mirroring REQ-003 #6. The same email on employees in **different** tenants signs in to each host's own employee only. (manual)
  12. **Same rules and gates.** The email path has:
      - the same code length, expiry, 5-try cap, 60 s cooldown and 5-per-15-minutes limit, counted per identifier, so a person's email and mobile are counted separately (as REQ-002 #5/#6);
      - the same gates: a suspended tenant gets "This company's HRMS is suspended.", `employee-app` off gets "The employee app is not on for your company. Ask HR.", with no code in either case. The employee must still be active at verify time.

      `resendEmployeeCode` reissues to the challenge's stored identifier **and channel** (from `challengeInfo`), looking the employee up again by that kind. (manual)
  13. **Channel from the challenge.** In `src/app/actions/auth.ts`, no employee action hard-codes `"sms"`:
      - issue uses the kind of the entered (or stored) identifier;
      - `verifyEmployeeCode` writes the login audit row `{action: "login", entity: "employee", employeeId, details: {via: "otp", channel}}`, with `channel` taken from the challenge (`"email"` or `"sms"`).

      The new constants are `SHARED_EMAIL` and `ENTER_IDENTIFIER` ("Enter your mobile number or email."). `ENTER_MOBILE` is removed if nothing else uses it. (manual: audit rows after one email and one mobile sign-in; grep shows no `channel: "sms"` literal in the employee actions)
  14. **Texts.**
      - The `employee-app` description in `src/lib/features.ts` reads "Employees sign in on the phone with a code sent to their mobile or email and see their own attendance."
      - README "Sign-in" → Employees reads "the mobile or work email HR has on record; the code goes by SMS or email…". The note on missing contact details also mentions email. The HR bullet ("signed in with that employee's mobile") becomes "that employee's mobile or work email", and run-it step 2's list of what `out/demo-logins.txt` holds adds "employee work emails".
      - The seed header comment (line 6) and `EMP_CODE_NOTE` in `src/db/seed.ts` say mobile or work email.

      (grep)
  15. **Seed and demo logins.** The work emails don't collide with any HR `users.email`. That wouldn't matter, since `users.email` isn't used for `/m`, but it keeps the demo clear. They are:
      - Ardee AE1001 `ae1001@ardee.example`, AE1004 `ae1004@ardee.example` (linked to unit1.hr) and AE1063 `ae1063@ardee.example`;
      - the HR Admin's own employee record (Meera Rao, AE1071 on the local DB, found by the admin's HR mobile as the seed does today) `meera.rao@ardee.example`;
      - Demo DM1001 `dm1001@demo.example`.

      A fresh seed writes them. On an already seeded DB, `npm run db:seed` runs an idempotent backfill. It sets each email only where that employee's email is `''` and no other active employee of the tenant has it. It adds one line per tenant to `out/demo-logins.txt` once, after the employee line: "  Employees can also sign in with a work email, e.g. AE1001 ae1001@ardee.example, AE1004 ae1004@ardee.example, AE1063 ae1063@ardee.example, <admin code> meera.rao@ardee.example". The Demo line names DM1001 `dm1001@demo.example`. It does not change `LINK_LINE`, `adminLine` or the `LEGACY_*` lines and markers (REQ-021 #7). A second run leaves the DB and the file unchanged. No `db:reset` is needed. (manual: run the seed twice and compare the file)
  16. **Smoke.** `tools/smoke.mjs`'s `loginEmp` helper accepts an email as well as a mobile, and it reads the matching `audience=emp … channel=<email|sms> to=<identifier>` line. Its selectors follow #7: it types into `input[name=identifier]` (was `input[name=mobile]`) and clicks "Use a different email or mobile" (was "Use a different mobile"). One step signs in AE1004 by `ae1004@ardee.example`. (manual: `node tools/smoke.mjs` on a machine with puppeteer-core; `node --check` here)
  17. **Speed and safety.**
      - Sign-in by email is one query on the indexed column (no full-tenant scan, unlike the mobile path, which must normalise stored forms).
      - Save and import add no queries beyond the existing owners query.
      - No new dependency, and `package.json` is unchanged.
      - The code is never logged except by the console sender (REQ-001 #15).

      `npx vitest run` and `npx tsc --noEmit` pass. (vitest + typecheck; review)
- Scope:
  - `src/db/schema.ts` (`employees.email` and its index) and the new migration `drizzle/0010_*.sql` (plus `drizzle/meta`).
  - `src/lib/ops-employees.ts` (`employeeInput.email`; the owners query also selects email; `saveEmployee` and `importEmployees` check email clashes).
  - `src/lib/otp.ts` (an email clash helper; reuses `normaliseEmail`, `maskEmail` and `identifierKind`). Tests go in `src/lib/emp-login.test.ts`.
  - `src/lib/excel.ts` (`EMAIL_HEADER`, template, Help row and parse) and `src/app/(hr)/employees/import/page.tsx` (text).
  - `src/components/employee-form.tsx`, `src/app/actions/hr.ts` (`saveEmployeeAction`), `src/app/(hr)/employees/[id]/page.tsx` (details grid, sign-in note) and `src/app/(hr)/employees/page.tsx` (text search only).
  - `src/app/actions/auth.ts`:
    - `requestEmployeeCode`, `resendEmployeeCode`, `verifyEmployeeCode`, `cancelEmployeeCode`;
    - a new `findEmployeeByEmail`, with `findEmployeeByMobile` kept;
    - `issueEmployeeCode(tenantId, channel, identifier)`;
    - the HR actions are untouched.
  - `src/app/m/login/page.tsx` (field, mask, link, footer) and `src/app/m/me/page.tsx` (the Email row).
  - `src/lib/features.ts` (description), `src/db/seed.ts` (emails, backfill, demo-logins line), `tools/smoke.mjs` and `README.md` (Sign-in).
  - Reused unchanged:
    - REQ-001 (`issueOtp`/`tryIssueOtp`, `verifyOtp`, `challengeInfo`, the pending cookie, the console sender, whose line already carries `channel=email`);
    - the `otp_channel` enum (already has `email`);
    - `setSession("emp", …)`.
  - No new switch: this sits under the existing `employee-app` switch. Roles: employees and linked HR users on `/m`; HR Admin and Unit HR (within their units) edit the email. Every query filters on `tenant_id`.
- Out of scope:
  - A personal-email field. Signing in to `/m` with an HR user's `users.email` (confirmed by the user, 2026-12-16: "New work email").
  - A Mobile/Email toggle on the login page (confirmed: "One combined field").
  - Real email delivery. In production the employee email code needs REQ-006's email provider, exactly as HR email codes do. Until then the console sender stays refused in production (REQ-001 #9).
  - A bulk backfill of employee emails from anywhere: HR fills them in on the form or by import.
  - A DB-level unique constraint on the email. Uniqueness among active employees is checked on save and import, as for mobiles, so deactivated employees can keep their old address.
  - An employee changing their own email. Email in the register or other Excel exports. Changing the "Missing mobile" filter.
- Open questions:
- History: 2026-12-16 created from P-015 ("and for move also have email login too as well as mobile number"). This reverses REQ-003's "Out of scope: sign-in by email for employees" (see REQ-003's History). Confirmed by the user on 2026-12-16:
  - Q1 "New work email": one new `employees` column, entered by HR on the form and in the import, trimmed and lower-cased, unique among the tenant's active employees; HR `users.email` is not used for `/m`.
  - Q2 "One combined field": "Mobile number or email", like the HR login.

  Taken as P-015's ASSUMED defaults (not separately confirmed):
  - the same OTP rules, gates and no-enumeration behaviour as the mobile sign-in;
  - the shared-email refusal text;
  - the channel taken from the challenge, including in the audit row;
  - the dev log line; `/m` sets only `hrms_emp`;
  - the login texts;
  - no bulk backfill; seed emails for a few demo employees;
  - the email shown on `/m/me` and the HR employee page;
  - production delivery depends on REQ-006.

  Gatherer choices:
  - a non-unique partial index plus a save-time check, consistent with mobiles, which have no DB constraint (so #11 can be set up via SQL);
  - Email is an optional import column (older files still import, and existing emails are kept when the column is absent);
  - the seed emails above;
  - the HR list text search covers email;
  - the "Missing mobile" filter is unchanged.

  Coordinate with REQ-022/REQ-023, which change the same `/m/login` page: build them together or in sequence, without regressing either.

  2026-12-16 req-verifier (Mode A): checked against P-015, the user's answers and the code. Changes: #8 log line `tenant=ardee-engineering` (the slug, not `ardee`) and the lookup repeats `email <> ''` so the partial index is usable; #4 says how "column absent keeps the email" works (`email` optional in the shared `employeeInput`; the clash check uses the stored email for those rows); #14 also covers the README HR bullet and run-it step 2; #16 names the smoke selector and link-text changes. Migration `0010` confirmed next (journal ends at `0009`; local DB has 10 applied, no `employees.email`). Stays `ready`.

### REQ-025: "Take a comp-off" becomes "Apply comp-off"
- Status: verified
- Source: P-016   Priority: must
- Description: In the employee app the action to use an earned comp-off day is called "Apply comp-off" instead of "Take a comp-off".
- Acceptance criteria:
  1. `KIND_META.comp_off.verb` in `src/components/requests.tsx` is "Apply comp-off" and its hint "Use a day off you earned". This changes the Requests tab list (`src/app/m/requests/page.tsx`) and the new-request page title (`src/app/m/requests/new/page.tsx`) with no edit there.
  2. The button on `src/app/m/leave/page.tsx` reads "Apply comp-off".
  3. No "Take a comp-off" text is left in `src/` (grep). "Claim a comp-off", `ENTRY_LABEL` ("Comp-Off") and the stored `comp_off` type are unchanged.

### REQ-026: Applied leave, comp-off and on-duty on the employee calendar, in their colours
- Status: verified
- Source: P-016   Priority: must
- Description: The month calendar on `/m/attendance` shows the days the employee has applied for (leave, comp-off, on-duty; waiting or approved), on past and future days, in the colour assigned to the code.
- Acceptance criteria:
  1. **Data.** A loader (`appliedDays` in `src/lib/attendance.ts`) returns, for one employee and a date range, a map date → `{ code, status: "pending" | "approved", type }` from `entries` of type leave / comp_off / on_duty with status pending or approved, overlapping the range, clipped to it. `code` is the leave type code for leave (fallback "LV"), "CO" for comp-off, "OD" for on-duty. When two overlap, approved wins over pending, then the newest. One query.
  2. **Colours.** A day with an applied entry uses that code's colour: `leaveTone(code)` for leave codes and CO, `STATUS_TONE.on_duty` for OD. Approved leave on a past day also uses its leave-code colour (PL ≠ CL ≠ SL), not the single generic leave blue. Shown when the day is in the future/blank or its status is leave, comp-off, on-duty or absent; a present, weekly-off or holiday day keeps its own status colour. A missing punch keeps the red P!.
  3. **Label.** The small line under the date shows the code (e.g. PL, CO, OD). A waiting day has a dashed outline and its label ends in "?" (e.g. "CL?"); its `title`/`aria-label` says "<code> waiting for approval" or "<code> approved".
  4. **Future months.** The next-month arrow works up to 12 months after the current month (`month` param clamped to that range).
  5. **Legend.** Under the grid, a one-line legend of the codes present in that month with their colours, plus "dashed = waiting" when any waiting day is shown. No legend when there are none.
  6. **Days list.** Unchanged for past days; future days with an applied entry are listed too, showing "Leave · PL", "Comp-Off" or "On-Duty" and "Waiting" for pending ones.
  7. No schema change, no new dependency, HR screens unchanged. `npx tsc --noEmit` and `npx vitest run` pass.

  2026-12-16 P-018: #2's OD colour (`STATUS_TONE.on_duty`, teal) is superseded by REQ-028 (OD orange via `leaveTone`).

### REQ-027: Leave-type menu on the "Ask for leave" button
- Status: verified
- Source: P-017   Priority: must
- Description: On My leave (`/m/leave`), the "Ask for leave" button opens a dropdown of the employee's leave types. Picking one opens the leave request form with that type already selected.
- Acceptance criteria:
  1. When the employee has typed leave (`leaveChoice(...).kind === "typed"`), the button is a `<details>`/`<summary>` disclosure (no client JS) labelled "Ask for leave" with a chevron. Open, it lists the same types, in the same order, as the request form's Leave type select (the employee's leave-book rows): the `LeaveCode` chip in its colour, the type name, and "N available" for tracked types. Each row is a link to `/m/requests/new?type=leave&leaveType=<id>`, at least 44 px tall.
  2. With plain leave (no types), the button stays a plain link to `/m/requests/new?type=leave`, as today.
  3. `/m/requests/new` reads `leaveType` and preselects it in the Leave type select only when it is one of the employee's offered types; otherwise the select's default is unchanged. The employee can still change it.
  4. The Requests tab, the HR "Apply leave" forms and the server-side checks are unchanged. No new dependency. `npx tsc --noEmit` and `npx vitest run` pass.

### REQ-028: Every leave type and on-duty has its own colour
- Status: verified
- Source: P-018   Priority: must
- Description: On the calendar, leave chips and status pills, each code has a distinct colour: PL/EL indigo (primary), CL teal, SL rose, CO purple (progress), OD orange; any other HR-defined code gets a fixed colour from an extra palette instead of grey.
- Acceptance criteria:
  1. `src/app/globals.css` has new tokens `--rose`, `--orange`, `--lime`, `--sky`, `--fuchsia` with `-soft` variants and `--color-*` aliases, at the lightness/chroma of the existing status tokens.
  2. `leaveTone(code)` (pure, in `src/lib/leave-colours.ts`, re-exported from `src/components/leave-table.tsx`) gives PL/EL primary, CL teal, SL rose, CO progress, OD orange; any other code a colour from [lime, sky, fuchsia, warning, info] by a stable hash of the upper-cased code. Never grey for a non-empty code.
  3. On-duty is orange everywhere: `STATUS_TONE.on_duty`, its dot, and `KIND_META.on_duty` (new `orange` tone in `TONE`).
  4. The `/m/attendance` calendar and legend use `leaveTone(code).chip` for every applied code, OD included (supersedes REQ-026 #2's OD mapping).
  5. vitest: PL, CL, SL, CO, OD give five different chips; an unknown code gives the same colour on repeat calls and is not grey. `tsc` and `vitest` pass.

  2026-12-16 P-023: #3 also covers the HR home "On-Duty" KPI (`src/app/(hr)/page.tsx:87`, `tone="orange"`), as the user confirmed.

### REQ-029: One "Ask for leave" menu that includes comp-off
- Status: verified
- Source: P-018   Priority: must
- Description: On My leave (`/m/leave`), the "Ask for leave" menu lists the leave types and, when comp-off is usable, a CO row. The separate "Apply comp-off" button is removed; "Claim a comp-off" stays as its own button.
- Acceptance criteria:
  1. The menu shows when there is at least one leave type, or comp-off is usable (`compOff` set and `can.requests.comp_off`). Its last row is `LeaveCode "CO"`, "Comp-off", "N available" (`compOff.available`), linking to `/m/requests/new?type=comp_off`, at least 44 px tall.
  2. With plain leave (no types) but comp-off usable, the menu has a "Leave (no balance kept)" row linking to `/m/requests/new?type=leave` (when leave requests are allowed), then CO. With neither types nor comp-off, the plain "Ask for leave" link stays.
  3. The "Apply comp-off" button is gone from My leave; "Claim a comp-off" stays, full width, when comp-off is usable.
  4. Unchanged: the request form, `submitRequestAction`, the Requests tab tiles (REQ-025's "Apply comp-off" stays there), HR screens, schema.

### REQ-030: Demo leave and comp-off for Meera Rao
- Status: verified
- Source: P-019   Priority: should
- Description: `seedAdminLeaveDemo` in `src/db/seed.ts` gives the HR Admin's own employee record demo entries, once (marked by a "Demo:" note), on both a fresh seed and the "already seeded" path of `npm run db:seed`. Inserted directly; no destructive step.
- Acceptance criteria:
  1. CL and SL openings of 3 days for this year (PL already has 6), only when missing.
  2. On the next free working days (skipping weekly offs, holidays and days that already have an entry, never past 31 Dec): OD, CL, SL and CO approved; PL, CL, CO, SL and OD waiting.
  3. Comp-off claims on the last four weekly offs: three approved, one waiting (earned 3, one CO taken and one waiting, so 1 left).
  4. Running the seed again adds nothing.

  2026-12-16 main session: `docker exec roqit-hrms-app npm run db:seed` printed "HR Admin leave demo (P-019): 12 entries added". The DB shows OD/CL/SL/CO approved on 22, 23, 24 and 26 Dec, and PL/CL/CO/SL waiting on 28 to 31 Dec. OD waiting did not fit before 31 Dec. Claims are on 22 Nov (waiting) and 29 Nov, 6 Dec and 13 Dec (approved). `tsc` passes. The container was restarted so that the production build serves REQ-025 to REQ-030. The served CSS has `--orange`, `bg-rose-soft` and `outline-dashed`.

### REQ-031: Tap a calendar day to see its check-in timeline
- Status: verified
- Source: P-020   Priority: must
- Description: On `/m/attendance` every day of the month grid is tappable. The tapped day (URL `?month=YYYY-MM&day=YYYY-MM-DD`; today by default when it is in the month) is outlined, and a "timeline" card shows that day's punches in order, with what happened between them.
- Acceptance criteria:
  1. **Tappable days.** Each grid cell is a link to `/m/attendance?month=<m>&day=<d>` with `scroll={false}`, at least 44 px tall on phones. The selected day has a visible outline (`ring-2 ring-foreground/70`) and `aria-current="date"`. Today keeps its primary ring when it is not selected. Colours and labels stay as REQ-026/028 set them.
  2. **Pure helper.** `dayTimeline(punches)` in `src/lib/attendance.ts` takes `{at, source}[]` and returns one step per punch in time order: `{time, label: "In" | "Out" | null, source, gapMin?, gapKind?: "worked" | "break"}`, using `labelPunches`. An Out carries the minutes worked since the previous counted In. An In after an Out carries the break minutes. A double read (label null) has no gap and does not break the chain. Covered by vitest.
  3. **The card** (`id="timeline"`, under the calendar and legend at every width, so it sits next to the tapped day) has:
     - a header with the date (`dateLabel`), the day's status (`StatusPill` for a past or current day, the applied chip from REQ-026 for an applied day) and a "Day details" link to `/m/attendance/day?d=<d>` for days up to today;
     - a vertical timeline: a dot per punch (filled green for In, filled neutral for Out, hollow for a double read "not counted"), the time, In or Out, the source name (Face device, Phone, Added by HR, Web), and between dots the gap ("Worked 4h 02m" or "Break 30m");
     - when the last punch today is an In, a final "At work now" line;
     - a summary line: Worked, Late and Left early (when non-zero), as on the day page;
     - on a day with no punches: "No check-ins" (or "No check-ins yet" for today or the future), plus the applied leave / CO / OD with Waiting or Approved when there is one.
  4. **One extra query.** One punches query for the selected day only, and only for a day up to today. No change to `loadSheet`.
  5. **Unchanged:** the days list, the day page, the HR screens and the schema. No new dependency. `tsc` and `vitest` pass.

  2026-12-16 P-023: the user kept the "Tap a day to see its check-ins." hint (shown when no day is selected), the weekday next to the date in the card header, and the `#timeline` hash in the day links. These are now part of REQ-031, not unrequested.

### REQ-032: The Team tab's reject box is not hidden behind the next card
- Status: verified
- Source: P-021   Priority: must
- Description: On `/m/team`, opening "Reject" on a request card shows the reason box on top of the cards below it.
- Acceptance criteria:
  1. The request card `<li>` in `src/app/m/team/page.tsx` gets `has-[details[open]]:z-20`, so the card whose reject `<details>` is open stacks above its siblings, which each form their own layer because of the `rise` animation. Nothing else changes: `DecideForms`, the HR inbox (which uses the in-row layout) and other cards.
  2. `tsc` passes. Tailwind generates the `has-[details[open]]:z-20` rule (checked in the served CSS after the rebuild).

### REQ-033: No frame lag on check-in and check-out
- Status: verified
- Source: P-022   Priority: must
- Description: After a phone check-in or check-out, the home page updates in place straight away: the timer, punch chips, In/Out and the button label. There is no blank page and no replay of the cards' entry animation.
- Acceptance criteria:
  1. In `CheckInButton` (`src/components/client.tsx`), a successful punch calls `router.refresh()` (from `useRouter`) right away. The `setTimeout(...window.location.reload(), 1200)` is gone. The success message stays on screen, because the button stays mounted.
  2. `getCurrentPosition` uses `maximumAge: 10_000`. High accuracy and the 15 s timeout stay. The server geofence and accuracy checks in `phonePunch` are unchanged.
  3. A failed punch behaves as before: the message is shown and there is no refresh.
  4. Nothing else changes, including `phonePunchAction`, the HR web and the schema. `tsc` and `vitest` pass.

### REQ-034: A check-in or check-out that would be ignored is refused, not saved
- Status: verified
- Source: P-024   Priority: must
- Description: A phone (or web) punch within 2 minutes (`DUPLICATE_WINDOW_MINUTES`) of the last counted punch is a double read that the app ignores, so `phonePunch` no longer saves it or says "Checked in/out". It says when the next punch will count.
- Acceptance criteria:
  1. A pure helper `nextPunchAt(punches, now)` in `src/lib/rules.ts` returns `null` when a punch now would count. Otherwise it returns the time 2 minutes after the last counted punch (by `dedupePunches`), rounded up to the whole minute. It has vitest coverage, including measuring from the last counted punch, not from a double read.
  2. `phonePunch` (`src/lib/phone.ts`) runs after the fence and month checks. When `nextPunchAt` is not null it returns `ok: false` with "You checked in|out at HH:MM. Punches within 2 minutes count as one, so try again at HH:MM." and inserts nothing.
  3. Otherwise it behaves as before: the punch is saved and the "Checked in/out at HH:MM." wording uses the same counted punches.
  4. The double-read rule, the display, the device import (iclock) and the HR manual punches are unchanged. No data is deleted. `tsc` and `vitest` pass.

## Verification log

### 2026-12-15: req-verifier, Mode A (doc check), REQ-001 to REQ-005 against P-001 to P-003 and README.md

**What I checked**
- **Coverage.** I grepped `src`, `tools`, `compose.yml` and `drizzle` for `password`, `passwordHash`, `hashPassword` and `verifyPassword`, and mapped every hit to a REQ:
  - `auth.ts` → REQ-002 and REQ-003;
  - `actions/platform.ts`, `platform/login` → REQ-004 and REQ-005;
  - the login pages → REQ-002, REQ-003 and REQ-004;
  - the employee page, the import page, settings/users, `actions/hr.ts`, `ops-employees`, `ops-settings`, `lib/platform.ts`, both console pages, `schema.ts`, `seed.ts`, `lib.test.ts` and `password.ts` → REQ-005;
  - `features.ts` → REQ-003;
  - `smoke.mjs` → REQ-002 to REQ-005.

  The only exceptions are `DB_PASSWORD` (`setup-env.mjs`, `compose.yml`) and the migrations/snapshots. They are allowed and excluded from the REQ-005 #6 grep.
- **SSO.** No REQ touches `src/lib/sso.ts`, `/api/sso`, `sso_nonces` or the SSO tests. The two text edits (`SSO_ERRORS.off`, the HR users subtitle) are kept as gatherer defaults.
- **Consistency.**
  - Migrations: `drizzle/` has 0000 and 0001. 0002 is `otp_codes` (REQ-001), 0003 is `users.mobile` (REQ-002), 0004 is `platform_audit` (REQ-004) and 0005 is the DROP (REQ-005). REQ-003 has no schema change.
  - Cookies `hrms_otp_hr`, `hrms_otp_emp` and `hrms_otp_platform`, and audiences `hr`, `emp` and `platform`, match the session kinds in `session.ts`.
  - Each password sign-in is replaced in the same REQ that adds its OTP sign-in, so the app can always be signed in to.
- **Paths.** These all exist as described:
  - `UserError` (`src/lib/scope.ts`);
  - `sign`/`unsign`/`secretFromEnv` (`src/lib/signed.ts`);
  - `wipe()` with its `TRUNCATE` (`src/db/seed.ts`);
  - `tools/smoke.mjs`, `compose.yml` and `tools/setup-env.mjs`, which today exits if `.env` exists, so REQ-001 #14 changes it;
  - `setSession`, `currentTenant`, `tenantConfig`, `getPlatformAdmin`, `setPlatformSession` and `isPlatformHost`;
  - `audit()`;
  - `userInput`/`saveUser`, `saveEmployee`/`importEmployees` and `UserFields`;
  - `employees.mobile`;
  - `src/app/(hr)/employees/page.tsx`.

  `src/instrumentation.ts` doesn't exist yet; REQ-001 creates it. The smoke script has no `phoneLogin` helper.
- **Security.** Codes are hashed with HMAC and a pepper. Only the console sender prints a code. Unknown accounts get the same screen. Rate limits are per identifier.

**Issues found and fixed**
1. **REQ-002 #12.** The smoke script's new-company HR Admin sign-ins (smoke.mjs ~l.691 and ~l.730) type `adminPw` into `/login`, so they would break after REQ-002. They are now in scope, and `pw()` is removed.
2. **REQ-003 #11.** The top-level `ardeeEmpPw` and `demoEmpPw` regexes (smoke.mjs l.19–20) would throw at start once `demo-logins.txt` drops the employee password. They are now removed explicitly. The made-up `phoneLogin` helper reference is corrected.
3. **REQ-004 #8.** "Smoke platform steps, if any" was vague. It now names the `platformPw` regex and the console sign-in.
4. **REQ-002 #10.** "`loginHr` no longer imports password.ts" couldn't be checked, because `auth.ts` imports it at file level for `loginEmployee`. The criterion now checks the action, and REQ-003 #10 removes the import.
5. **REQ-003 #1.** Stored employee mobiles aren't normalised (`ops-employees.ts` accepts `+?\d{10,13}`). Matching now normalises both sides.
6. **REQ-005 #8.** It said running the DROP on the local DB via `db:reset` was "fine". That contradicts the dev-safety policy, which covers local databases too. Also, compose runs `db:migrate` on every start. It now requires the user's explicit OK before the DROP is applied to any database. `db:reset` steps (REQ-002 #11, REQ-005 #9 and #12) are gated the same way. A matching working decision was added.
7. **Security.**
   - REQ-001 #12 now says unknown identifiers get stored rows and the same cooldown and limits, so the limits can't be used to enumerate accounts.
   - New REQ-001 #15: no code in any log, error, audit row, cookie or URL except the console sender.
   - A working decision states the same rule.
8. **REQ-002 #3.** Now covers input that is neither an email nor a mobile.
9. **REQ-001 scope.** Added the `NEXT_RUNTIME === "nodejs"` guard for `register()`.
10. **REQ-005 #11.** Now covers the README table count (22 → 24) and the `hrms_otp_*` cookies. #12 now covers `adminPw` in the smoke script.

**Changes from P-003 (from the main session)**
- The OTP numbers are marked confirmed.
- REQ-003 gets #12 (the no-mobile reminder on the employee page, moved from REQ-005 #1) and #13 (the "Missing mobile" filter on `/employees`).
- REQ-001 #16 keeps the sender pluggable.
- New REQ-006 for the real providers (draft, must-before-deploy).
- `platform_audit` is marked confirmed in REQ-004.

**Statuses:** REQ-001 to REQ-005 `ready`; REQ-006 `draft`.

**Accepted, not fixed (noted for the user):**
- Sending only to real accounts can make real-account requests slightly slower, a timing side channel. This is low risk with per-identifier limits.
- REQ-003 #6 ("mobile on more than one employee") reveals that a duplicate exists. That only happens on bad data and is intended.
- Per-IP limits stay out of scope.

### 2026-12-15: req-verifier, Mode B (implementation check), REQ-001

**Checks run**
- `docker exec roqit-hrms-app npx vitest run`: 6 files and 126 tests pass, 49 of them in `otp.test.ts`.
- `docker exec roqit-hrms-app npx tsc --noEmit`: exit 0, no output.
- Stack:
  - `roqit-hrms-app` was recreated and is up. Its log shows `migrations applied`, then `Ready`.
  - The new env is present (checked for presence only, values not printed): `OTP_PEPPER` is 43 characters, `OTP_DELIVERY=console`, `HRMS_ENV` is empty and `COOKIE_SECURE=0`.
  - `GET /login` returns 200.
- DB (read-only): `otp_codes` has every column from the Scope, with the right nullability and defaults, plus `otp_codes_lookup` on (audience, tenant_id, identifier, created_at). Its 2 rows hold 64-character hex hashes only.
- #10, by running `register()` under `NEXT_RUNTIME=nodejs`:
  - `HRMS_ENV=production` exits 1 and names `OTP_DELIVERY=console`;
  - an empty `OTP_PEPPER` exits 1 and names `OTP_PEPPER`;
  - the compose env starts.

  No message contains a value.
- #14: running `node tools/setup-env.mjs` again prints only ".env already has every key, kept as it is." Reading the code: it appends missing keys only and never prints a value. `compose.yml` lines 38–40 pass `OTP_PEPPER`, `OTP_DELIVERY` (default `console`) and `HRMS_ENV`.

**Criteria**
- #1–#9, #11 and #16 are met in `src/lib/otp.ts` and `src/lib/otp-delivery.ts`, and covered by vitest.
- #12 and #13 are met in `src/lib/ops-otp.ts`. The rules are unit-tested over an in-memory store. The coder ran the DB checks by hand, and the code matches them.
- #15 is met. Grepping for `console.`/`logger` over `otp*.ts`, `ops-otp.ts`, `src/app/actions` and `instrumentation.ts` finds only:
  - the console sender (`otp-delivery.ts:25`);
  - the startup error (`instrumentation.ts:9`), which prints the config message and never a code or value.

  The vitest stub case checks that the console and stdout stay silent.
- Scope:
  - `0002_otp_codes.sql` is additive and in the journal.
  - `wipe()` truncates `otp_codes` (`seed.ts:57`).
  - The pending cookies (`session.ts:237–260`) are signed with `SESSION_SECRET`, httpOnly, sameSite lax, `secure` as before and max age 10 min, and carry the challenge id only.
  - No sign-in action uses OTP yet, as intended.

**Security review**
- **The code never appears in output.** It is kept only in a closure until `send()`. It doesn't appear in the row, the cookie (challenge id only), a URL or any `UserError` text. Neither config error echoes a value; for an unknown `OTP_DELIVERY` this is tested.
- **`timingSafeEqual` is used safely.** `codeMatches` (`otp.ts:41–45`) compares two decoded HMAC buffers and checks `a.length === b.length` first, so a bad or short stored hash returns false rather than throwing. The length it reveals is the fixed 32 bytes.
- **The code is single-use.** `consume` (`ops-otp.ts:118–125`) runs `UPDATE … SET consumed_at WHERE id AND consumed_at IS NULL AND attempts < 5 RETURNING subject_id`. Losing the race returns `used`. Issuing runs inside a transaction holding `pg_advisory_xact_lock(hashtext(scope))`, so the cooldown can't be raced. The code is sent only after the commit.
- **Unknown accounts behave the same as real ones.** Both store a row and go through the same `canIssue`, which gives the same `UserError` text (tested). Both return a challenge id. A wrong guess counts an attempt on both. The `no-account` vs `wrong-code` distinction is internal; REQ-002 must show both the same way.

**Coder's deviations: all accepted**
- The `OtpStore` seam (`issueOtpWith`/`verifyOtpWith`): the public `issueOtp`/`verifyOtp` signatures match #12/#13.
- The advisory lock, and sending after the commit.
- Attempts counted on unknown-account rows.
- A missing or foreign challenge returns `expired`. It is a valid `checkChallenge` reason and doesn't say whether the id exists.
- `normaliseEmail` returns null for non-emails.
- `+` numbers need 8–15 digits (E.164).
- `register()` exits 1, as #10 asks.

**Result:** REQ-001 is `verified`. No doc changes beyond the status, the History line and this entry.

**Noted for the user (not blocking; no criterion is broken):**
- **Parallel wrong guesses aren't strictly capped at 5.** `verifyOtpWith` (`ops-otp.ts:175–185`) loads the row, compares, then increments `attempts`, so a burst of parallel guesses all read `attempts < 5` before any increment lands. The right code still only wins while `attempts < 5` at the time of the `UPDATE`. In practice the burst is bounded by the DB pool size (about 5 plus the pool size per code, instead of 5). A future hardening would increment first, with `UPDATE … SET attempts = attempts + 1 WHERE id AND consumed_at IS NULL AND attempts < 5 RETURNING`, and then compare. This could go into REQ-002 or a small follow-up REQ if the user wants a strict cap.
- Unchanged from Mode A: the console send for real accounts makes their requests slightly slower, a timing difference.

### 2026-12-15: req-verifier, Mode B (implementation check), REQ-002, plus the REQ-001 `claimAttempt` hardening

**Checks run (output read):**
- `docker exec roqit-hrms-app npx vitest run`: 7 files, 139 tests, all pass (`otp.test.ts` 52, `hr-login.test.ts` 10).
- `docker exec roqit-hrms-app npx tsc --noEmit`: exit 0, no output.
- `node --check tools/smoke.mjs`: the syntax is OK. The run itself can't start, because `C:/roqit/local/ardee-engineering/prototype/tools/smoke/node_modules/puppeteer-core` doesn't exist on this machine and the repo has no `puppeteer-core`.

**Own manual check** (curl against `http://127.0.0.1:3100` as unit1.hr@ardee.example; the code was read from `docker logs` and never printed):
- Asking for a code gave a 303 to `/login` and set the `hrms_otp_hr` cookie (max age 600). It logged one line: `[otp-dev] audience=hr tenant=ardee-engineering channel=email to=unit1.hr@ardee.example code=…`.
- The code step showed "We sent a code to un***@ardee.example", "Send a new code" and "Use a different email or mobile". The page has no password input.
- A wrong code gave `err=Wrong or expired code.`. The right code then gave a 303 to `/`, set `hrms_hr` and cleared `hrms_otp_hr`. `/` returned 200.
- The row has `attempts = 2` (the wrong try and the right one both counted), `consumed_at` set, a 64-character hash and a 5-minute TTL.
- `audit_log` got `login | user | {"via":"otp","channel":"email"}`.
- Asking again within 60 s gave "Wait 24 seconds before asking for a new code.". `not-an-id` gave "Enter your work email or mobile number.".
- `users.mobile` holds `+919000009001`–`+919000009005` for the five sample HR users. `out/demo-logins.txt` has 5 HR lines with email and mobile, no HR password lines and the code note (only counted with grep; the file was not printed).

**REQ-002, criterion by criterion**
1. Met. `requestHrCode` and `verifyHrCode` (`auth.ts:49–93`) and the code step (`login/page.tsx:38–69`) do it; checked by hand above.
2. Met. `findHrUser` (`auth.ts:24–36`) matches the normalised mobile through `sameMobile`, and channel `sms` is chosen from `identifierKind`. Covered by unit tests plus the coder's SMS check.
3. Met. Unknown identifiers still go through `issueOtp` with `subject: null`, so a row is stored and nothing is sent. The masked identifier comes from that row, so the step looks the same. The lookup is scoped to the tenant. Invalid input fails before a code is issued; checked by hand.
4. Met. All three actions check `tenant.status !== "active"` before anything else (`auth.ts:51, 64, 79`). Not re-run by hand, to avoid suspending a tenant; the coder's check stands.
5. Met. Every wrong code maps to `WRONG_CODE`. The 5-try cap is the REQ-001 `claimAttempt` (unit-tested, including the parallel case).
6. Met. `issueOtp`'s cooldown and limit errors pass through `issueHrCode`. The cooldown was checked by hand; the limit is checked by unit tests and the coder.
7. Met. `auth.ts:91` writes the audit row and `clearOtpPending` clears the cookie; checked by hand.
8. Met. `readOtpPending("hr", tenant.id)` checks the tenant in the cookie, and `verifyOtp` and `challengeInfo` scope by `tenantId`.
9. Met. `userInput.mobile` (`ops-settings.ts:94–103`), the clash check (`ops-settings.ts:124–131`) and `details: v` in the audit row do it; `saveUserAction` passes `mobile` (`hr.ts:196`) and there is a Mobile field (`settings/users/page.tsx:19–20`). The schema is unit-tested.
10. Met. `loginHr` is gone, and `verifyPassword` is used only in `loginEmployee` (`auth.ts:116`) and `platform.ts`. The card text and the `SSO_ERRORS.off` text are right (`login/page.tsx:18, 87`).
11. Met without a `db:reset`, through the idempotent `backfillHrMobiles` (`seed.ts:499–534`). A fresh seed also writes `hrLogin` lines and `HR_CODE_NOTE` (`seed.ts:163, 613`), and HR users are seeded without a password.
12. The code side is met: `loginHr` reads the newest matching `[otp-dev]` line (`smoke.mjs:58–98`), `pw()` is removed, and the platform section signs in `admin@smoke.example` with a code and checks the suspended case (`smoke.mjs:735, 768–777`). Not run: "All HR smoke steps pass". This depends only on the environment (no puppeteer-core here), so it doesn't block `verified`. **Outstanding manual step:** run `node tools/smoke.mjs` on a machine with that puppeteer-core path, and send REQ-002 back to `in-progress` if any HR step fails.

**Coder's deviations: all accepted**
- `cancelHrCode` as a separate action.
- The masked identifier is read from the row through `challengeInfo`, so the REQ-001 cookie shape is unchanged.
- A mobile shared by two active HR users signs neither in.
- Sign-in also needs the user to still be active.
- `backfillHrMobiles` stands in for a `db:reset`.
- The smoke `loginHr` reuses a session from earlier in the same run to stay under the rate limits.

**REQ-001 hardening (`ops-otp.ts:116–123, 179–200`)**
- `claimAttempt` runs `UPDATE … SET attempts = attempts + 1 WHERE id AND consumed_at IS NULL AND attempts < 5 RETURNING attempts`, and the code is compared only when a try was claimed. So no more than 5 compares can happen per code, even in parallel.
- `checkChallenge` judges the count from before this try (`attempts - 1`), so the reason order is unchanged.
- `consume` now allows `attempts <= 5`, which is right because the current try is already counted, and it keeps `consumed_at IS NULL`. Two parallel right submits still give one win (tested).
- #13 still holds. Its wording ("a wrong code increments", "`attempts < 5`") is now satisfied in a stricter form: every try is counted, and the cap is enforced at the claim. Seen live: `attempts = 2` after one wrong and one right try.
- The note "Parallel wrong guesses aren't strictly capped at 5" from the previous entry is resolved.
- **REQ-001 stays `verified`.**

**Not blocking, for the user:**
- Saving an HR user redirects with `ok=<user id>`. `saveUser` returns the id, and `runAndRedirect` (`src/lib/flash.ts:19`) shows any returned string as the message. The save itself works. It's a small fix outside REQ-002's criteria.
- `settings/users/page.tsx:50` still says "A password here is only for signing in without ROQIT", and the "Set password" form is still there. Both are already covered by REQ-005 #2.
- REQ-003 was marked `in-progress` while this check ran. The REQ-002 results above are for `auth.ts` as it was at the time of the check.

**Result:** REQ-002 is `verified`, with the smoke run still to do as a manual step. REQ-001 stays `verified`. Doc changes: the REQ-002 status, a History line on REQ-001 and on REQ-002, and this entry.

### 2026-12-15: req-verifier, Mode B (implementation check), REQ-003, plus REQ-001 and REQ-002 after the shared `tryIssue`

**Checks run (output read):**
- `docker exec roqit-hrms-app npx vitest run`: 8 files, 150 tests, all pass (`emp-login.test.ts` 11, `otp.test.ts` 52, `hr-login.test.ts` 10). I ran it twice: once before and once after `auth.ts` changed mid-check (see below).
- `docker exec roqit-hrms-app npx tsc --noEmit`: exit 0, both times.
- `node --check tools/smoke.mjs`: syntax OK. The run can't start here, because the puppeteer-core path is missing.

**Own manual check** (curl against `http://127.0.0.1:3100`; codes read from `docker logs` and never printed; `out/demo-logins.txt` only counted with grep):
- Demo, `Host: demo.localhost:3100`, mobile `9000000002`. The request gave a 303 to `/m/login` and set `hrms_otp_emp`. The log line was `[otp-dev] audience=emp tenant=demo channel=sms to=+919000000002`. The code step showed "We sent a code to +91 ******0002" and had no password field. A wrong code gave "Wrong or expired code.". The right code gave a 303 to `/m`, set `hrms_emp` and cleared the pending cookie, and `/m` returned 200. `audit_log` got `demo | DM1002 | {"via":"otp","channel":"sms"}`. The code row has a 64-character hash, a 300 s TTL, `attempts = 2` and `consumed_at` set. After `auth.ts` changed, I repeated this with `9000000003` and DM1003 signed in the same way.
- By mistake, a first attempt used Node `fetch`, which drops the `Host` header, so it hit Ardee with `9000000002` and signed in AE1002 (audit row `ardee-engineering | AE1002`). This doubles as a live check of #5: the same mobile signed in AE1002 on Ardee and DM1002 on Demo. Nothing else was changed.
- HR, unit2.hr@ardee.example, signed in by email code (REQ-002 still works). `/employees` showed 26 people and the "Missing mobile" select. `/employees?mobile=missing` (alone, and with `status=all`) showed 0, because every seed mobile is valid. I cleared AE1023's mobile via SQL: `?mobile=missing` then listed only AE1023, and with `q=AE1024` it listed 0. I restored the original value and confirmed it matches.

**REQ-003, criterion by criterion**
1. Met. `findEmployeeByMobile` (`auth.ts:119–126`) matches the normalised entered mobile against normalised stored ones through `sameMobile` (`otp.ts:144`), scoped to active employees of the tenant. Unit-tested and checked live (DM1002, DM1003).
2. Met. `employeeAppTenant` (`auth.ts:111–116`) runs before anything else in request, resend and verify, and gives `EMP_APP_OFF`. No code is issued. The coder's live check stands.
3. Met. The same guard gives "This company's HRMS is suspended." first. The coder's live check stands; I didn't suspend a tenant.
4. Met. An unknown, inactive or other-tenant mobile gets `subject: null`, so a row is stored, nothing is sent, the step is the same masked one, and the code fails (`no-account` maps to `WRONG_CODE`).
5. Met. The lookup is scoped by `tenantId`, and the live check above signed in each tenant's own employee.
6. Met. `"shared"` returns `SHARED_MOBILE` before `tryIssue` (`auth.ts:128–132`), so no row is created and nothing is sent.
7. Met. `saveEmployee` (`ops-employees.ts:88–93`) and `importEmployees` (`ops-employees.ts:141–145`) use `mobileClashes`/`mobileClashMessage` (`otp.ts:172–193`), which name the Employee IDs and skip empty, unusable and inactive mobiles. Only clashes that involve the saved or imported IDs block. Unit-tested, including import rows that clash with each other.
8. Met. This is the same REQ-001 `issueOtp`/`verifyOtp`: cooldown and limit messages pass through `tryIssueOtp`, and the 5-try cap is `claimAttempt`.
9. Met. `auth.ts:173` writes actor = employee, `login`, `employee`, `employeeId` and `{via:"otp", channel:"sms"}`. Seen live.
10. Met. `m/login/page.tsx:69` is the tel/numeric/tel input, `:41–50` is the one-time-code input, and `:80` is the footer. The `features.ts:24` text is right. `auth.ts` has no `password`, and there is no `loginEmployee` anywhere.
11. The code side is met. `demo-logins.txt` has 2 employee lines with mobiles and 0 employee password lines (counted with grep). `ardeeEmpPw`/`demoEmpPw` are gone, and every `/m/login` step goes through `loginEmp` (`smoke.mjs:109–140`), which reads the `audience=emp` code from the logs. Not run: `node tools/smoke.mjs` (environment only, as for REQ-002). **Outstanding manual step:** run it on a machine with that puppeteer-core path, and send REQ-003 back to `in-progress` if any employee step fails.
12. Met. `employees/[id]/page.tsx:363–375` shows the masked-mobile note or the no-mobile note through `hasUsableMobile`, inside `f["employee-app"]`. The "Phone app password" card is still a separate block (`:379`). The coder's live check stands.
13. Met. `employees/page.tsx:23, 35, 82–87`: the filter needs `employee-app`, runs after the SQL unit, category, status and text filters and before the 1,000-row slice, and Unit HR scope comes from `unitIds`. Checked live as Unit HR above.

**Coder's deviations: all accepted.** `cancelEmployeeCode`; the masked mobile is read from the row; invalid input gives "Enter your mobile number." with no row; sign-in also needs the employee still active; the smoke `loginEmp` reuses a session; the seed backfill stands in for a `db:reset`.

**REQ-001 and REQ-002 after the shared `tryIssue`.** During this check, `auth.ts` changed on disk (REQ-004 work, also touching `platform.ts`, `schema.ts`, `audit.ts` and `ops-otp.ts`). The `try/catch UserError` that was in `auth.ts`'s `tryIssue` moved, unchanged, into `tryIssueOtp` (`ops-otp.ts:211–219`). `tryIssue` (`auth.ts:36–38`) now only forwards to it, and the platform actions use it too. The HR actions behave as before: identical subject lookup, guards, messages and cookie, and refusals still come back as `{err}`. Re-ran vitest and tsc on the changed tree: pass. Re-ran the employee sign-in after the change (DM1003): pass. REQ-001's issue and verify rules are untouched by the move. **REQ-001 and REQ-002 stay `verified`.** I did not check REQ-004 itself; it is `in-progress`.

**Not blocking, for the user:**
- README.md "Sign-in" still describes Employee ID + password and HR email + password. This is outside REQ-003's scope, but worth a line in REQ-005 #11 or a small doc fix.

**Result:** REQ-003 is `verified`, with the smoke run still to do as a manual step. REQ-001 and REQ-002 stay `verified`. Doc changes: the REQ-003 status, a History line on REQ-002 and on REQ-003, and this entry.


### 2026-12-15: req-verifier, Mode B (implementation check), REQ-004, plus a re-check of REQ-002 and REQ-003

**Checks run**
- `docker exec roqit-hrms-app npx vitest run`: 9 files, 160 tests passed (platform-login.test.ts 10, otp.test.ts 52, hr-login 10, emp-login 11).
- `docker exec roqit-hrms-app npx tsc --noEmit`: exit 0, no output.

**Code against criteria**
- #1 `requestPlatformCode`/`verifyPlatformCode` in `src/app/actions/platform.ts` issue with audience `platform`, tenant null, channel email; success sets `hrms_platform`, clears `hrms_otp_platform`, redirects to `/platform`.
- #2 `platformHostOnly()` runs first in every sign-in action (redirect `/login`); the page calls `notFound()` off the platform host.
- #3 unknown or inactive email: subject null, row stored, nothing sent; same code step; `normaliseEmail` rejects non-emails ("Enter your email.").
- #4 `tenantIs(null)` plus audience scoping in `load`/`challengeInfo`; unit tests cover both cross-audience directions.
- #5 shared `issueOtpWith`/`verifyOtpWith` rules, unchanged.
- #6 `platformAudit()` in `src/lib/audit.ts`; table in `src/db/schema.ts` and `drizzle/0004_platform_audit.sql` (CREATE TABLE and CREATE INDEX only) match Scope; `platform_audit` is in seed `wipe()`.
- #7 grep: no `verifyPassword` in `platform.ts`, no `loginPlatform` in src/tools, no "password" in the login page.
- #8 code side: `platformPw` gone from `tools/smoke.mjs`; the console sign-in reads the `audience=platform tenant=platform` code from the logs; the DEMO-host 404 check is kept; `node --check` passes. `out/demo-logins.txt` has the new platform line and no `ops@roqit.example / …` line (counted with grep, not printed).

**Manual (node over HTTP to 127.0.0.1:3100, codes read from `docker logs` and never printed)**
- Limit: the coder's run left 5 ops codes in the window (09:44–09:49 UTC). At 09:53, a request gave "Too many codes. Try again in a few minutes." and stored no row.
- #2: GET with Host `demo.localhost:3100` gave 404. A request-form POST with that Host gave 303 to `/login`, with no cookie and no new row (platform rows 7 before, 7 after).
- #3: `nobody2@roqit.example` showed "no***@roqit.example" and sent nothing; a code gave "Wrong or expired code."
- #1/#4/#6 at 09:59:25, once the window cleared: the request showed "op***@roqit.example" and wrote a dev log line; the code signed in (303 to `/platform`, `hrms_platform` set, the pending cookie gone); `/platform` listed both companies; `/platform/login` then sent a 307 to `/platform`. The row has tenant_id null, audience platform, channel email and was consumed. `platform_audit` got a row with actor_id = ops, "ROQIT Ops", `login`, `{"via":"otp","channel":"email"}`.

**REQ-002 / REQ-003 after the `tryIssueOtp` and `otp-mem-store.ts` move**
- `auth.ts` `tryIssue` is a thin wrapper over `tryIssueOtp`; otp.test.ts imports from `otp-mem-store.ts`; all tests pass.
- Live: `unit1.hr@ardee.example` on `/login` -> masked code step, code sent, 303 to `/` with `hrms_hr`; `9000000063` on `/m/login` -> masked "+91 ******0063", 303 to `/m` with `hrms_emp`. Both stay `verified`.

**Result**: REQ-004 -> `verified`. Outstanding manual step: `node tools/smoke.mjs` (#8) needs the puppeteer-core path `C:/roqit/local/...`, which is missing here (same as REQ-002 #12 and REQ-003 #11).

### 2026-12-15: req-verifier, Mode A (doc check), REQ-007 to REQ-011 against P-004, P-005, P-007, README.md and the code

**What I checked**
- Coverage of P-004 and P-005: job roles in a hierarchy (REQ-007), "suggest, HR can change" (REQ-008), all categories and every tenant ignoring switches (REQ-009), HR staff applying through a link (REQ-010), the HR web form on someone's behalf (REQ-011). Every item is covered. The user's explicit "every tenant, ignoring switches" choice is honoured for *asking* for leave: `requestRights().leave` and `anyRequests()` become unconditional, and the HR inbox and both web forms need no switch. The gatherer's reading that `leave` still gates types and balances keeps faith with it (applying is never blocked, only typed-vs-plain changes) and is now confirmed by P-007.
- P-007 (the user's answers to the gatherer's three questions): plain leave with no balance where `leave` is off, no manager update on re-parenting, roles in every company. Marked "(confirmed, P-007)" in the working decisions and in REQ-007 to REQ-011, P-007 added to their Source, History lines added.
- Conflicts with REQ-001 to REQ-005: none. No password, Keycloak or Python is introduced. REQ-010 leaves sign-in alone (separate `users` and `employees` tables, REQ-002/REQ-003). REQ-010 edits Settings → HR users, `saveUser` and the seed after REQ-005 has removed the password form there; the build order already says so. Adding the nullable `users.employee_id` and `employees.role_id` breaks no test fixture (no `User`/`Employee` literals in tests).
- Migrations: `drizzle/0005_drop_password_hash.sql` already exists, so `0006` (roles) and `0007` (`users.employee_id`) are free. P-006 (REQ-012+) is built after REQ-011 and takes later numbers. Added a rule for a taken number.
- Between the new REQs: REQ-009 `leaveChoice` is reused by REQ-010 and REQ-011; REQ-011's Requests-inbox form needs REQ-009 #8 (inbox always on); REQ-008 needs REQ-007. The order REQ-007 → REQ-011 holds.
- Scope paths, against the code: `requestRights`, `anyRequests`, `checkKind` (plain leave already passes with no type), `submitRequest` (today refuses a missing type unconditionally), `decideRequest` (manager self-check `row.id === who.manager.id`), `cancelRequest` in `src/lib/requests.ts`; `activeManagerOf`, `wouldCycle`, `assertManager`, `buildOrgTree`, `managerChoices` in `src/lib/people.ts`; `addEntry`, `assertNoOverlap`, `deleteEntry` in `src/lib/ops-attendance.ts`; `employeeInScope` in `src/lib/hrctx.ts`; `provisionDefaults` in `src/lib/platform.ts` (only Regular has leave and PL/CL/SL); `typesFor`, `leaveTypesForEmployee`, `checkLeaveFits` in `src/lib/leave.ts`; `assertEditable` in `src/lib/months.ts`; `can.leaveRequests` in `src/lib/session.ts`; `IMPORT_HEADERS` and `MANAGER_HEADER` in `src/lib/excel.ts`; `employeeInput` / `employeeFormInput` in `src/lib/ops-employees.ts`; `userInput` / `saveUser` in `src/lib/ops-settings.ts`; `src/app/actions/config.ts` (category actions), the settings layout, the employee form and the `/m/me`, `/m/team`, `/people` pages. All exist as described.
- Attendance effect of plain leave: an approved leave with no type makes the day `leave` with status code "L" (`statusCode` in `src/lib/rules.ts`), counted in the register's "L" column. There is no payroll calculation (payslips are uploaded PDFs), so nothing marks it unpaid.
- Testability: every criterion names a vitest case, a typecheck or a concrete manual step.

**What I changed**
- Working decisions: P-007 added to the header; three defaults marked confirmed; a note on the attendance effect of plain leave; the no-self-approval rule now covers `deleteEntry` and `applyLeaveFor`, and states that a linked HR user who is someone's manager still decides that person's requests; the migration note names the existing `0005` file and handles a taken number.
- REQ-007: #4 and #5 marked confirmed by P-007; #5 checks `manager_id` is unchanged after a re-parent.
- REQ-008: #3, an `auto` suggestion that would make a loop now leaves the manager unchanged with a message (before, it would have failed the whole save on a value HR never picked); #6, the help sheet tells HR to delete the "Reporting manager ID" column to get suggestions, because the template downloaded with `managers` on always has that column, which turns suggestions off (#7).
- REQ-009: #1 names the three `requests.test.ts` assertions that must change (`anyRequests(f)` false, `requestRights(all, {leave:false}).leave` false, and the "every switch off" `some(Boolean)` false); #4 names the `submitRequest` line it replaces; #5 states code "L" instead of "no code"; out of scope adds paid/unpaid marking.
- REQ-010: #4 warns when no one else can approve (only HR user linked, no manager); #8 also blocks removing one's own entry (`deleteEntry`); #9 covers the linked-HR-user-as-manager case; out of scope lists the other self-writes not blocked.
- REQ-011: #1 gives the missing-type and type-when-plain messages; #4 covers `?employee=` and a Unit HR's linked record in another unit; #5 states code "L".

**Statuses**: REQ-007, REQ-008, REQ-009, REQ-010 and REQ-011 stay `ready` (build after REQ-005).

**Non-blocking points for the user** (defaults kept; the REQs don't wait for them)
1. Tenants without `employee-app`: their employees can't ask for leave themselves (no phone app); HR applies for them on the web (approved at once), and linked HR users use `/my-leave`. "Every tenant, ignoring switches" could be read as wanting employee self-service there too, which would mean an employee web portal or opening the phone app. Worth confirming. *(req-gatherer note, 2026-12-16, P-013: `/my-leave` is removed by REQ-021; in such a tenant a linked HR user's leave is now added by another HR user with REQ-011, decided at the user's request.)*
2. Should a linked HR Admin also be blocked from setting their own opening balances (`setLeaveOpening`) and manual punches? Not blocked today, and not in REQ-010.

### 2026-12-15: req-verifier, Mode A (doc check), REQ-012 to REQ-015 against P-006, P-008, README.md and the code

**P-008 applied**
- REQ-012 #2: late = in − shift start when in > start + grace; early = end − out when out < end − grace (grace only decides the mark). Source gains P-008; History line added; working decision added.
- REQ-012 #3 tests recomputed: 09:25 → late 25 (was 15); 16:50 → early 40 (was 30); today 09:30 → late 30 (was 20); today out 15:00 at 18:00 → early 150 (was 140). Added the P-008 example (09:11 → late 11; 17:19 → early 11) and an early-in / late-out case (0, 0).
- No-shift default 09:00–17:30 marked "(confirmed, P-008)" in the working decisions and REQ-012 #4.

**Coverage**: all four P-006 views have a REQ (REQ-012 late/early, REQ-013 presence + hourly strip + Today KPI, REQ-014 range, REQ-015 In-Out sheet). P-006's grace and first-to-last answers are in the working decisions. No gaps.

**Consistency (checked against the code)**
- `DayCell extends DayResult` (`src/lib/attendance.ts`); REQ-012 #4 adds `lateMin`/`earlyMin` to `DayCell` and `BLANK` only, leaving `computeDay`/`DayResult` alone. OK.
- `lockMonth` (`src/lib/months.ts`) builds rows from `loadSheet` cells, so writing `lateMin`/`earlyMin` is a two-field add. `verifyMonth` needs the month over and no missing punches, so locked months never hold today or a missing punch. OK.
- `totalsOf` has a literal `Totals` in one place only; the register and `registerWorkbook` read it. OK.
- Register: header totals are `P, A, L, CO, OD, Miss`; cell `title` is "<name> · <date>"; `status-warning` exists in `globals.css`. Fixed #11 so a late `P!` cell (see below) keeps `P!`.
- `switches.test.ts` line 50 is a literal `toEqual` of the 4 current keys; #1 now says "beside any keys added by earlier REQs".
- Migrations: `drizzle/` ends at `0005_drop_password_hash`; `0006`/`0007` aren't there yet. Build order and #5 now say REQ-012 starts only after they exist, else `drizzle-kit` would number it `0006`.
- Settings: `readSettings` falls back key by key, so `graceMin: 121` → 10 holds. `saveRules` validates with the schema, `assertAdmin`, and audits `from: readSettings(before)`, so `graceMin` lands in both. OK.
- README says "every feature is behind a per-tenant switch"; the "no new switch" decision now explains why (core attendance has no switch). Added REQ-012 #13 to update README's Rules bullet and Attendance rules.

**Edge cases**
- Single punch today vs past missing punch: as written, today's late mark vanished the next day once the day became a missing punch. Changed (verifier default): a past missing punch keeps late, early null (like OT). Updated REQ-012 #2, #3, #11 and REQ-015 #3.
- Future hours and a time after now: REQ-013 #1 (`at > now` → unknown), #2 (null hours), #4 (clamp to now with a note). OK.
- Unit HR scope: `/attendance/at` uses `canSeeUnit` as the day sheet does (OK). `/employees/[id]/attendance`: `employeeInScope` throws `UserError`/`Forbidden`, not `notFound`; REQ-014 #3 now copies the employee page's uuid check + catch → `notFound()`.
- 62-day cap: REQ-014 #1 note now uses `maxDays`. `loadSheet` handles several months (lock set per month). OK.
- Months locked before `0008`: null columns → "—", counted as neither, empty in Excel (REQ-012 #6, REQ-015 #4). OK.
- Today KPI: the grid is `xl:grid-cols-7` with 6 tiles + optional OT; REQ-013 #8 now says 7 columns without OT, 8 with.

**Testability**: every criterion is tagged vitest, typecheck or manual with steps. REQ-015 #2 now names row 4 for the Register header.

**Scope paths spot-checked, all exist as named**: `loadSheet`, `totalsOf`, `shiftLength`, `DEFAULT_SHIFT_MINUTES` (`src/lib/attendance.ts`); `saveRules` (`src/lib/ops-config.ts`), `saveRulesAction` (`src/app/actions/config.ts`); `lockMonth` (`src/lib/months.ts`); `registerWorkbook` (`src/lib/excel.ts`); `employeeInScope` (`src/lib/hrctx.ts`); the `SHOW` filter (`src/app/(hr)/attendance/page.tsx`); `istMinutes`, `istAt`, `istDate`, `parseHhmm`, `minutesToHhmm`, `hhmm` (`src/lib/time.ts`). `hMm`, `lateEarly`, `presenceAt`, `hourlyCounts`, `rangeFor`, `punchTimesByDay` are new, as the REQs say.

**Statuses**: REQ-012, REQ-013, REQ-014 and REQ-015 stay `ready` (build after REQ-011, and REQ-012 only once migrations `0006` and `0007` exist).

**Non-blocking point for the user**: a past day with a missing punch now shows a late mark (and counts in the register's Late total) but no early mark. Say if missing-punch days should carry no marks at all.

### 2026-12-16: req-verifier, Mode A (doc check), REQ-009 to REQ-020 against P-011, P-012, all earlier prompts, README.md and the code

`docs/PLAN.md` does not exist; nothing to check against it.

**Coverage**: every P-011 bullet has a REQ. Leave for everyone, HR and HR Admin included → REQ-009, REQ-010, REQ-011 (unchanged; REQ-010 confirmed by P-012 #3). Back button "Previous page" → REQ-017. Check-in card with timeline, check-in/check-out counts, hours, worked vs shift, breaks, late/early, OT → REQ-018. "hourfixes" (missed-punch fix) → REQ-019. "Best time and space complexity" → the performance rule in the REQ-016 to REQ-020 working decisions, with a checkable criterion in each REQ (REQ-016 #11, REQ-017 #9, REQ-018 #6, REQ-019 #11, REQ-020 #8). Every P-012 answer has a REQ: pairs → REQ-016 (+ REQ-012 to REQ-015 updated); own switch and limit → REQ-019; link existing record → REQ-010; phone and HR web → REQ-020.

**Superseded decisions**: no REQ or working decision still says worked is first-to-last, presence is first-to-last, break pairing is out of scope, or that own check-in in the web app is out of scope (struck through with the P-012 reason in the in/out working decisions, REQ-010, REQ-013, REQ-014, REQ-015). README.md still says first-to-last (Attendance item 1, phone Home line); that is code documentation, fixed by REQ-016 #12, which now names both lines.

**Gatherer's frozen-months choice (differs from P-012 ambiguity 6's default)**: checked against the code and kept. `loadSheet` freezes only `month_locks.status = "locked"` (`src/lib/attendance.ts:176`), and `lockMonth` requires `verified` (`src/lib/months.ts:67`), so keeping verified months first-to-last would need a second worked-hours rule and would freeze first-to-last numbers at the next lock. `lockMonth` refusing while missing punches remain uses `verifyMonth`'s wording (`src/lib/months.ts:51`). Side effect to know: a month HR verified before REQ-016 can show different worked/OT and new missing-punch days afterwards.

**Migrations**: `drizzle/` ends at `0005_drop_password_hash`. Reserved: `0006` REQ-007, `0007` REQ-010, `0008` REQ-012, `0009` REQ-019, `0010` REQ-020. The build order (REQ-011 → REQ-016 → REQ-012 → … → REQ-019 → REQ-020) generates them in that order; REQ-016, REQ-017 and REQ-018 have no migration. `ALTER TYPE … ADD VALUE` is fine inside drizzle's migration transaction on the compose image (`postgres:18-alpine`) because neither migration uses the new value.

**Hard constraints**: no conflict. Web check-in uses the existing HR OTP session (`requireHr`); no password, Keycloak or Python anywhere.

**Changes made**:
- REQ-009, REQ-011: Source gains P-011 (their History already said P-011 confirmed them).
- REQ-012 #4: verified months are computed live like open ones; "`DayResult` does not change" now says this REQ doesn't change it (REQ-016 adds `pairs`/`openIn`).
- REQ-013 #1: the locked-cell rebuild is REQ-016 #5, not #6.
- REQ-016 #9: only the HR day sheet has the "at work" badge today; the phone month view shows "<in> – at work"; the register (codes only) moves to "follow automatically" in Scope. #12 names README Attendance item 1 and the phone Home line.
- REQ-019 #6: `punch_fix` is single-day like `regularise`, and `assertNoOverlap` runs on submit; #7: `punch_fix` entries are ignored by `eligibleDays`, `regularisedInWeek` and `isDayEntryType`.

**Statuses**: REQ-009 to REQ-020 stay `ready`. No open questions.

**Non-blocking point for the user**: REQ-019 reads the answer "all" as its own switch (`employee-app.punch-fix`) and its own weekly limit (`punchFixPerWeek`, default 2). If "all" meant the regularisation switch with its own limit, or one limit shared by both kinds, it is a small change (point `requestRights.punch_fix` at `employee-app.regularise`, or count both kinds in one limit) with no data change.

### 2026-12-16: req-verifier, Mode B (implementation check), REQ-009, REQ-010, REQ-011

**Checks run**: `docker exec roqit-hrms-app npx tsc --noEmit` → exit 0. `docker exec roqit-hrms-app npx vitest run` → 11 files, 180/180 pass (incl. `requests.test.ts` 23, `hr-self.test.ts` 11, `leave.test.ts` `leaveChoice` cases).

**Live write paths**: a tsx script in the app container called `submitRequest`, `cancelRequest`, `decideRequest`, `saveUser`, `addEntry`, `deleteEntry`, `addManualPunch`, `voidPunch`, `setLeaveOpening`, `applyLeaveFor` and `loadSheet` against the local DB, all inside one transaction that was rolled back at the end (each case in its own savepoint). Nothing was committed: `entries` (201) and `audit_log` (140) counts and the HR users' links are the same before and after. Every case passed; the one mismatch was the script's own regex (`checkLeaveFits` appends "(1 waiting for approval)" when a pending request of the same type exists, which is existing behaviour). The server actions were read, not posted: each is a thin wrapper (`requireHr` → lib call → `runAndRedirect`), and `Forbidden` extends `UserError`, so own-record refusals show as a flash message.

**Code review**: every criterion of REQ-009, REQ-010 and REQ-011 matches the code (messages verbatim). Migration `drizzle/0006_hr_user_employee.sql`: ADD COLUMN, FK, partial unique index only.

**Performance rule**: new code uses a fixed number of tenant-filtered queries per page/action (`/my-leave`: self, manager, leave book, last 30 own requests, at most one "other HR" lookup; Requests inbox: one picker query plus one leave book for `?employee=`; `submitRequest`/`applyLeaveFor`: one `leave_types` query each). No query inside a loop in new code. The pre-existing per-row `loadSheet` loop in the inbox's pending list is unchanged. `package.json` is unchanged since 2026-12-15: no new dependency.

**Statuses**: REQ-009, REQ-010, REQ-011 → `verified`. Not sent back.

**Notes (non-blocking)**: UI rendering (#2/#3 of REQ-011, REQ-010 #2–#4, REQ-009 #8–#9) relies on code reading plus the coder's live GET checks; no browser session was driven here. Employee ID matching in Settings → HR users is case-sensitive (`ae1004` is refused as unknown); not in any criterion.

### 2026-12-16: req-verifier, Mode B (implementation check), REQ-016, REQ-012, REQ-013, REQ-014, REQ-015

**Checks run**: `docker exec roqit-hrms-app npx tsc --noEmit` exit 0; `docker exec roqit-hrms-app npx vitest run` 14 files, 217/217 passed. Migration `drizzle/0007_majestic_retro_girl.sql` holds only the two `ADD COLUMN` statements.

**Code against criteria**: read `src/lib/rules.ts` (`pairPunches`, `computeDay`, `regulariseProblem`, `lateEarly`, `labelPunches`, `breakMinutes`), `src/lib/attendance.ts` (`DEFAULT_SHIFT`, `BLANK`, locked-cell rebuild and frozen marks, `shiftWindow`/`graceMin`, `totalsOf`, `rangeFor`, `punchTimesByDay`), `src/lib/months.ts`, `src/lib/phone.ts`, `src/lib/presence.ts`, `src/lib/time.ts` (`hMm`), `src/lib/excel.ts`, `src/lib/tenant-settings.ts`, `src/app/actions/config.ts`, Settings → Rules, the day sheet, day page, register, `/attendance/at`, Today, `/employees/[id]/attendance`, the employee page link, `/m`, `/m/attendance`, `/m/attendance/day`, `src/components/client.tsx` (`WorkTimer`) and README. Every criterion is met. The test cases named in REQ-012 #3, REQ-013 #3, REQ-014 #1–#2, REQ-015 #1–#3 and REQ-016 #1–#4 are present.

**Live write paths**: a tsx script in the app container called `saveRules`, `lockMonth`, `loadSheet`, `phonePunch`, `todaysPunches`, `employeeInScope`, `registerWorkbook`, `presenceAt` and `hourlyCounts` against the local DB inside one transaction that was rolled back (the refusal case in its own savepoint). Punches, audit_log, attendance_days and month_locks counts and `tenants.settings` were the same before and after (4732 / 141 / 618 / Unit 1 Nov locked + Unit 5 Nov verified / `{}`). 28 of 29 checks passed; the one miss was the script's own expectation (4 punches at now−180, −120, −90, −30 are two 60-minute pairs = 120, which the code returned). The script was removed from the container afterwards.

**Batch 1**: REQ-009/010/011 tests (`leave.test.ts`, `hr-self.test.ts`, `requests.test.ts`) still pass; the `regulariseProblem` change keeps the regularised-day `workedMin` 510 cases green. They stay `verified`.

**Performance rule**: no query inside a loop in new code. `loadSheet` gains no query (grace comes from the settings row it already reads); `/attendance/at` is one `loadSheet`; `/employees/[id]/attendance` is `loadSheet` plus one tenant-filtered punch query; Today and the phone home add none. `pairPunches`, `labelPunches`, `breakMinutes` and `lateEarly` are single passes; `hourlyCounts` is 24 × cells × pairs. `package.json` is unchanged since 2026-12-15 13:21: no new dependency, no chart library.

**First-to-last text**: README has no line saying worked runs from the first punch to the last (`grep -n "first punch" README.md` only hits "The day's in is its first punch" in Attendance item 1). In REQUIREMENTS.md the remaining mentions are struck-through or historical (working decisions, History lines, older log entries).

**Statuses**: REQ-012, REQ-013, REQ-014, REQ-015, REQ-016 → `verified`. Nothing sent back.

**Notes (non-blocking)**: UI rendering was read in the code, not driven in a browser. The phone day view shows "Breaks" as its own row after Worked rather than a line inside it, which meets REQ-016 #8. The phone home hint shows only once there is a punch today.

### 2026-12-16: req-verifier, Mode B (implementation check), REQ-018, REQ-020

**Checks run**: `docker exec -w /app roqit-hrms-app npx tsc --noEmit` exit 0; `docker exec -w /app roqit-hrms-app npx vitest run` 15 files, 226/226 passed. `drizzle/0008_huge_vapor.sql` holds only `ALTER TYPE "public"."punch_source" ADD VALUE 'web';` and is idx 8 in `drizzle/meta/_journal.json`.

**Code against criteria**: read `src/lib/today.ts`, `src/lib/today.test.ts`, `src/components/today-card.tsx`, `src/components/client.tsx` (`CheckInButton` wording, `WorkTimer`), `src/lib/phone.ts`, `src/app/actions/phone.ts`, `webPunchAction` in `src/app/actions/hr.ts`, `src/lib/session.ts` (`self`), `src/app/m/page.tsx`, `src/app/(hr)/page.tsx`, both day pages, the REQ-014 range page, `src/lib/ops-attendance.ts` (own-record checks) and README.

**Live write paths**: a tsx script in the app container (`/app/node_modules/.verify/`, removed afterwards) ran `phonePunch(..., "web")`, `todaysPunches`, `loadSheet` and `todaySummary` for AE1071 and AE1004, each inside a transaction that was rolled back: far and NaN positions refused, two web punches stored with source/lat/lng/accuracy, no audit row (142 before and inside), card values equal to the sheet cell (closed 235 = `workedMin` 235, breaks 65, double read dropped). Web punches: 0 before, 0 after.

**Batches 1–2**: all earlier test files pass in the same run (REQ-009 to REQ-016 tests green); they stay `verified`.

**Performance rule**: no query in a loop. `/m` keeps its query list; Today adds `myToday` (one units⟕shifts query, `todaysPunches`, one single-employee `loadSheet`, in parallel) and nothing when unlinked; `todaySummary` is one loop after the sort; `package.json` unchanged since 2026-12-15 13:21 (the `Monitor` icon is from the existing `lucide-react`).

**Statuses**: REQ-018 → `verified`. REQ-020 → `in-progress`: #6 is not met on the REQ-014 range view (`src/app/(hr)/employees/[id]/attendance/page.tsx:31-43` and `:116`, `punchTimesByDay` at `src/lib/attendance.ts:348` carry no source, so a web punch has no "Web" mark). All other REQ-020 criteria pass.

**Not exercised**: the button in a real browser (location prompt, the blocked-location message); UI read in code only.

### 2026-12-16: req-verifier, Mode B (implementation check), REQ-017, REQ-019, REQ-020

**Checks run**: `docker exec -w /app roqit-hrms-app npx tsc --noEmit` exit 0; `docker exec -w /app roqit-hrms-app npx vitest run` 16 files, 268/268 passed (incl. `back.test.ts` 27, `requests.test.ts` 33, `switches.test.ts` 15, `today.test.ts` 11, `attendance.test.ts` 10). `drizzle/0009_flawless_electro.sql` holds only `ALTER TYPE "public"."entry_type" ADD VALUE 'punch_fix'` and `ALTER TABLE "entries" ADD COLUMN "punch_at" timestamp with time zone`; it is in the journal. No DROP, no data change.

**Code against criteria**: read `src/lib/back.ts`, `back.test.ts`, `NavTracker`/`BackButton` in `src/components/client.tsx`, the three area layouts, `PhoneHeader`; `src/db/schema.ts`, `src/lib/features.ts`, `tenant-settings.ts`, `rules.ts` (`punchFixProblem`, `punchFixLabel`, `ENTRY_LABEL`), `requests.ts` (`submitRequest`, `checkKind`, `decideRequest`, `eligibleDays`, `punchFixDays`, `punchFixFacts`), `ops-attendance.ts` (`assertNoOverlap`), `today.ts` (`punchFixLinkDay`), Settings → Rules and Plan & features, `/m`, `/m/requests/new`, `/m/attendance/day`, `/m/team`, HR Requests, the HR day page, `src/components/requests.tsx`, README; and the REQ-014 range page for REQ-020 #6. Every criterion is met.

**REQ-017 #6/#7 (no browser)**: a tsx tab model (real history + NavTracker's append / popstate-trim / cap logic, calling the real `backSteps` and `parentOf`) passed all 8 scenarios; see the REQ-017 History line. Server-action redirects are pushes in Next 16.5.1, so the `?ok=` copy is a real history entry and `history.go(-2)` lands on `/attendance`.

**REQ-019 live**: a tsx script in the app container (`/app/node_modules/.verify/`, removed afterwards) ran submit → manager approve (`decideRequest` with `kind: "manager"`, the `/m/team` action's call) → manual punch, plus every limit and refusal, inside one transaction that was rolled back: 23/23 checks passed (details in the REQ-019 History line). `punch_fix` entries 0, punches 4737, audit_log 148 before and after.

**Earlier REQs**: REQ-009 to REQ-016 and REQ-018 test files all pass in the same run; the REQ-018 card change is only the `fixHref` slot, and `/m`'s query list is unchanged (the fix link reads the month already loaded). They stay `verified`.

**Performance rule (new code)**: no query in a loop. Submit adds one week query (duplicate + limit) and `checkKind` one `loadSheet` + one punches query, in parallel; approval re-runs the same; `punchFixDays` is one `loadSheet`, one month-state check per month in the window (at most 2), one entries and one punches query; `punchFixFacts` is one punches query for the whole list (HR inbox, `/m/team`); Back adds no server request and at most 50 stored entries, `backSteps` scans from the end. `package.json` unchanged since 2026-12-15 13:21 (`AlarmClockPlus` is from `lucide-react`). The per-row `loadSheet` loop for regularise / comp-off claim rows in the HR inbox and `/m/team` predates this batch and excludes `punch_fix`.

**Statuses**: REQ-017, REQ-019, REQ-020 → `verified`. Nothing sent back.

**Notes (non-blocking)**: Back was not clicked in a real browser. Visiting a sign-in page mid-history is not recorded by `NavTracker` (`/login`, `/platform/login` are outside the area layouts), so Back from the next page can step back onto it; rare. The platform tenant page keeps its "All companies" link beside Back, a named destination like "Back to <name>". The home "Missed a punch?" link looks only at the current month, so in the first days of a month it misses last month's days (the criterion says "the month already loaded").

### 2026-12-16: req-verifier, Mode A (doc check), P-013: REQ-021, REQ-010, REQ-020 and the REQs P-013 touched

**Checked**: P-001 to P-013 (no PLAN.md exists) against REQ-009, REQ-010, REQ-011, REQ-017, REQ-018, REQ-019, REQ-020, REQ-021, the working decisions and README.md; every REQ-021 criterion against the code it names (`grep` for "My leave", `my-leave`, `webPunchAction`, `ctx.self`, `variant`, `OWN_ADD`, `LINK_LINE`/`WEB_LINE`/`adminLine`) and against the current `out/demo-logins.txt`.

**Coverage of P-013**: no web check-in (REQ-021 #1, #2), no `/my-leave` (REQ-021 #3, REQ-010 #3), own things on `/m` (REQ-010 Description, #3, #5), managing stays (REQ-021 #9), every hint/README/seed line reworded (REQ-021 #4–#8). Every `src` and README hit is named by a REQ-021 criterion. The idempotent backfill rule (#7) matches the seed code: the three lines in today's demo-logins file are exactly the legacy texts that must be replaced in place, and the AE1004 `phone_checkin` backfill is guarded today only by `WEB_LINE`, so the legacy guard is needed.

**Conflicts / stale text fixed**: no REQ still promises web check-in or `/my-leave` except as struck or historical text. Fixed: the pairs working decision said "the phone and web cards" (now the phone card only); the REQ-016–REQ-020 working-decision intro and the full build order now name P-013 / REQ-021; REQ-021 #2 also removes `TodayCard`'s web-only `action` prop; REQ-010's Roles line says own applying is on `/m`. The 2026-12-15 log note "linked HR users use `/my-leave`" is historical; REQ-009's History already records that it no longer holds.

**Hard constraints**: no conflict. REQ-021 removes code only; `/m` sign-in is the existing mobile OTP; no password, Keycloak or Python; no schema change, no migration, no `db:reset` needed (#7's manual check runs the seed against the existing DB).

**Statuses**: REQ-021 `ready` (pass); REQ-010 `ready` (pass, build with REQ-021); REQ-020 `dropped` (pass); REQ-009, REQ-011, REQ-017, REQ-018 stay `verified` (text-only notes, no behaviour change; REQ-011 #1's message changes through the shared `OWN_ADD`, checked by REQ-021 #4). REQ-019 unchanged.

**Open (non-blocking, decided by default)**: P-013 ambiguity 1 (a linked HR user in a tenant without `employee-app` has no self-service route; another HR user enters their leave with REQ-011) was taken as decided at the user's request; worth a one-line confirmation when convenient.

### 2026-12-16: req-verifier, Mode B (implementation check), REQ-021, REQ-010

**Checks run**: `docker exec -w /app roqit-hrms-app npx tsc --noEmit` → exit 0; `docker exec -w /app roqit-hrms-app npx vitest run` → 16 files, 267/267 passed. `/login` and `/m/login` answer 200.

**Code vs criteria**: REQ-021 #1–#8, #10 checked file by file: `src/app/(hr)/page.tsx` has no `myToday`/card/`MapPin` and only `loadSheet` + `monthStates`; `webPunchAction`, `device="web"`, `variant="web"`, `my-leave`, `submitOwnLeaveAction`, `cancelOwnRequestAction` and "use My leave" are absent from `src`; `CheckInButton` has only phone wording; `TodayCard` has no `variant`/`action`; `LeaveFields.employeeId` required; `HrPage.self` gone; `OWN_ADD` reworded and used by `requests/page.tsx:116`; Settings → HR users hint, schema/requests comments, README (Today, Requests, Sign-in → HR, rule #1) and `out/demo-logins.txt` match. Seed: `replaceLegacyLines` runs before the link/check-in steps, so the `enableSamplePhoneCheckin` guard (neither new nor legacy line) holds. REQ-010 #3, #5, #8, #11 match; the rest unchanged.

**Exercised (rolled-back transaction, script in `/app/node_modules/.verify/`, deleted afterwards)**: REQ-021 #4 (unit1.hr `addEntry` and `applyLeaveFor` on AE1004 → new `OWN_ADD` text), #9 (AE1004 sends PL via `submitRequest` as the `/m` action does → `pending`, `source: "employee"`, audit actor `employee`, no `via`, waits for the manager; unit1.hr sees "Your request" and its decide is refused; admin approves). No test rows remain.

**Doc changes**: REQ-021 #6 review grep amended to allow the `LEGACY_LINK_LINE` / `legacyAdminLine` seed texts that #7 requires verbatim (conflict between #6 and #7; resolved in #7's favour). P-013 ambiguity 1 (no-`employee-app` tenant: another HR user adds the leave with REQ-011, approved at once) recorded as confirmed by the user on 2026-12-16 ("ok") in REQ-010 and REQ-021 Out of scope and REQ-010 History; the open note in the previous log entry is closed. REQ-018 scope note marks `variant` as removed by REQ-021 #2.

**Statuses**: REQ-021 → `verified`; REQ-010 → `verified`. Other verified REQs: no regressions (tsc and full vitest pass; REQ-011 #1 message change is the intended `OWN_ADD`). REQ-005 stays `implemented` (not in this check).

### 2026-12-16: req-verifier, Mode A (doc check), P-014: REQ-022, REQ-023

**Checked**: REQ-022 and REQ-023 against P-014 (all ambiguities), the user's answers (side nav + 2 columns; emulation only, no new dependency; manifest scope `/m`), the verified REQ-003, REQ-009, REQ-010, REQ-017, REQ-018, REQ-019, REQ-021, the speed rule, and the code: `src/app/m/layout.tsx`, `src/app/m/login/page.tsx`, `src/app/m/page.tsx`, `src/app/m/requests/new/page.tsx`, `src/components/nav.tsx`, `src/app/layout.tsx`, `src/app/manifest.ts`, `src/app/globals.css`. In the container: `next/og` present (Next 16.5.1, `@vercel/og` with `resvg.wasm`), `public/roqit-logo.png` present; the app runs `npm start` (production build), so the coder's manual checks need a rebuild. Also read P-015 (email OTP on `/m/login`, logged meanwhile).

**Coverage of P-014**: every device class, platform and ambiguity 1–8 maps to a criterion; dark mode, service worker, HR web/console out of scope as assumed. Criteria are testable (emulated widths, greps, curl + IHDR checks, computed styles).

**Conflicts / feasibility fixed (doc only)**:
- REQ-023 #4/#5: the `apple-icon.tsx` file convention would never render. Next 16 adds file-based icons only when `metadata.icons` is unset, and #4 kept `icons.icon`. Now: route handlers, `metadata.icons.apple` points at the generated route, `icons.icon` stays (the HR favicon is unchanged), plus a check that the favicon link remains.
- REQ-023 #1: `viewportFit: "cover"` on the root viewport would change HR pages on notched phones in landscape. It moves to a `viewport` export in `src/app/m/layout.tsx`.
- REQ-023 #3: an unlayered `.phone-app .input` rule would override the OTP field's `text-[18px]` (Tailwind v4 layers). The rule goes in `@layer components`. `email` inputs are included; radio and checkbox are excluded.
- REQ-023 #9: the login link is "Use a different mobile", not "Change number".
- REQ-022 #9: reworded so it is about layout only and holds for any sign-in step, so it does not block P-015's field and text changes on `/m/login`.

**No conflict** with REQ-017 (one Back in the `/m` layout; the `/m`-only hit area keeps its look), REQ-018 (card content unchanged; spacing only, under REQ-023 #11), REQ-003/009/019/021 (layout only; REQ-022 #11 re-runs their actions at every width), or the hard constraints. The speed rule holds: the side nav reuses `items`, there is no new query and no new dependency.

**For P-015's REQ (not changed here)**: it must reverse REQ-003's "Out of scope: Sign-in by email for employees" and update REQ-003 #9/#10. Its `/m/login` field must meet REQ-023 #3 (16 px) and #9 (44 px), and REQ-022 #9.

**Statuses**: REQ-022 `ready`, REQ-023 `ready` (pass, with the fixes above). No open question for the user.

### 2026-12-16: req-verifier, Mode A (doc check), P-015: REQ-024 and the REQ-003 changes

**Coverage of P-015**: email sign-in on `/m` (#7–#13), the new work-email field on the form and in the import (#1–#5, user Q1), one combined field (#7, user Q2), and ambiguities 1–12 all map to criteria. REQ-003's "Out of scope" reversal and its History (which #9/#10/#11/#12 REQ-024 supersedes; the mobile path is unchanged) are consistent with REQ-024. So is the OTP working-decisions line.

**Checked against the code**: `src/app/actions/auth.ts` (the employee actions hard-code `"sms"` in issue and audit; `ENTER_MOBILE` is used twice, both replaced), `src/lib/otp.ts` (`identifierKind`, `normaliseEmail`, `maskEmail`, `mobileClashes` reusable), `src/lib/ops-employees.ts` (one `mobileOwners` query shared by save and import; `employeeInput` shared by form and Excel parser), `src/lib/excel.ts` (`MANAGER_HEADER` optional-column pattern; the template is built from `IMPORT_HEADERS`), the employee form, the employee page grid, the list search, `/m/me`, `src/db/seed.ts` (`EMP_CODE_NOTE`, `LINK_LINE`, `linkSampleAdmin` by HR mobile), `tools/smoke.mjs` (`loginEmp` uses `input[name=mobile]` and "Use a different mobile"), and `drizzle/` (journal ends at `0009`; the local DB has 10 migrations applied, no `employees.email`, no `password_hash`). So `0010` is next and purely additive.

**Fixed (doc only)**: #8 log tenant label is the slug `ardee-engineering`; #8 lookup also states `email <> ''` so the partial index is used under a generic plan; #4 explains how "Email column absent" keeps stored emails (optional `email` in `employeeInput`, clash check uses the stored value); #14 adds the README HR bullet and run-it step 2; #16 names the smoke selector/link-text changes.

**No conflict** with REQ-001/002 (reused unchanged; HR actions untouched), REQ-003 (mobile path unchanged), REQ-006 (production email depends on it, stated), REQ-010/021 (`LINK_LINE`/`adminLine`/`LEGACY_*` untouched; `/m` sets only `hrms_emp`), REQ-022 #9 (layout only, explicitly allows the P-015 step) and REQ-023 #3/#9 (field stays `h-12 text-[16px]`; the new link text is the "successor text" #9 allows). Hard constraints hold (OTP only, no passwords, no Keycloak). Speed rule holds (one indexed lookup; no extra query on save/import; no new dependency).

**Statuses**: REQ-024 `ready` (pass, with the fixes above). REQ-003 stays `verified`. No open question for the user. Build note: REQ-022/023 are in progress on `/m/login`; the REQ-024 coder should start from their finished page.

### 2026-12-16: change guard, REQ-025, REQ-026 (P-016)

**Scope**: only the REQ-025/026 hunks in `src/components/requests.tsx`, `src/app/m/leave/page.tsx`, `src/lib/attendance.ts` (block after `punchTimesByDay`), `src/lib/attendance.test.ts` (import + `spreadApplied` describe), `src/app/m/attendance/page.tsx` (applied/appliedOn/appliedTone/appliedName/legend/lastMonth/future-days list). Older hunks in these files (e.g. `punch_fix`, REQ-022 layout, REQ-016/020 in `attendance.ts`) belong to earlier REQs and were not judged.

**Counts**: required 10, supporting 6 (incl. P-016 tooling: `.claude/agents/req-change-guard.md`, `.claude/skills/req-pipeline/SKILL.md`), unrequested 0, conflicting 0, missing 0.

**Every criterion has a change**: REQ-025 #1 `requests.tsx:10`, #2 `m/leave/page.tsx:81`, #3 grep finds no "Take a comp-off" in `src/`; "Claim a comp-off"/`ENTRY_LABEL`/`comp_off` unchanged. REQ-026 #1 `attendance.ts:371-423` (one query, `asc(createdAt)` so newest wins, approved beats pending), #2 `m/attendance/page.tsx:13,34-40,76`, #3 `:77-84`, #4 `:22-24,52`, #5 `:91-106`, #6 `:137-153`, #7 no schema/dependency/HR change. No collateral damage: `appliedDays`/`spreadApplied`/`AppliedDay` used only by `/m/attendance`; no exports renamed.

**Not checked here**: #7 `tsc`/`vitest` (no `node_modules` on the host; run in the container in Mode B).

**Verdict**: clean.

### 2026-12-16: req-verifier, Mode B (implementation check), P-016: REQ-025, REQ-026

**Checks** (in `roqit-hrms-app`): `npx tsc --noEmit` exit 0. `npx vitest run` twice: 272 passed, 1 failed both times, `src/lib/no-secrets-left.test.ts:19` TestTimeoutError (5000 ms default; took 5641 ms under 17 parallel workers). The same file plus `src/lib/attendance.test.ts` run alone: 14/14 pass (that test 1332 ms). The failure is a timeout on a file scan of the bind mount, not a P-016 regression, but the suite does not pass, so neither REQ can be `verified`.

**REQ-025** (all criteria met in code): #1 `src/components/requests.tsx:10` `comp_off` verb "Apply comp-off", hint "Use a day off you earned". #2 `src/app/m/leave/page.tsx:81` "Apply comp-off". #3 no "Take a comp-off" anywhere in `src/` (case-insensitive grep); "Claim a comp-off" kept (`requests.tsx:11`, `m/leave/page.tsx:84`, `m/attendance/day/page.tsx:134`); `ENTRY_LABEL` comp_off "Comp-Off" unchanged (`src/lib/rules.ts:309`, `:326`).

**REQ-026**:
- #1 met: `src/lib/attendance.ts:406-423` `appliedDays`, one query (left join `leave_types`), filters type leave/comp_off/on_duty, status pending/approved, overlap `fromDate <= to` and `toDate >= from`, ordered by `createdAt` asc; `spreadApplied` `:388-403` clips to the range (`:394-395`), codes CO/OD/leave code upper-cased with "LV" fallback (`:393`), approved not overwritten by pending, otherwise later row wins (`:397-399`). Tests `src/lib/attendance.test.ts:83-` (codes, clip, approved beats waiting, rejected/cancelled/other kinds skipped).
- #2 met: `src/app/m/attendance/page.tsx:34-39` `appliedOn` uses the applied entry only when the cell is missing/blank (future days are blank, `attendance.ts:239-240`) or status leave/comp_off/on_duty/absent; a missing punch returns undefined first (`:37`), so P! stays red (`:76-77`); present and `off` (weekly off / holiday) keep `STATUS_TONE`. Colour `:13` `leaveTone(code).chip` for leave and CO, `STATUS_TONE.on_duty` for OD; approved past leave therefore gets PL/CL/SL colours.
- #3 met: label `:77` `code` + "?" when pending; dashed outline `:83` (`outline-1 -outline-offset-2 outline-current outline-dashed`, Tailwind 4.3); `title` `:81` "<code> waiting for approval" / "<code> approved"; `aria-label` `:82` same, prefixed by the day number.
- #4 met: `:22-23` `lastMonth = shiftMonth(thisMonth, 12)`, `month` param accepted only when `<= lastMonth`, else current month; next arrow rendered only while `month < lastMonth` (`:55-61`). Earlier months unchanged (no lower clamp, as before).
- #5 met: `:40-41` legend built from days actually shown in applied colour, one entry per code; rendered `:91-106` only when non-empty, chip in the code colour + "Leave"/"Comp-Off"/"On-Duty", plus a dashed swatch + "Waiting" when any shown day is pending (the "dashed = waiting" item, as a swatch).
- #6 met: `:136-153` future days (`d > today`) with an applied entry listed first, newest first, "Leave · PL" / "Comp-Off" / "On-Duty" (`:14`) and "Waiting"/"Approved"; the past list `:154-192` is unchanged and excludes blank (future) cells, so no duplicates.
- #7 no schema or dependency change seen; HR screens not in the changed files; tsc passes; **vitest fails** (above).

**Observation (not a criterion failure)**: CL (`leaveTone` teal) and OD (`STATUS_TONE.on_duty` `bg-teal-soft text-teal`) share the same colour, so a month with both shows two teal chips told apart only by the label. #2 prescribes exactly this mapping; ask the user if a distinct OD colour is wanted.

**Statuses**: REQ-025 `in-progress`, REQ-026 `in-progress`, each with one missing item: make the full vitest run pass (timeout on `no-secrets-left.test.ts:19`). Once the suite passes, both can go to `verified` with no further code review.

### 2026-12-16: main session, REQ-025, REQ-026 (P-016) re-run

The only blocker from Mode B was a timeout in the unrelated `no-secrets-left.test.ts` under 17 parallel workers. A fresh full `docker exec roqit-hrms-app npx vitest run` passed 273/273 and `tsc --noEmit` exited 0, so REQ-025 and REQ-026 are now `verified`. The slow test was not changed (it is outside P-016; the change guard would class an edit there as unrequested). If it flakes again, give it an explicit timeout under its own REQ.

### 2026-12-16: change guard, REQ-027 (P-017)

Scope: the REQ-027 hunks named by the main session in `src/app/m/leave/page.tsx` and `src/app/m/requests/new/page.tsx`; older uncommitted hunks in these files (REQ-009, REQ-022, REQ-025, punch-fix) were not judged. Docs (`PROMPTS.md` P-017, the REQ-027 entry, the REQ-025/026 status update) are pipeline support.

**Counts**: required 3, supporting 3, unrequested 0, conflicting 0, missing 0.
- Required: `m/leave/page.tsx:75-94` `<details>` menu (#1); `m/leave/page.tsx:95-100` plain-link fallback (#2); `m/requests/new/page.tsx:43` `pickedType` + `:129` `defaultValue={pickedType}` (#3).
- Supporting: `m/leave/page.tsx:3` ChevronDown/ChevronRight import, `:9` `leaveChoice` import, `:24-26` `askable`.
- #4: no HR form, Requests tab, server check or dependency touched; `tsc`/`vitest` not run by the guard (left to Mode B).
- Collateral: no other caller of the changed link; `smoke.mjs:434` goes to `/m/requests/new?type=leave` directly and is unaffected.
- Note: the fallback is `can.requests.leave ? <Link>`, without the old `rows.length` check, so a category with leave on but no applicable types now shows the plain link where the committed page hid it. This matches #2 and REQ-009 (plain leave always allowed).

**Verdict**: clean.

### 2026-12-16: req-verifier, Mode B (implementation check), P-017: REQ-027

**Checks**
- `docker exec roqit-hrms-app npx tsc --noEmit`: exit 0.
- `docker exec roqit-hrms-app npx vitest run`: 3 full parallel runs each 272/273, the one failure every time being `TestTimeoutError` (5000 ms) in `src/lib/no-secrets-left.test.ts:19` (17 workers). That file alone: 2/2 pass in 1.7 s. Full suite with `--no-file-parallelism`: 17 files, 273/273 pass. The failure is a timeout under load, not an assertion, in a test REQ-027 does not touch.

**REQ-027**:
- #1 met: `src/app/m/leave/page.tsx:75-94` `<details className="group">` + `<summary>` (server component, no client JS), label "Ask for leave" with `ChevronDown` (`:80`, rotates on open) and the default marker hidden (`:77`). Rows `:83-92` come from `askable` (`:26`), which is `rows` (`book.rows.get(emp.id)`, `:22-23`) when `leaveChoice(ctx.features, ctx.category, book.types).kind === "typed"`. The form builds its select from the same thing: `src/app/m/requests/new/page.tsx:39-41` uses the same `loadLeaveBook(db, tenant.id, [emp], today)` call and the same `leaveChoice` test, so the list and order match (`src/lib/leave.ts:171-179` types ordered by `sort, code`; `typesFor` `:135-138`). Each row has `LeaveCode` in its colour (`:86`), the type name (`:87`) and `n(r.available) available` only when `r.tracked` (`:88`, the same value as the form's option text `new/page.tsx:133`). It links to `/m/requests/new?type=leave&leaveType=${r.type.id}` (`:85`), `min-h-11` = 44 px.
- #2 met: `:95-100`. Plain leave, or typed with no rows, falls back to the plain `<Link href="/m/requests/new?type=leave">`, with no menu.
- #3 met: `new/page.tsx:43` `pickedType = leaveRows.find((r) => r.type.id === q("leaveType"))?.type.id`. `leaveRows` is empty unless typed (`:41`), so an unknown, foreign or stray id gives `undefined`. `:129` `defaultValue={pickedType}` then leaves the default as before (first option). It is an uncontrolled select, so the employee can still change it. The server still checks the submitted `leaveTypeId`.
- #4 met: only the two pages changed for REQ-027 (newest mtimes under `src/`). `src/app/m/requests/page.tsx`, `src/components/apply-leave.tsx`, `src/app/(hr)/**` and `src/app/actions/*` were not touched. No new dependency: `ChevronDown`/`ChevronRight` come from the existing `lucide-react`. `tsc` passes. `vitest` passes serially, and the only parallel failure is the timeout above.

**Observations (not criterion failures)**
- `m/leave/page.tsx:13`: the file comment still says asking for leave lives in the Requests tab. It is now slightly stale but harmless.
- `no-secrets-left.test.ts` timed out in 3 of 3 parallel runs here (it passed on re-run in the 2026-12-16 REQ-025/026 entry). It is no longer an occasional flake under load. It should get an explicit timeout under its own REQ.

**Status**: REQ-027 `verified`.

### 2026-12-16: change guard, REQ-028 and REQ-029 (P-018)

Scope: the REQ-028/029 hunks in `globals.css`, `lib/leave-colours.ts` (+ test), `components/leave-table.tsx`, `components/ui.tsx`, `components/requests.tsx`, `m/attendance/page.tsx`, `m/leave/page.tsx`. Older uncommitted hunks in these files (REQ-023 `.phone-app` CSS, REQ-025 "Apply comp-off" verb, `punch_fix`, REQ-026 calendar, REQ-027 menu, `back="/m"` removal, `whitespace-nowrap`, `hit`) were not judged. Docs (`PROMPTS.md` P-018, REQ-028/029 entries, REQ-026 history line) are pipeline support.

**Counts**: required 11, supporting 5, unrequested 0, conflicting 0, missing 0.
- REQ-028 required: `globals.css:43-52` `--color-*` aliases + `:93-102` tokens (#1; L 0.53-0.6 / soft 0.958-0.962, in line with the status tokens); `lib/leave-colours.ts:25-45` `leaveTone` PL/EL primary, CL teal, SL rose, CO progress, OD orange, others hashed into `EXTRA` [lime, sky, fuchsia, warning, info], grey only for "" (#2); `components/leave-table.tsx:2,7` import + re-export (#2); `ui.tsx:91` `STATUS_TONE.on_duty`, `:100` DOT, `:142,151` `orange` Tone/TONE, `requests.tsx:12` `KIND_META.on_duty` "orange" (#3); `m/attendance/page.tsx:12-13` `appliedTone = leaveTone(a.code).chip`, used by grid `:76` and legend `:95` (#4); `lib/leave-colours.test.ts` (#5).
- REQ-029 required: `m/leave/page.tsx:29` `coRow`, `:79` menu condition `|| coRow`, `:105-114` CO row (`LeaveCode "CO"`, "Comp-off", `coRow.available` available, `?type=comp_off`, `min-h-11`) (#1); `:30` `plainRow` + `:87-94` "Leave (no balance kept)" row, `:117-122` plain link fallback (#2); `:123-127` single full-width "Claim a comp-off", separate comp-off button gone (#3).
- Supporting: `m/leave/page.tsx:13,28` comments, `:31` `menuRow` class, `:95` `can.requests.leave ? askable : []` guard; `leave-table.tsx:6` comment.
- #4 (REQ-029): request form, `submitRequestAction`, Requests tab tiles, HR screens and schema not touched for REQ-029. `tsc`/`vitest` not run by the guard (left to Mode B).
- Collateral: every `leaveTone` caller still imports from `@/components/leave-table` (re-export), so HR `LeaveCode` chips pick up SL rose automatically. Not changed: `src/app/(hr)/page.tsx:87` HR dashboard "On-Duty" KPI still `tone="teal"`; not named in REQ-028 #3 but the REQ says OD orange "everywhere" (question for the user). "Claim a comp-off" is gated on `compOff` alone (as before), not on `can.requests.comp_off`; it is a different request kind, so this is correct.

**Verdict**: clean (one open question: the HR dashboard On-Duty KPI colour).

### 2026-12-16: req-verifier, Mode B (implementation check), P-018: REQ-028, REQ-029

**Checks**
- `docker exec roqit-hrms-app npx tsc --noEmit`: exit 0.
- `docker exec roqit-hrms-app npx vitest run --no-file-parallelism`: 18 files, 275/275 pass (incl. `src/lib/leave-colours.test.ts`, 2 tests). Parallel mode not used (known `no-secrets-left.test.ts` timeout flake, see the REQ-027 entry).
- Tailwind v4 output: compiled `src/app/globals.css` with `@tailwindcss/postcss` inside the container (base `/app`). Every new class is emitted from the `@theme inline` `--color-*` aliases: `bg-orange-soft`, `text-orange`, `bg-orange`, `ring-orange/20`, `bg-rose-soft`, `text-rose`, `bg-rose`, `ring-rose/20`, `bg-lime-soft`, `text-lime`, `ring-lime/20`, `bg-sky-soft`, `text-sky`, `ring-sky/20`, `bg-fuchsia-soft`, `text-fuchsia`, `ring-fuchsia/20`, plus `ring-status-{info,progress,warning}/20` (opacity via `color-mix(in oklab, var(--x) 20%, transparent)` with a plain `var(--x)` fallback). The single-word aliases (`--color-rose` etc.) sit beside Tailwind's default `--color-rose-500`-style scale without clashing.

**REQ-028**:
- #1 met: `src/app/globals.css:43-52` aliases, `:93-102` tokens. Solid L 0.53-0.6 / C 0.13-0.2 and soft L 0.958-0.962 / C 0.035-0.05, inside the range of the status tokens (`:79-90`). No dark-mode block exists, so none is needed.
- #2 met: `src/lib/leave-colours.ts:25-47` pure `leaveTone`: PL/EL `PRIMARY`, CL `TEAL`, SL `ROSE`, CO `PROGRESS`, OD `ORANGE` (`:28-38`); others `EXTRA[h % 5]` with `h` a 31-multiplier hash of the trimmed, upper-cased code (`:41-44`), `EXTRA` = lime, sky, fuchsia, warning, info (`:17-23`). Grey (`NEUTRAL`) only for the empty code (`:39`). Re-exported from `src/components/leave-table.tsx:2,7`; `LeaveCode` (`:10`) and the balance bar (`:56`) use it.
- #3 met: `src/components/ui.tsx:91` `STATUS_TONE.on_duty` and `:100` `DOT.on_duty` orange; `:142` `Tone` gains `orange`, `:151` `TONE.orange`; `src/components/requests.tsx:12` `KIND_META.on_duty` tone `orange`. `TONE` is the only `Record<Tone, ...>`; every other use indexes it (`TONE[tone]` in `ui.tsx:174,239`, `phone.tsx:37`, `requests.tsx:23,35`), so no exhaustive record misses `orange` (tsc confirms). `STATUS_TONE` callers (`(hr)/register/page.tsx:177`, `m/attendance/page.tsx:76`) only index it, so they pick up orange.
- #4 met: `src/app/m/attendance/page.tsx:13` `appliedTone = leaveTone(a.code).chip`, used for the grid (`:76`) and the legend (`:95`). OD days carry code "OD" (`src/lib/attendance.ts:393`), so OD is orange via `leaveTone`; untyped leave ("LV") gets a hashed extra colour, not grey.
- #5 met: `src/lib/leave-colours.test.ts:5-11` (five distinct chips; SL rose, OD orange, EL = PL) and `:12-17` (ML/LOP/BL/WFH stable across case, never `bg-muted`). tsc and vitest pass.

**REQ-029**:
- #1 met: `src/app/m/leave/page.tsx:29` `coRow = compOff && can.requests.comp_off`; `:79` menu shown when `(can.requests.leave && askable.length) || coRow`; last row `:105-114` `LeaveCode "CO"`, "Comp-off", `n(coRow.available) available`, `/m/requests/new?type=comp_off`, `menuRow` = `min-h-11` (`:31`).
- #2 met: `:30` `plainRow = can.requests.leave && !askable.length`, rendered first (`:87-94`, "Leave (no balance kept)", `?type=leave`), then CO. With neither types nor comp-off, `:117-122` keeps the plain "Ask for leave" link.
- #3 met: no "Apply comp-off" on `/m/leave` (grep: only the comment `:28`; the verb stays in `requests.tsx:10` for the Requests tab). "Claim a comp-off" `:123-127`, `w-full`, shown when `compOff` is set (same gate as before; it is a separate request kind).
- #4 met: `requests.tsx` changed only at `:12` (on-duty tone, REQ-028); no change to the request form, `submitRequestAction`, Requests tab tiles, HR screens or schema in this change set.

**Other checks**
- Old teal on-duty: no code depended on it besides the items above. One leftover: `src/app/(hr)/page.tsx:87` HR dashboard "On-Duty" KPI still `tone="teal"`. It is not one of the places REQ-028 #3 names, and the change guard already raised it, so it stays an open question for the user rather than a failure. Other `teal` uses (documents, managers KPI, me timeline) are not on-duty.
- The running dev server (`127.0.0.1:3100`) served CSS without `--orange` at check time (stale; the source on the bind mount is current and compiles correctly). The new colours will show only after the dev server picks the change up (save `globals.css` again or restart the container).

**Status**: REQ-028 `verified`, REQ-029 `verified`. Open question: should the HR dashboard On-Duty KPI (`src/app/(hr)/page.tsx:87`) be orange too?

### 2026-12-16: change guard, REQ-031 (P-020)

Scope: the REQ-031 hunks only: `lib/attendance.ts:425-460` (`TimelineStep`, `dayTimeline`, `punchesOnDay`), `lib/attendance.test.ts:2` import + `:107-140` `describe("dayTimeline (REQ-031)")`, `m/attendance/page.tsx` (imports `:5,6,10`, `SOURCE_NAME :15`, `:31-38`, grid `<Link>` `:88-101`, `#timeline` section `:121-194`). Older uncommitted hunks (REQ-022/023/025-030) not judged. Docs (`PROMPTS.md` P-020, REQ-031 entry) are pipeline support.

**Counts**: required 9, supporting 6, unrequested 1, conflicting 0, missing 0.
- Required: grid cell `<Link>` with `?month=&day=`, `scroll={false}`, `aria-current="date"`, `min-h-11`, selected `ring-2 ring-foreground/70`, today ring kept when not selected, tone/label untouched (`page.tsx:88-101`, #1); `dayTimeline` (`attendance.ts:436-452`, #2) + vitest (`attendance.test.ts:107-140`, #2); card header `dateLabel` + `StatusPill` / applied chip (`page.tsx:122-135`), applied Waiting/Approved line (`:136-141`), timeline dots/time/In-Out/source/gap (`:142-163`), "At work now" (`:164-169`), summary Worked/Late/Left early (`:174-184`), "Day details" for days up to today (`:185-190`), "No check-ins" / "No check-ins yet" (`:172`) (#3); one `punchesOnDay` query only for `selected <= today` (`attendance.ts:454-460`, `page.tsx:34`, #4).
- Supporting: `TimelineStep` (`attendance.ts:426-433`); test import `dayTimeline` (`attendance.test.ts:2`); page imports `StatusPill`, `dayTimeline`, `punchesOnDay`, `dateLabel`, `isDate` (`page.tsx:5,6,10`); `SOURCE_NAME` (`:15`); `selected/steps/sel/selApplied/lastStep/atWork` (`:31-38`); `#timeline` hash on the cell href + `scroll-mt-4` (`:90`, `:122`) so the card comes into view (goes slightly beyond the literal href in #1).
- Unrequested: `page.tsx:192-194` hint "Tap a day to see its check-ins." shown when no day is selected (past/future month with no `?day=`). Not in any criterion (question for the user). Minor extra: `dayName(selected)` beside the date in the card header (`:127`).
- #5: days list, day page, HR screens, schema and `loadSheet` untouched by REQ-031; no new dependency. `tsc`/`vitest` could not run on the host (no `node_modules`), left to Mode B.
- Collateral: `dayTimeline`, `punchesOnDay`, `TimelineStep` are new names used only by `m/attendance/page.tsx` and the test; nothing renamed. `findLast` needs `es2023` lib, which `tsconfig.json` has.

**Verdict**: not clean, only because of the one unrequested hint line (`page.tsx:192-194`); clean if the user keeps it.

### 2026-12-16: req-verifier, Mode B (implementation check), P-020: REQ-031

**Checks run** (container `roqit-hrms-app` after the production rebuild reported "Ready"; the container has the new code): `docker exec roqit-hrms-app npx tsc --noEmit` exit 0; `docker exec roqit-hrms-app npx vitest run --no-file-parallelism` 18 files, 277 tests passed, exit 0 (`-t dayTimeline`: 2 passed).

**REQ-031**:
- #1 met: `src/app/m/attendance/page.tsx:88-101` every cell is a `<Link>` to `/m/attendance?month=${month}&day=${d}#timeline` with `scroll={false}` (the `#timeline` hash is an addition), `min-h-11` (44 px), `aria-current="date"` only on the selected day (`:92`), selected `ring-2 ring-foreground/70 ring-offset-1` and today's `ring-primary` only when today is not selected (`:96`). Tone/label/dashed-outline logic (`:85-86`, `:95`) unchanged. Default day (`:33`): a valid `?day=` in the shown month, else today when today is in the month, else none (the hint at `:193`).
- #2 met: `src/lib/attendance.ts:436-451` sorts, labels with `labelPunches` (`src/lib/rules.ts:109-123`, same duplicate window as `dedupePunches`, compared against the last kept punch), returns `{time, label, source}`; a null label returns early with no gap and does not move `prev`, so a double read does not break the chain; Out after In → `worked`, In after Out → `break`. Tests `attendance.test.ts:107-135` cover unsorted input, sources, and a double read between In and Out (180 worked, 45 break).
- #3 met: `#timeline` card `page.tsx:122-191`, placed after the grid and legend and before the totals card in the left column (so under the calendar at every width). Header: `dateLabel` + `dayName` (`:127`), `StatusPill` for a non-blank cell, else the applied chip (`:130-134`); applied name with Waiting/Approved (`:136-141`). Timeline `<ol>` `ml-1.5 border-l-2` with each dot `size-3 -ml-[7px] ring-2 ring-card`: the dot centre (−1 px) sits on the 2 px line centre (−1 px), so the dots are on the line; filled `bg-status-success` for In, `bg-status-neutral` for Out, hollow `border-2 … bg-card` + "Double read, not counted" for null (`:152-159`); source names `:15`/`:160`; gap line "Worked/Break" + `duration` above the punch it ends (`:146-150`). "At work now" (`:164-169`) only when `selected === today` and the last counted step (`findLast` with a label, so trailing double reads are skipped) is In (`:37-38`). Summary Worked/Late/Left early when non-zero (`:174-184`). Empty: "No check-ins yet." for today/future, else "No check-ins." (`:172`). "Day details" → `/m/attendance/day?d=` only for `selected <= today` (`:185-190`).
- #4 met: `punchesOnDay` (`attendance.ts:454-460`) is one query (tenant, employee, not voided, IST day bounds); called only when `selected <= today` (`page.tsx:34`), so future days make no punch query. `loadSheet` call unchanged (`:27`).
- #5 met: the days list (`:221-283`), day page, HR screens and schema not touched by this change; no new dependency; `tsc` and `vitest` pass.

**Notes (not failures)**: with `scroll={false}` Next.js likely skips the `#timeline` hash scroll too, so the hash is mostly harmless decoration; the card already sits right under the grid. The "Tap a day to see its check-ins." hint (`:193`) is still the change guard's open question for the user.

**Status**: REQ-031 `verified`.

### 2026-12-16: main session, REQ-032 (P-021)

The change is one class on `src/app/m/team/page.tsx:77`, which is the whole REQ (change-guard: required, nothing else touched). `tsc` passes. After the rebuild the served CSS has `.has-\[details\[open\]\]\:z-20:has(:is(details[open])){z-index:20}`. **Status:** REQ-032 is `verified`. It has not been checked by hand in a browser.

### 2026-12-16: change guard, REQ-033 (P-022)

Scope: the REQ-033 hunks in `CheckInButton` (`src/components/client.tsx`), plus the P-022 and REQ-033 doc entries. The older uncommitted work in `client.tsx` (the `action` prop, `WORDING`, `useRef`/`usePathname`/`useSearchParams` and the back button) belongs to earlier REQs and was not judged here.

| file:line | class | REQ / criterion | note |
|---|---|---|---|
| `src/components/client.tsx:36` | supporting | REQ-033 #1 | `const router = useRouter();`. `useRouter` was already imported (`:4`) for the back button, so there is no new import. |
| `src/components/client.tsx:51-53` | required | REQ-033 #1, #3 | `if (r.ok) router.refresh();` replaces `setTimeout(() => window.location.reload(), 1200)`. The two-line comment explains why. |
| `src/components/client.tsx:63-64` | required | REQ-033 #2 | `maximumAge: 10_000` (was `0`). `enableHighAccuracy: true` and `timeout: 15000` are unchanged. One comment line. |
| `docs/requirements/PROMPTS.md` P-022, `REQUIREMENTS.md` REQ-033 | supporting | pipeline | Prompt log and requirement. |

Counts: required 2, supporting 2, unrequested 0, conflicting 0, missing 0. Criterion #4: `phonePunchAction` and `src/lib/phone.ts` were last written at 12:39 to 12:57, before REQ-033 (15:04), and their diffs belong to REQ-019. The schema and HR web are not touched. **Collateral damage:** none. A grep of `src` finds no other `location.reload` and no code that relied on the reload. `CheckInButton` has one caller (`src/app/m/page.tsx:151`). **Verdict: clean.**

### 2026-12-16: req-verifier, Mode B (implementation check), P-022: REQ-033

1. **Met.** `client.tsx:53` calls `router.refresh()` straight after `setResult(r)`, with no timer. No `window.location.reload` is left in `src`. `/m` is dynamic: it reads the session cookie through `requireEmployee`. `phonePunchAction` (`src/app/actions/phone.ts:12-17`) does not call `revalidatePath` or `redirect`, so `router.refresh()` is what fetches the new RSC payload. The App Router merges that payload into the tree and keeps client state. `CheckInButton` stays mounted at the same position (`m/page.tsx:150-151`, where `can.checkin` does not change), so `result` and the success message survive. The wrapper's `rise` animation does not replay. `label` is recomputed on the server from `tl.length % 2` (`m/page.tsx:151`), so it flips between Check in and Check out. There is no `template.tsx` under `src/app/m` that would force a remount.
2. **Met.** `client.tsx:64` has `{ enableHighAccuracy: true, timeout: 15000, maximumAge: 10_000 }`. The accuracy and geofence checks in `phonePunch` (`src/lib/phone.ts:45` onwards) are unchanged.
3. **Met.** On `r.ok === false` only `setResult(r)` runs (`:50`), so there is no refresh. The geolocation error path (`:56-62`) is unchanged, apart from the earlier `WORDING` refactor.
4. **Met.** Only `CheckInButton` changed. `tsc --noEmit` passed with exit 0. `vitest run --no-file-parallelism` passed 18 files and 277 tests. Both ran in `roqit-hrms-app`, and I confirmed the container's `/app/src/components/client.tsx` holds the new code.

**WorkTimer after a refresh** (`client.tsx`, `useState(now)`): the stale initial `t` is harmless.
- **Check-in:** `running` goes from false to true, so the effect at `[running]` runs `setT(Date.now())` and starts the 1 s interval.
- **First render before the effect:** `openMs = max(0, staleT - openSince)`, which is 0, so for one frame the timer shows only `closedMin`. It never shows a wrong larger value.
- **Check-out:** `running` goes to false, the interval is cleared, and `openMs` is 0. The worked time comes from the server's new `closedMin`.

`running` cannot stay true while `openSince` changes, because each punch flips parity. `TodayCard` (a client component) gets new `data` props and re-renders the chips, In/Out and counts in place. The progress ring animates through its `stroke-dashoffset` transition instead of jumping.

**Minor notes, not blocking:**
- `router.refresh()` is called after an `await` inside the async transition, so React 19 schedules it as its own transition. React currently batches transitions together, so the button is expected to stay on "Saving…" until the refreshed page commits. If there is a gap, the old label would show for a few frames. Check this in a browser.
- A fix up to 10 s old could be one taken just outside the geofence. The server still checks it, so the worst case is a rejection and a retry.

Not checked by hand in a browser.

**Status:** REQ-033 is `verified`.

### 2026-12-16: main session, P-023

The change guard's open items for REQ-031 are settled by the user (kept). REQ-028 #3 now includes the HR home On-Duty KPI. The change is one attribute at `src/app/(hr)/page.tsx:87`, and `tsc` passes. REQ-028 and REQ-031 stay `verified`.

### 2026-12-16: change guard, REQ-034 (P-024)

Scope: the REQ-034 hunks only (older uncommitted work in the same files is not judged). Counts: 3 required, 3 supporting, 0 unrequested, 0 conflicting, 0 missing.

- `src/lib/rules.ts:136-147`: `nextPunchAt` and its doc comment. **Required**, #1.
- `src/lib/phone.ts:7`: the import of `dedupePunches`, `DUPLICATE_WINDOW_MINUTES` and `nextPunchAt`. **Supporting.**
- `src/lib/phone.ts:60-69`: the `kept`/`wait` refusal before the insert. **Required**, #2.
- `src/lib/phone.ts:80`: the `what` line now uses `kept.length`. **Required**, #3.
- `src/lib/rules.test.ts:4`: the `nextPunchAt` import. **Supporting** (cosmetic: it is out of alphabetical order).
- `src/lib/rules.test.ts:220-234`: the `nextPunchAt (REQ-034)` describe. **Required**, #1 (tests).
- `PROMPTS.md` P-024 and `REQUIREMENTS.md` REQ-034. **Supporting.**

Every criterion has a hunk. #4 is met by what is absent: no change to `labelPunches`/`dedupePunches`, `todaySummary`, iclock or the HR manual punches, and no delete. The only caller of `phonePunch` is `phonePunchAction` (`src/app/actions/phone.ts:16`, source `"phone"`). Nothing passes `"web"` today, so no other caller is affected. **Verdict:** clean.

### 2026-12-16: req-verifier, Mode B, REQ-034

**Criteria**
1. **Met.** `nextPunchAt` (`src/lib/rules.ts:141-147`) measures from `dedupePunches(...).at(-1)`, returns `null` when `now >= last + 2 min`, and otherwise returns the time rounded up to the minute. Tests (`src/lib/rules.test.ts:220-234`) cover:
   - no punches yet;
   - exactly 2 minutes (15:11:09 → 15:13:09 counts, the same `<` boundary as `dedupePunches`);
   - rounding up (15:14) and an exact minute (15:13);
   - measuring from the counted punch, not from the double read.
2. **Met.** `src/lib/phone.ts:59-69` runs after the fence (48-55) and month (56-58) checks. It returns `ok: false` with "You checked in|out at HH:MM. Punches within 2 minutes count as one, so try again at HH:MM." and returns before the insert at line 70.
3. **Met.** `src/lib/phone.ts:80`: when `kept.length` is even the punch is "Checked in", the same parity as `labelPunches` (`rules.ts:109`), `todaySummary` (`today.ts:60`) and the `/m` button (`m/page.tsx:151`). The refusal wording (odd → "checked in") matches the label of the last counted punch.
4. **Met.** No change to the double-read rule, the display, iclock or the HR manual punches. No delete.

**Edge cases checked**
- `todaysPunches` is `orderBy(asc(at))`, and `dedupePunches` sorts again anyway.
- The first punch of the day gives `null`, so the punch is saved as "Checked in".
- `hhmm` is IST. IST is +5:30, a whole number of minutes, so rounding up in UTC is also rounding up in IST.
- The shown "try again at" time is rounded up, so it never comes early. A tap between the exact time and the rounded time also counts.
- `nextPunchAt` dedupes the already-deduped `kept` again. This is harmless because the dedupe is idempotent.

**Minor notes, not blocking**
- `todaysPunches` returns all of today, including punches later than `now`. If HR adds a manual punch for later today, a phone tap within 2 minutes before it would be refused with a future time. This was already possible in the old parity logic and is rare.
- Two taps at the same moment could both pass the check (no lock). The second one is then a double read and is ignored on display, as before.

**Checks** (container `roqit-hrms-app`, after "Ready"):
- `npx tsc --noEmit`: exit 0.
- `npx vitest run --no-file-parallelism`: 18 files, 280 tests passed.

Not checked by hand in a browser.

**Status:** REQ-034 is `verified`.
