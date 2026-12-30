CREATE TABLE `guild_configs` (
	`guild_id` text PRIMARY KEY NOT NULL,
	`staff_role_id` text NOT NULL,
	`category_id` text,
	`log_channel_id` text,
	`max_open_per_user` integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `guild_counters` (
	`guild_id` text PRIMARY KEY NOT NULL,
	`value` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `tickets` (
	`id` text PRIMARY KEY NOT NULL,
	`guild_id` text NOT NULL,
	`channel_id` text NOT NULL,
	`message_id` text,
	`owner_id` text NOT NULL,
	`opened_by_id` text,
	`number` integer NOT NULL,
	`subject` text NOT NULL,
	`details` text NOT NULL,
	`status` text NOT NULL,
	`claimed_by` text,
	`created_at` text NOT NULL,
	`closed_at` text,
	`closed_by` text,
	`close_reason` text,
	`source` text DEFAULT 'discord' NOT NULL,
	`external_id` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tickets_channel_id_idx` ON `tickets` (`channel_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `tickets_guild_number_idx` ON `tickets` (`guild_id`,`number`);--> statement-breakpoint
CREATE UNIQUE INDEX `tickets_guild_external_id_idx` ON `tickets` (`guild_id`,`external_id`);--> statement-breakpoint
CREATE INDEX `tickets_guild_status_idx` ON `tickets` (`guild_id`,`status`);--> statement-breakpoint
CREATE INDEX `tickets_guild_owner_status_idx` ON `tickets` (`guild_id`,`owner_id`,`status`);