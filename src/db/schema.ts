// ROQIT HRMS tables. Every tenant table carries tenant_id: one client = one tenant.
// Feature switches work like ROQIT's: an `entitlements` row per tenant and key, else the key's default
// (src/lib/features.ts).
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  pgTable,
  pgEnum,
  uuid,
  text,
  integer,
  boolean,
  doublePrecision,
  date,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
  primaryKey,
} from "drizzle-orm/pg-core";

export const hrRole = pgEnum("hr_role", ["hr_admin", "unit_hr"]);
/**
 * leave, comp_off (a day off against the comp-off balance) and on_duty decide a day's status.
 * regularise marks a short day or a missed punch-out as a full present day.
 * comp_off_claim earns one comp-off day for working on a weekly off or holiday; it doesn't change that day.
 */
export const entryType = pgEnum("entry_type", ["leave", "comp_off", "on_duty", "regularise", "comp_off_claim", "punch_fix"]);
export const entryStatus = pgEnum("entry_status", ["pending", "approved", "rejected", "cancelled"]);
export const punchSource = pgEnum("punch_source", ["device", "phone", "manual", "web"]);
export const monthStatus = pgEnum("month_status", ["open", "verified", "locked"]);
export const dayStatus = pgEnum("day_status", ["present", "absent", "leave", "comp_off", "on_duty", "off"]);
export const unitKind = pgEnum("unit_kind", ["factory", "remote"]);
export const tenantStatus = pgEnum("tenant_status", ["active", "suspended"]);
export const leaveAccrual = pgEnum("leave_accrual", ["yearly", "monthly"]);

const id = () => uuid("id").primaryKey().defaultRandom();
const tenantId = () => uuid("tenant_id").notNull().references(() => tenants.id);
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const tenants = pgTable("tenants", {
  id: id(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  status: tenantStatus("status").notNull().default("active"),
  /** Rules the tenant's HR Admin can change (src/lib/tenant-settings.ts) */
  settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
});

/** Same shape as ROQIT's entitlements: no row = the key's default. */
export const entitlements = pgTable(
  "entitlements",
  {
    id: id(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    /** platform admin or HR user id */
    grantedBy: uuid("granted_by"),
    grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("entitlements_tenant_key").on(t.tenantId, t.key)],
);

/** ROQIT staff: create tenants and set their switches. Not tied to a tenant. */
export const platformAdmins = pgTable("platform_admins", {
  id: id(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

export const units = pgTable(
  "units",
  {
    id: id(),
    tenantId: tenantId(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    location: text("location").notNull().default(""),
    kind: unitKind("kind").notNull().default("factory"),
    lat: doublePrecision("lat"),
    lng: doublePrecision("lng"),
    radiusM: integer("radius_m").notNull().default(200),
    /** 0 = Sunday … 6 = Saturday */
    weeklyOff: integer("weekly_off").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("units_tenant_code").on(t.tenantId, t.code)],
);

export const shifts = pgTable("shifts", {
  id: id(),
  tenantId: tenantId(),
  unitId: uuid("unit_id").notNull().references(() => units.id),
  name: text("name").notNull(),
  /** Minutes after midnight, India time */
  startMin: integer("start_min").notNull(),
  endMin: integer("end_min").notNull(),
});

export const holidays = pgTable(
  "holidays",
  {
    id: id(),
    tenantId: tenantId(),
    /** null = every unit */
    unitId: uuid("unit_id").references(() => units.id),
    date: date("date").notNull(),
    name: text("name").notNull(),
  },
  (t) => [index("holidays_tenant_date").on(t.tenantId, t.date)],
);

/** Employee categories, per tenant. What a category may see is set here (req 3: access by category). */
export const categories = pgTable(
  "categories",
  {
    id: id(),
    tenantId: tenantId(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    /** Earns overtime (needs the overtime switch) */
    earnsOt: boolean("earns_ot").notNull().default(false),
    /** Gets payslips (needs the payslips switch) */
    payslips: boolean("payslips").notNull().default(false),
    /** Sees own documents on the phone (needs documents.employee-view) */
    documents: boolean("documents").notNull().default(false),
    /** Has leave balances (needs the leave switch) */
    leave: boolean("leave").notNull().default(false),
    sort: integer("sort").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("categories_tenant_code").on(t.tenantId, t.code)],
);

export const employees = pgTable(
  "employees",
  {
    id: id(),
    tenantId: tenantId(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    department: text("department").notNull().default(""),
    designation: text("designation").notNull().default(""),
    unitId: uuid("unit_id").notNull().references(() => units.id),
    shiftId: uuid("shift_id").references(() => shifts.id),
    mobile: text("mobile").notNull().default(""),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => categories.id),
    joiningDate: date("joining_date"),
    active: boolean("active").notNull().default(true),
    phoneCheckin: boolean("phone_checkin").notNull().default(false),
    /** Reporting manager: another employee of the same tenant (managers switch). Phone requests go to them first. */
    managerId: uuid("manager_id").references((): AnyPgColumn => employees.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("employees_tenant_code").on(t.tenantId, t.code),
    index("employees_tenant_unit").on(t.tenantId, t.unitId),
    index("employees_tenant_manager").on(t.tenantId, t.managerId),
  ],
);

export const users = pgTable(
  "users",
  {
    id: id(),
    tenantId: tenantId(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    role: hrRole("role").notNull(),
    /** Required for unit_hr; null for hr_admin */
    unitId: uuid("unit_id").references(() => units.id),
    /** For SMS sign-in codes, normalised (+91…); '' when none */
    mobile: text("mobile").notNull().default(""),
    /** The HR user's own employee record (REQ-010): no deciding or editing their own record. Their own leave and check-in are on `/m`. */
    employeeId: uuid("employee_id").references(() => employees.id),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("users_tenant_email").on(t.tenantId, t.email),
    uniqueIndex("users_tenant_employee").on(t.tenantId, t.employeeId).where(sql`${t.employeeId} is not null`),
  ],
);

/** Face devices. The serial is unique across tenants: a device's push names only its serial. */
export const devices = pgTable(
  "devices",
  {
    id: id(),
    tenantId: tenantId(),
    unitId: uuid("unit_id")
      .notNull()
      .references(() => units.id),
    serial: text("serial").notNull(),
    name: text("name").notNull().default(""),
    active: boolean("active").notNull().default(true),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("devices_serial").on(t.serial)],
);

/** What devices sent: kept for HR to see rejected punches and unknown devices. */
export const deviceEvents = pgTable(
  "device_events",
  {
    id: id(),
    /** null for an unknown serial */
    tenantId: uuid("tenant_id").references(() => tenants.id),
    serial: text("serial").notNull(),
    at: createdAt(),
    /** handshake | punches | rejected | unknown-device | switched-off */
    kind: text("kind").notNull(),
    detail: text("detail").notNull().default(""),
    accepted: integer("accepted").notNull().default(0),
    rejected: integer("rejected").notNull().default(0),
  },
  (t) => [index("device_events_tenant_at").on(t.tenantId, t.at)],
);

export const punches = pgTable(
  "punches",
  {
    id: id(),
    tenantId: tenantId(),
    employeeId: uuid("employee_id").notNull().references(() => employees.id),
    at: timestamp("at", { withTimezone: true }).notNull(),
    source: punchSource("source").notNull(),
    deviceSerial: text("device_serial"),
    lat: doublePrecision("lat"),
    lng: doublePrecision("lng"),
    accuracyM: doublePrecision("accuracy_m"),
    /** Why HR added it (manual punches) */
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidedBy: uuid("voided_by").references(() => users.id),
    voidReason: text("void_reason"),
    createdAt: createdAt(),
  },
  (t) => [
    index("punches_tenant_employee_at").on(t.tenantId, t.employeeId, t.at),
    // A device sends the same log again after a dropped connection: keep one copy.
    uniqueIndex("punches_device_once").on(t.employeeId, t.at, t.deviceSerial).where(sql`${t.deviceSerial} is not null`),
  ],
);

/** Leave types (PL, CL, SL …), per tenant. */
export const leaveTypes = pgTable(
  "leave_types",
  {
    id: id(),
    tenantId: tenantId(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    paid: boolean("paid").notNull().default(true),
    /** Days a year. 0 = no balance kept (e.g. leave without pay). */
    daysPerYear: doublePrecision("days_per_year").notNull().default(0),
    accrual: leaveAccrual("accrual").notNull().default("yearly"),
    /** Unused days carried into the next leave year, at most this many. 0 = none. */
    carryForwardMax: doublePrecision("carry_forward_max").notNull().default(0),
    /** Categories that get this type. Empty = every category with leave on. */
    categoryIds: uuid("category_ids").array().notNull().default(sql`'{}'::uuid[]`),
    active: boolean("active").notNull().default(true),
    sort: integer("sort").notNull().default(0),
  },
  (t) => [uniqueIndex("leave_types_tenant_code").on(t.tenantId, t.code)],
);

/** Opening balance of a leave year, set by HR (e.g. when moving from Pagar Book). Overrides the carry-forward. */
export const leaveOpenings = pgTable(
  "leave_openings",
  {
    id: id(),
    tenantId: tenantId(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id),
    leaveTypeId: uuid("leave_type_id")
      .notNull()
      .references(() => leaveTypes.id),
    /** The calendar year the leave year starts in */
    year: integer("year").notNull(),
    days: doublePrecision("days").notNull(),
    setBy: uuid("set_by").references(() => users.id),
    setAt: timestamp("set_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("leave_openings_once").on(t.employeeId, t.leaveTypeId, t.year)],
);

/**
 * Leave, Comp-Off, On-Duty, regularisations and comp-off claims. HR entries are approved at once.
 * Phone requests wait: for the employee's reporting manager (managers switch), else for HR. HR can decide any of them.
 */
export const entries = pgTable(
  "entries",
  {
    id: id(),
    tenantId: tenantId(),
    employeeId: uuid("employee_id").notNull().references(() => employees.id),
    type: entryType("type").notNull(),
    /** Only for type = leave, when the leave switch is on */
    leaveTypeId: uuid("leave_type_id").references(() => leaveTypes.id),
    fromDate: date("from_date").notNull(),
    toDate: date("to_date").notNull(),
    note: text("note").notNull().default(""),
    status: entryStatus("status").notNull().default("approved"),
    /** hr | employee */
    source: text("source").notNull().default("hr"),
    createdBy: uuid("created_by").references(() => users.id),
    /** HR user who decided */
    decidedBy: uuid("decided_by").references(() => users.id),
    /** Reporting manager who decided (from the phone) */
    decidedByEmployeeId: uuid("decided_by_employee_id").references(() => employees.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    /** The real time of a forgotten punch (type = punch_fix only, REQ-019); the punch is added on approval */
    punchAt: timestamp("punch_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("entries_tenant_employee").on(t.tenantId, t.employeeId, t.fromDate)],
);

export const monthLocks = pgTable(
  "month_locks",
  {
    id: id(),
    tenantId: tenantId(),
    unitId: uuid("unit_id").notNull().references(() => units.id),
    /** YYYY-MM */
    month: text("month").notNull(),
    status: monthStatus("status").notNull().default("open"),
    verifiedBy: uuid("verified_by").references(() => users.id),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    lockedBy: uuid("locked_by").references(() => users.id),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("month_locks_tenant_unit_month").on(t.tenantId, t.unitId, t.month)],
);

/** Frozen copy of a locked month. Live months are computed from punches and entries. */
export const attendanceDays = pgTable(
  "attendance_days",
  {
    tenantId: tenantId(),
    employeeId: uuid("employee_id").notNull().references(() => employees.id),
    date: date("date").notNull(),
    unitId: uuid("unit_id").notNull().references(() => units.id),
    status: dayStatus("status").notNull(),
    /** PL, CL … for a leave day */
    leaveCode: text("leave_code"),
    inAt: timestamp("in_at", { withTimezone: true }),
    outAt: timestamp("out_at", { withTimezone: true }),
    workedMin: integer("worked_min").notNull().default(0),
    otMin: integer("ot_min").notNull().default(0),
    missingPunch: boolean("missing_punch").notNull().default(false),
    /** A short day or missed punch-out regularised: present, worked = the shift */
    regularised: boolean("regularised").notNull().default(false),
    offReason: text("off_reason"),
    /** Minutes late / left early against the shift when locked (null = not measured, or locked before 0007) */
    lateMin: integer("late_min"),
    earlyMin: integer("early_min"),
  },
  (t) => [primaryKey({ columns: [t.employeeId, t.date] }), index("attendance_days_tenant_unit").on(t.tenantId, t.unitId, t.date)],
);

export const documentTypes = pgTable(
  "document_types",
  {
    id: id(),
    tenantId: tenantId(),
    name: text("name").notNull(),
    /** Employees may see documents of this type on the phone */
    employeeVisible: boolean("employee_visible").notNull().default(true),
    sort: integer("sort").notNull().default(0),
    active: boolean("active").notNull().default(true),
  },
  (t) => [uniqueIndex("document_types_tenant_name").on(t.tenantId, t.name)],
);

/** Employee documents. Replacing one keeps the old file: the new row points at it. */
export const documents = pgTable(
  "documents",
  {
    id: id(),
    tenantId: tenantId(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id),
    typeId: uuid("type_id")
      .notNull()
      .references(() => documentTypes.id),
    title: text("title").notNull().default(""),
    fileName: text("file_name").notNull(),
    mime: text("mime").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    storageKey: text("storage_key").notNull(),
    /** The document this one replaced */
    replacesId: uuid("replaces_id"),
    /** Set when a newer version arrives */
    replacedAt: timestamp("replaced_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    deleteReason: text("delete_reason"),
    uploadedBy: uuid("uploaded_by").references(() => users.id),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("documents_tenant_employee").on(t.tenantId, t.employeeId)],
);

/** Payslip PDFs from Pagar Book or the accountant. A new upload for the same month replaces the old one. */
export const payslips = pgTable(
  "payslips",
  {
    id: id(),
    tenantId: tenantId(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id),
    /** YYYY-MM */
    month: text("month").notNull(),
    fileName: text("file_name").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    storageKey: text("storage_key").notNull(),
    replacedAt: timestamp("replaced_at", { withTimezone: true }),
    uploadedBy: uuid("uploaded_by").references(() => users.id),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("payslips_tenant_employee").on(t.tenantId, t.employeeId, t.month)],
);

export const auditLog = pgTable(
  "audit_log",
  {
    id: id(),
    tenantId: tenantId(),
    at: createdAt(),
    actorKind: text("actor_kind").notNull(), // user | employee | platform | device | system
    actorId: uuid("actor_id"),
    actorName: text("actor_name").notNull().default(""),
    action: text("action").notNull(),
    entity: text("entity").notNull(),
    entityId: text("entity_id"),
    employeeId: uuid("employee_id"),
    /** The attendance day it touches, if any */
    date: date("date"),
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
    reason: text("reason"),
  },
  (t) => [index("audit_tenant_employee").on(t.tenantId, t.employeeId, t.at)],
);

export const ssoNonces = pgTable("sso_nonces", {
  nonce: text("nonce").primaryKey(),
  usedAt: timestamp("used_at", { withTimezone: true }).notNull().defaultNow(),
});

export const otpAudience = pgEnum("otp_audience", ["hr", "emp", "platform"]);
export const otpChannel = pgEnum("otp_channel", ["email", "sms"]);

/** One-time sign-in codes (src/lib/ops-otp.ts). Only the HMAC of the code is stored, never the code. */
export const otpCodes = pgTable(
  "otp_codes",
  {
    id: id(),
    /** Null only for the platform console */
    tenantId: uuid("tenant_id").references(() => tenants.id),
    audience: otpAudience("audience").notNull(),
    /** Normalised email or mobile, as entered */
    identifier: text("identifier").notNull(),
    channel: otpChannel("channel").notNull(),
    /** The user, employee or platform admin it signs in; null when no account matched */
    subjectId: uuid("subject_id"),
    codeHash: text("code_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    attempts: integer("attempts").notNull().default(0),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("otp_codes_lookup").on(t.audience, t.tenantId, t.identifier, t.createdAt)],
);

/** What ROQIT platform staff do that belongs to no tenant (REQ-004: console sign-ins). Tenant actions stay in audit_log. */
export const platformAudit = pgTable(
  "platform_audit",
  {
    id: id(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    /** The platform admin; null if not known */
    actorId: uuid("actor_id"),
    actorName: text("actor_name").notNull().default(""),
    action: text("action").notNull(),
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [index("platform_audit_at").on(t.at)],
);

export type Tenant = typeof tenants.$inferSelect;
export type Unit = typeof units.$inferSelect;
export type Shift = typeof shifts.$inferSelect;
export type Category = typeof categories.$inferSelect;
export type Employee = typeof employees.$inferSelect;
export type User = typeof users.$inferSelect;
export type Punch = typeof punches.$inferSelect;
export type Entry = typeof entries.$inferSelect;
export type LeaveType = typeof leaveTypes.$inferSelect;
export type MonthLock = typeof monthLocks.$inferSelect;
export type Device = typeof devices.$inferSelect;
export type DocumentType = typeof documentTypes.$inferSelect;
export type Document = typeof documents.$inferSelect;
export type Payslip = typeof payslips.$inferSelect;
export type PlatformAdmin = typeof platformAdmins.$inferSelect;
export type EntryType = (typeof entryType.enumValues)[number];
export type EntryStatus = (typeof entryStatus.enumValues)[number];
export type HrRole = (typeof hrRole.enumValues)[number];
export type DayStatus = (typeof dayStatus.enumValues)[number];
