variable "app_name" {
  type        = string
  description = "Member identity - names/tags its target group and listener rule."
}

variable "cluster_prefix" {
  type        = string
  description = "Org-wide cluster prefix (must match the cluster stack's) - used for the cluster tag."
}

variable "cluster_name" {
  type        = string
  description = "Cluster whose shared ALB this member joins."
}

variable "vpc_id" {
  type        = string
  description = "VPC id (for the member target group)."
}

variable "container_port" {
  type        = number
  default     = 8080
  description = "Port the app listens on inside the container - the target group forwards here."
}

variable "member_domain" {
  type        = string
  description = "Host header that routes to this member on the shared ALB (its public domain)."
}

variable "cluster_listener_arn" {
  type        = string
  description = "The shared ALB's default listener ARN (discovered by the root) - this member adds a host-header rule and SNI cert to it."
}

variable "member_cert_arn" {
  type        = string
  default     = ""
  description = "This member's ISSUED ACM cert ARN, attached to the shared HTTPS listener for SNI. \"\" → no cert (a no-domain cluster runs plain HTTP:80, nothing to attach)."
}

variable "alb_rule_priority" {
  type        = number
  default     = null
  description = "Explicit listener-rule priority (1-50000). null → a deterministic hash of app_name in [1000, 44999], unique-ish across members without a central registry."
}

variable "tags" {
  type        = map(string)
  default     = {}
  description = "Common tags; the module adds Name and the cluster tag."
}
