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
  description = "'ec2' (app SG takes 80/443 from web_ingress_cidrs) or 'fargate' (app SG takes app_port from the ALB SG; an ALB SG is created)."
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

variable "web_ingress_cidrs" {
  description = "ec2 mode: the IPv4 source ranges of the rules on ports 80 and 443."
  type        = list(string)
  default     = ["0.0.0.0/0"]

  validation {
    condition     = length(var.web_ingress_cidrs) > 0 && alltrue([for c in var.web_ingress_cidrs : can(cidrnetmask(c))])
    error_message = "web_ingress_cidrs must hold one IPv4 range or more. An empty list closes ports 80 and 443 to every peer."
  }
}

variable "ssh_cidrs" {
  description = "ec2 mode: the IPv4 source ranges of the rule on port 22. An empty list creates no rule."
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for c in var.ssh_cidrs : can(cidrnetmask(c)) && can(regex("/([89]|[12][0-9]|3[0-2])$", c))])
    error_message = "ssh_cidrs must hold IPv4 ranges with a prefix of /8 or longer: port 22 never opens to a wide range such as 0.0.0.0/0 or 0.0.0.0/1."
  }
}
