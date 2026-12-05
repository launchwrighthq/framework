variable "app_name" {
  type        = string
  description = "Member identity - becomes its DATABASE name, ROLE name, and SSM path."
}

variable "prefix" {
  type        = string
  description = "Org-wide cluster prefix (must match the cluster stack's)."
}

variable "cluster_name" {
  type        = string
  description = "Cluster to join."
}

variable "aws_region" {
  type        = string
  description = "AWS region (used to construct SSM ARNs)."
}

variable "app_sg_id" {
  type        = string
  description = "The member's app security group - gets 5432 on the cluster's DB SG."
}

variable "tags" {
  type        = map(string)
  default     = {}
  description = "Common tags; the module adds Name and the cluster tag."
}
