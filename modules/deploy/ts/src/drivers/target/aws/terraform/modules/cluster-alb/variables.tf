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
  description = "Common tags; the module adds Name and the cluster tag."
}

variable "vpc_id" {
  type        = string
  description = "VPC for the ALB security group."
}

variable "subnet_ids" {
  type        = list(string)
  description = "Public subnets for the internet-facing ALB."
}

variable "alb_domain" {
  type        = string
  default     = ""
  description = "Domain fronting the shared ALB. \"\" → plain HTTP:80 (no HTTPS). Set → HTTPS:443 using an EXISTING issued ACM cert for this domain, with HTTP:80 redirecting to it."
}
