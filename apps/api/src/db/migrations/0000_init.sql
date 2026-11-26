CREATE TABLE "agent_configs" (
	"id" text PRIMARY KEY NOT NULL,
	"spec" jsonb NOT NULL,
	"spec_hash" text NOT NULL,
	"source" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "experiment_arms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"experiment_id" uuid NOT NULL,
	"config_id" text NOT NULL,
	"label" text NOT NULL,
	"is_baseline" boolean NOT NULL,
	"ord" integer NOT NULL,
	"config_snapshot" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "experiments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"suite_id" text NOT NULL,
	"suite_name" text NOT NULL,
	"suite_hash" text NOT NULL,
	"status" text NOT NULL,
	"repeats" integer NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "grader_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"idx" integer NOT NULL,
	"type" text NOT NULL,
	"name" text NOT NULL,
	"weight" double precision NOT NULL,
	"required" boolean NOT NULL,
	"score" double precision NOT NULL,
	"passed" boolean NOT NULL,
	"reason" text NOT NULL,
	"details" jsonb,
	"spec" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "run_events" (
	"run_id" uuid NOT NULL,
	"attempt" integer NOT NULL,
	"seq" integer NOT NULL,
	"type" text NOT NULL,
	"ts" timestamp with time zone NOT NULL,
	"payload" jsonb NOT NULL,
	CONSTRAINT "run_events_run_id_attempt_seq_pk" PRIMARY KEY("run_id","attempt","seq")
);
--> statement-breakpoint
CREATE TABLE "runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"experiment_id" uuid NOT NULL,
	"arm_id" uuid NOT NULL,
	"task_id" text NOT NULL,
	"task_snapshot" jsonb NOT NULL,
	"repeat_index" integer NOT NULL,
	"sched_order" integer NOT NULL,
	"status" text NOT NULL,
	"attempt" integer DEFAULT 0 NOT NULL,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_until" timestamp with time zone,
	"worker_id" text,
	"score" double precision,
	"passed" boolean,
	"error_kind" text,
	"error_message" text,
	"exit_code" integer,
	"final_text" text,
	"input_tokens" integer,
	"output_tokens" integer,
	"cost_usd" double precision,
	"judge_cost_usd" double precision,
	"duration_ms" integer,
	"tool_calls" integer DEFAULT 0 NOT NULL,
	"workspace_files" jsonb,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "suites" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"version" text NOT NULL,
	"content_hash" text NOT NULL,
	"root_dir" text NOT NULL,
	"defaults" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"suite_id" text NOT NULL,
	"id" text NOT NULL,
	"ord" integer NOT NULL,
	"spec" jsonb NOT NULL,
	CONSTRAINT "tasks_suite_id_id_pk" PRIMARY KEY("suite_id","id")
);
--> statement-breakpoint
ALTER TABLE "experiment_arms" ADD CONSTRAINT "experiment_arms_experiment_id_experiments_id_fk" FOREIGN KEY ("experiment_id") REFERENCES "public"."experiments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grader_results" ADD CONSTRAINT "grader_results_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_events" ADD CONSTRAINT "run_events_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_experiment_id_experiments_id_fk" FOREIGN KEY ("experiment_id") REFERENCES "public"."experiments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_arm_id_experiment_arms_id_fk" FOREIGN KEY ("arm_id") REFERENCES "public"."experiment_arms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_suite_id_suites_id_fk" FOREIGN KEY ("suite_id") REFERENCES "public"."suites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "arms_experiment_idx" ON "experiment_arms" USING btree ("experiment_id");--> statement-breakpoint
CREATE INDEX "grader_results_run_idx" ON "grader_results" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "runs_queue_idx" ON "runs" USING btree ("status","available_at","sched_order");--> statement-breakpoint
CREATE INDEX "runs_experiment_idx" ON "runs" USING btree ("experiment_id");