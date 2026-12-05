CREATE INDEX "llm_calls_status_started_at_index" ON "llm_calls" USING btree ("status","started_at");
--> statement-breakpoint
CREATE INDEX "llm_calls_prompt_name_started_at_index" ON "llm_calls" USING btree ("prompt_name","started_at");
