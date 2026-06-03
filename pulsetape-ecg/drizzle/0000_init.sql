CREATE TABLE `device_check_ins` (
	`id` text PRIMARY KEY NOT NULL,
	`createdAt` integer NOT NULL,
	`modifiedAt` integer,
	`remote_copy_id` text,
	`sync_up_to_date` integer DEFAULT false,
	`device_id` text NOT NULL,
	`connected` integer NOT NULL,
	`initiator` text NOT NULL,
	`appStateStatus` text NOT NULL,
	`step_count_synced` integer DEFAULT false NOT NULL,
	`temperature_synced` integer DEFAULT false NOT NULL,
	`ecg_data_synced` integer DEFAULT false NOT NULL,
	`sync_details` text,
	`connection_details` text,
	FOREIGN KEY (`device_id`) REFERENCES `devices`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `device_data_transfer_records` (
	`id` text PRIMARY KEY NOT NULL,
	`createdAt` integer NOT NULL,
	`modifiedAt` integer,
	`remote_copy_id` text,
	`sync_up_to_date` integer DEFAULT false,
	`device_id` text NOT NULL,
	`device_check_in_id` text,
	`session_id` text,
	`reqStartIdx` integer NOT NULL,
	`reqSampleCount` text,
	`maxBatchSize` integer,
	`maxRunTimeMs` integer,
	`triggered_at` integer NOT NULL,
	`started_at` integer NOT NULL,
	`ended_at` integer NOT NULL,
	`consumedRunTimeMs` integer NOT NULL,
	`totalRequestsMadeCount` integer NOT NULL,
	`transfer_details` text,
	`status` text NOT NULL,
	`exception` text,
	FOREIGN KEY (`device_id`) REFERENCES `devices`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`device_check_in_id`) REFERENCES `device_check_ins`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`session_id`) REFERENCES `recording_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `devices` (
	`id` text PRIMARY KEY NOT NULL,
	`createdAt` integer NOT NULL,
	`modifiedAt` integer,
	`remote_copy_id` text,
	`sync_up_to_date` integer DEFAULT false,
	`firmware_version` text NOT NULL,
	`deviceIdHex` text NOT NULL,
	`deviceIdRaw` blob NOT NULL,
	`serial_number` blob NOT NULL,
	`manufacturing_data` blob NOT NULL,
	`bleUUID` text NOT NULL,
	`name` text,
	`localName` text,
	`configuredSessionDurationInHours` integer,
	`er_mode_disabled` integer DEFAULT true NOT NULL,
	`auth_2_stored_hash` blob,
	`terminated_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `devices_deviceIdHex_unique` ON `devices` (`deviceIdHex`);--> statement-breakpoint
CREATE UNIQUE INDEX `devices_bleUUID_unique` ON `devices` (`bleUUID`);--> statement-breakpoint
CREATE TABLE `internal_log_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`createdAt` integer NOT NULL,
	`modifiedAt` integer,
	`remote_copy_id` text,
	`sync_up_to_date` integer DEFAULT false,
	`message` text NOT NULL,
	`level` text DEFAULT 'INFO' NOT NULL,
	`source` text
);
--> statement-breakpoint
CREATE TABLE `recorded_samples` (
	`id` text PRIMARY KEY NOT NULL,
	`createdAt` integer NOT NULL,
	`modifiedAt` integer,
	`remote_copy_id` text,
	`sync_up_to_date` integer DEFAULT false,
	`session_id` text NOT NULL,
	`sensor_type_id` integer NOT NULL,
	`chunks` text NOT NULL,
	`sample_rate_in_hertz` integer NOT NULL,
	`sample_id_start` integer NOT NULL,
	`start_timestamp_relative_micro_second` integer NOT NULL,
	`sample_id_end` integer NOT NULL,
	`end_timestamp_relative_microsecond` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `recording_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `recorded_setting_values` (
	`id` text PRIMARY KEY NOT NULL,
	`createdAt` integer NOT NULL,
	`modifiedAt` integer,
	`remote_copy_id` text,
	`sync_up_to_date` integer DEFAULT false,
	`session_id` text NOT NULL,
	`setting_id` integer NOT NULL,
	`data` text NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `recording_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `recording_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`createdAt` integer NOT NULL,
	`modifiedAt` integer,
	`remote_copy_id` text,
	`sync_up_to_date` integer DEFAULT false,
	`user_id` text NOT NULL,
	`device_id` text NOT NULL,
	`study_id` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`device_id`) REFERENCES `devices`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`study_id`) REFERENCES `recording_study`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `recording_study` (
	`id` text PRIMARY KEY NOT NULL,
	`createdAt` integer NOT NULL,
	`modifiedAt` integer,
	`remote_copy_id` text,
	`sync_up_to_date` integer DEFAULT false,
	`user_id` text NOT NULL,
	`device_id` text NOT NULL,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`device_id`) REFERENCES `devices`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `simple_key_value_store` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text,
	`createdAt` integer NOT NULL,
	`modifiedAt` integer
);
--> statement-breakpoint
CREATE TABLE `symptom_tracker` (
	`id` text PRIMARY KEY NOT NULL,
	`createdAt` integer NOT NULL,
	`modifiedAt` integer,
	`remote_copy_id` text,
	`sync_up_to_date` integer DEFAULT false,
	`symptom_type` text NOT NULL,
	`session_id` text NOT NULL,
	`origin` text NOT NULL,
	`patient_confirmed_validity` integer DEFAULT false,
	`patient_indicated_physical_activity` integer DEFAULT false NOT NULL,
	`estimated_time_milliseconds` integer NOT NULL,
	`patient_notes` text,
	FOREIGN KEY (`session_id`) REFERENCES `recording_sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`createdAt` integer NOT NULL,
	`modifiedAt` integer,
	`remote_copy_id` text,
	`sync_up_to_date` integer DEFAULT false,
	`first_name` text NOT NULL,
	`last_name` text NOT NULL,
	`email` text NOT NULL,
	`phone_number` text NOT NULL,
	`date_of_birth` text NOT NULL,
	`sex_at_birth` text NOT NULL,
	`email_confirmed` integer NOT NULL,
	`auth_token` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`);