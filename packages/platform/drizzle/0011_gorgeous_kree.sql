ALTER TABLE "task" ADD COLUMN "anchor_all_day" boolean;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "anchor_start_date" date;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "anchor_end_date" date;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "anchor_start_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "anchor_end_at" timestamp with time zone;--> statement-breakpoint
-- NAS-165: l'ancora di ogni serie esistente è la sua prima occorrenza per
-- recurrence_at, la stessa che il materializer usava prima di questa colonna.
UPDATE "task" AS t
SET
  "anchor_all_day" = o."all_day",
  "anchor_start_date" = o."start_date",
  "anchor_end_date" = o."end_date",
  "anchor_start_at" = o."start_at",
  "anchor_end_at" = o."end_at"
FROM (
  SELECT DISTINCT ON ("task_id") "task_id", "all_day", "start_date", "end_date", "start_at", "end_at"
  FROM "task_occurrence"
  WHERE "recurrence_at" IS NOT NULL
  ORDER BY "task_id", "recurrence_at", "id"
) AS o
WHERE o."task_id" = t."id" AND t."recurrence_rule" IS NOT NULL;
