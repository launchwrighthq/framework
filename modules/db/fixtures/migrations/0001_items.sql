create table "items" ("id" serial primary key, "name" text not null unique);
--> statement-breakpoint
create table "notes" ("id" serial primary key, "body" text not null);
