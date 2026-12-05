variable "prefix" {
  type        = string
  description = "Org-wide resource prefix."
}

variable "cluster_name" {
  type        = string
  description = "Cluster identity."
}

variable "tags" {
  type        = map(string)
  default     = {}
  description = "Common tags; the module adds Name."
}

variable "db_instance_class" {
  type        = string
  description = "Shared instance class."
}

variable "db_storage_gb" {
  type        = number
  description = "Allocated storage (gp3)."
}

variable "db_engine_version" {
  type        = string
  default     = null
  description = "Postgres major version; null → AWS default."
}

variable "vpc_id" {
  type        = string
  description = "VPC for the security groups."
}

variable "subnet_ids" {
  type        = list(string)
  description = "Subnets for the DB subnet group and the ops tasks."
}
