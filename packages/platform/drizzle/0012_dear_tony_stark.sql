ALTER TABLE "scheduled_notification" ADD COLUMN "resolves_thread_key" text;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "reminder_mode" text DEFAULT 'default' NOT NULL;--> statement-breakpoint
ALTER TABLE "task" ADD COLUMN "reminder_offset_minutes" integer;--> statement-breakpoint
ALTER TABLE "task" ADD CONSTRAINT "task_reminder_check" CHECK (("task"."reminder_mode" in ('default', 'none') and "task"."reminder_offset_minutes" is null)
        or ("task"."reminder_mode" = 'custom' and "task"."reminder_offset_minutes" between 0 and 10080));