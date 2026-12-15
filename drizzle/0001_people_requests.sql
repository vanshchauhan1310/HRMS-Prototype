ALTER TYPE "public"."entry_type" ADD VALUE 'regularise';--> statement-breakpoint
ALTER TYPE "public"."entry_type" ADD VALUE 'comp_off_claim';--> statement-breakpoint
ALTER TABLE "attendance_days" ADD COLUMN "regularised" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "employees" ADD COLUMN "manager_id" uuid;--> statement-breakpoint
ALTER TABLE "entries" ADD COLUMN "decided_by_employee_id" uuid;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_manager_id_employees_id_fk" FOREIGN KEY ("manager_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entries" ADD CONSTRAINT "entries_decided_by_employee_id_employees_id_fk" FOREIGN KEY ("decided_by_employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "employees_tenant_manager" ON "employees" USING btree ("tenant_id","manager_id");