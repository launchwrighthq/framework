CREATE UNIQUE INDEX "notify_subscriptions_owner" ON "notify_subscriptions" USING btree ("channel","address","user_id");
