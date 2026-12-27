CREATE TABLE "fraud_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"plaid_item_id" text NOT NULL,
	"card_id" text NOT NULL,
	"transaction_id" text NOT NULL,
	"merchant" text NOT NULL,
	"day" date NOT NULL,
	"amount_cents" bigint NOT NULL,
	"posted_amount_cents" bigint,
	"explanation_status" text DEFAULT 'waiting' NOT NULL,
	"explanation" text,
	"explanation_tries" integer DEFAULT 0 NOT NULL,
	"last_tried_at" timestamp with time zone,
	"answer" text,
	"done" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fraud_alerts_user_transaction_unique" UNIQUE("user_id","transaction_id")
);
--> statement-breakpoint
ALTER TABLE "fraud_alerts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "fraud_alerts" ADD CONSTRAINT "fraud_alerts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fraud_alerts" ADD CONSTRAINT "fraud_alerts_plaid_item_id_plaid_items_plaid_item_id_fk" FOREIGN KEY ("plaid_item_id") REFERENCES "public"."plaid_items"("plaid_item_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fraud_alerts_plaid_item_id_idx" ON "fraud_alerts" USING btree ("plaid_item_id");