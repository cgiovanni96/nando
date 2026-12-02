ALTER TABLE "task" ADD COLUMN "series_id" uuid;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "recurrence_rule" text;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "ended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "task_occurrence" ADD COLUMN "recurrence_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "task_occurrence" ADD COLUMN "is_exception" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- NAS-163: ogni task esistente è l'unico membro della propria serie, quindi
-- vale il suo id. La colonna nasce nullable e diventa NOT NULL dopo il backfill.
UPDATE "task" SET "series_id" = "id" WHERE "series_id" IS NULL;--> statement-breakpoint
ALTER TABLE "task" ALTER COLUMN "series_id" SET NOT NULL;--> statement-breakpoint
CREATE INDEX "task_series_id_idx" ON "task" USING btree ("series_id");--> statement-breakpoint
CREATE UNIQUE INDEX "task_occurrence_task_recurrence_idx" ON "task_occurrence" USING btree ("task_id","recurrence_at");
