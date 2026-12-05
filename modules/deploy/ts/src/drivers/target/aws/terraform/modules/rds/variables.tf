variable "app_name" {
  type        = string
  description = "Stack identity - names and tags every resource."
}

variable "tags" {
  type        = map(string)
  default     = {}
  description = "Common tags (Project/app); the module adds Name."
}

variable "db_engine" {
  type        = string
  default     = "postgres"
  description = "'postgres' = single RDS instance (default, cheapest) | 'aurora' = Aurora PostgreSQL cluster + writer."

  validation {
    condition     = contains(["postgres", "aurora"], var.db_engine)
    error_message = "db_engine must be 'postgres' or 'aurora'."
  }
}

variable "db_engine_version" {
  type        = string
  default     = null
  description = "Major engine version (e.g. \"16\"). null → let AWS pick the current default (the roots pass null for Aurora)."
}

variable "db_instance_class" {
  type        = string
  default     = "db.t3.micro"
  description = "Instance class (postgres) / cluster instance class (aurora)."
}

variable "db_storage_gb" {
  type        = number
  default     = 20
  description = "Allocated storage for the single-instance engine (Aurora manages its own storage)."
}

variable "db_name" {
  type        = string
  default     = "app"
  description = "Initial database name."
}

variable "db_user" {
  type        = string
  default     = "app"
  description = "Master username."
}

variable "subnet_ids" {
  type        = list(string)
  description = "Subnets for the DB subnet group."
}

variable "db_sg_id" {
  type        = string
  description = "Security group id allowing 5432 from the app."
}

variable "db_password" {
  type        = string
  default     = ""
  sensitive   = true
  description = "Master password. Empty (default) → generate one with random_password and keep it in state. Set it ONLY to adopt an ALREADY-LIVE database whose password Terraform did not create: random_password would otherwise plan a regeneration and silently reset the live master password."
}

variable "skip_final_snapshot" {
  type        = bool
  default     = true
  description = "Skip the final snapshot on destroy/replace. true (default) suits throwaway stacks. Set false for anything holding real data - it is the last line of defence if a plan ever decides to replace the DB."
}

variable "final_snapshot_identifier" {
  type        = string
  default     = ""
  description = "When skip_final_snapshot=false, the identifier for the forced final snapshot. Empty → null (valid only with skip_final_snapshot=true). Set it when you retire this RDS after a move to a shared cluster."
}
