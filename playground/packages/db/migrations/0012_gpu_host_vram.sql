ALTER TABLE "gpu_hosts" ADD COLUMN "vram_total_mb" integer;
--> statement-breakpoint
ALTER TABLE "gpu_hosts" ADD COLUMN "vram_free_mb" integer;
