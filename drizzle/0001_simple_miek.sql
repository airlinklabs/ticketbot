ALTER TABLE `tickets` ADD `type` text DEFAULT 'regular' NOT NULL;--> statement-breakpoint
ALTER TABLE `tickets` ADD `metadata` text;