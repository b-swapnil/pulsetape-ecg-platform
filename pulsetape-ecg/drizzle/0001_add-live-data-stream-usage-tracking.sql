CREATE TABLE `live_data_stream_usage` (
	`id` text PRIMARY KEY NOT NULL,
	`createdAt` integer NOT NULL,
	`modifiedAt` integer,
	`remote_copy_id` text,
	`sync_up_to_date` integer DEFAULT false,
	`device_id` text NOT NULL,
	`max_duration_seconds` integer,
	`user_initiated` integer NOT NULL,
	`min_sample_count` integer,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	`retrieved_sample_count` integer,
	FOREIGN KEY (`device_id`) REFERENCES `devices`(`id`) ON UPDATE no action ON DELETE cascade
);
