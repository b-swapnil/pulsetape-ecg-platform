PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_recorded_samples` (
	`id` text PRIMARY KEY NOT NULL,
	`createdAt` integer NOT NULL,
	`modifiedAt` integer,
	`remote_copy_id` text,
	`sync_up_to_date` integer DEFAULT false,
	`session_id` text NOT NULL,
	`sensor_type_id` integer NOT NULL,
	`chunks` text,
	`sample_rate_in_hertz` integer NOT NULL,
	`sample_id_start` integer NOT NULL,
	`start_timestamp_relative_micro_second` integer NOT NULL,
	`sample_id_end` integer NOT NULL,
	`end_timestamp_relative_microsecond` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `recording_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_recorded_samples`("id", "createdAt", "modifiedAt", "remote_copy_id", "sync_up_to_date", "session_id", "sensor_type_id", "chunks", "sample_rate_in_hertz", "sample_id_start", "start_timestamp_relative_micro_second", "sample_id_end", "end_timestamp_relative_microsecond") SELECT "id", "createdAt", "modifiedAt", "remote_copy_id", "sync_up_to_date", "session_id", "sensor_type_id", "chunks", "sample_rate_in_hertz", "sample_id_start", "start_timestamp_relative_micro_second", "sample_id_end", "end_timestamp_relative_microsecond" FROM `recorded_samples`;--> statement-breakpoint
DROP TABLE `recorded_samples`;--> statement-breakpoint
ALTER TABLE `__new_recorded_samples` RENAME TO `recorded_samples`;--> statement-breakpoint
PRAGMA foreign_keys=ON;