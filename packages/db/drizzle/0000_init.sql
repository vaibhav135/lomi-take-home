CREATE TYPE "public"."field_type" AS ENUM('string', 'date', 'money', 'number', 'percent');--> statement-breakpoint
CREATE TYPE "public"."review_action" AS ENUM('approve', 'correct');--> statement-breakpoint
CREATE TYPE "public"."review_source" AS ENUM('human', 'carried_over');--> statement-breakpoint
CREATE TYPE "public"."run_status" AS ENUM('queued', 'extracting', 'extracted', 'failed', 'cancelled');--> statement-breakpoint
CREATE TABLE "document_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" text NOT NULL,
	"version_no" integer NOT NULL,
	"file_sha256" text NOT NULL,
	"pdf" "bytea" NOT NULL,
	"parsed_text" text,
	"parser" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_versions_document_version_no" UNIQUE("document_id","version_no"),
	CONSTRAINT "document_versions_id_document" UNIQUE("id","document_id")
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"title" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "extracted_values" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"field" text NOT NULL,
	"field_type" "field_type" NOT NULL,
	"value" text,
	"gap_reason" text,
	"evidence_quote" text,
	"evidence_spans" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"previous_value_id" uuid,
	"carry_over_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "extracted_values_version_field" UNIQUE("version_id","field"),
	CONSTRAINT "gap_has_reason" CHECK (("extracted_values"."value" is null) = ("extracted_values"."gap_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "extraction_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version_id" uuid NOT NULL,
	"document_id" text NOT NULL,
	"status" "run_status" DEFAULT 'queued' NOT NULL,
	"attempts_made" integer DEFAULT 0 NOT NULL,
	"error" text,
	"model" text,
	"prompt" text,
	"raw_response" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "reviews" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "reviews_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"value_id" uuid NOT NULL,
	"action" "review_action" NOT NULL,
	"corrected_value" text,
	"note" text,
	"source" "review_source" DEFAULT 'human' NOT NULL,
	"carried_from_review_id" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "correction_has_value" CHECK (("reviews"."action" = 'correct') = ("reviews"."corrected_value" is not null))
);
--> statement-breakpoint
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extracted_values" ADD CONSTRAINT "extracted_values_version_id_document_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."document_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extracted_values" ADD CONSTRAINT "extracted_values_run_id_extraction_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."extraction_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extracted_values" ADD CONSTRAINT "extracted_values_previous_value_id_extracted_values_id_fk" FOREIGN KEY ("previous_value_id") REFERENCES "public"."extracted_values"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extraction_runs" ADD CONSTRAINT "extraction_runs_version_document_fk" FOREIGN KEY ("version_id","document_id") REFERENCES "public"."document_versions"("id","document_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_value_id_extracted_values_id_fk" FOREIGN KEY ("value_id") REFERENCES "public"."extracted_values"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_carried_from_review_id_reviews_id_fk" FOREIGN KEY ("carried_from_review_id") REFERENCES "public"."reviews"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "one_active_run_per_document" ON "extraction_runs" USING btree ("document_id") WHERE "extraction_runs"."status" in ('queued', 'extracting');--> statement-breakpoint
CREATE INDEX "extraction_runs_status" ON "extraction_runs" USING btree ("status");--> statement-breakpoint
CREATE INDEX "reviews_latest_per_value" ON "reviews" USING btree ("value_id","id" DESC NULLS LAST);