variable "cluster_name" {
  type        = string
  description = "Cluster identity - names and tags every shared resource. Arbitrary; just a name."

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]*$", var.cluster_name))
    error_message = "cluster_name must be kebab-case ([a-z0-9-], starting with a letter)."
  }
}

variable "prefix" {
  type        = string
  default     = "app"
  description = "Org-wide resource prefix. Shared resources are NOT app-scoped, so they are namespaced by this org-wide prefix rather than a single app's name."
}

variable "aws_region" {
  type        = string
  description = "AWS region (pass it with -var)."
}

variable "db_instance_class" {
  type        = string
  default     = "db.t4g.medium"
  description = "Shared instance class. The default gives about 450 max_connections."
}

variable "db_storage_gb" {
  type        = number
  default     = 100
  description = "Allocated gp3 storage for the shared instance."
}

variable "db_engine_version" {
  type        = string
  default     = "16"
  description = "Postgres major version. null → AWS default."
}

variable "db_enabled" {
  type        = bool
  default     = true
  description = "Provision the shared RDS (modules/cluster-db). Default true. Set false for an ALB-only cluster."
}

variable "alb_enabled" {
  type        = bool
  default     = false
  description = "Provision the shared ALB (modules/cluster-alb). Off by default: a single project usually costs less on a per-project API Gateway. A shared ALB pays off only when several projects each need an ALB edge and share its fixed hourly cost."
}

variable "alb_domain" {
  type        = string
  default     = ""
  description = "Domain fronting the shared ALB. \"\" → plain HTTP:80. Set → HTTPS:443 from an EXISTING issued ACM cert, with HTTP→HTTPS redirect. Ignored when alb_enabled=false."
}
