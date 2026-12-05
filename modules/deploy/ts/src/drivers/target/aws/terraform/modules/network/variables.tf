variable "app_name" {
  description = "Stack identity - names and tags every resource."
  type        = string
}

variable "tags" {
  description = "Common tags (Project/app) merged onto every resource; the module adds Name."
  type        = map(string)
  default     = {}
}

variable "mode" {
  description = "'ec2' (app SG takes public 80/443) or 'fargate' (app SG takes app_port from the ALB SG; an ALB SG is created)."
  type        = string
  default     = "ec2"

  validation {
    condition     = contains(["ec2", "fargate"], var.mode)
    error_message = "mode must be 'ec2' or 'fargate'."
  }
}

variable "app_port" {
  description = "Container/app port the ALB forwards to (fargate mode)."
  type        = number
  default     = 8080
}

variable "edge" {
  description = <<-EOT
    Fargate ingress edge (ignored in ec2 mode):
      'alb'   - Application Load Balancer only (default).
      'both'  - ALB *and* API Gateway (a VPC-link SG is added) for a staged cutover.
      'apigw' - API Gateway HTTP API only (VPC-link SG replaces the ALB SG).
      'none'  - no dedicated edge SG; served via a shared cluster ALB (see shared_alb_sg_id).
  EOT
  type        = string
  default     = "alb"

  validation {
    condition     = contains(["alb", "both", "apigw", "none"], var.edge)
    error_message = "edge must be 'alb', 'both', 'apigw', or 'none'."
  }
}

variable "shared_alb_sg_id" {
  description = "Shared cluster ALB security group id (fargate joined to a cluster ALB). When set, the app SG admits app_port from it so the shared ALB can reach the tasks. null → not joined to a shared ALB."
  type        = string
  default     = null
}
