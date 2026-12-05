variable "app_name" {
  type        = string
  description = "Stack identity - names/tags every resource."
}

variable "aws_region" {
  type        = string
  description = "Region (awslogs + convenience)."
}

variable "tags" {
  type        = map(string)
  default     = {}
  description = "Common tags (Project/app); the module adds Name."
}

variable "vpc_id" {
  type        = string
  description = "VPC id (for the ALB target group)."
}

variable "subnet_ids" {
  type        = list(string)
  description = "Subnets for the ALB and the Fargate tasks (default/public subnets)."
}

variable "app_sg_id" {
  type        = string
  description = "Task security group (allows container_port from the ALB SG)."
}

variable "alb_sg_id" {
  type        = string
  default     = null
  description = "ALB security group (80/443 in); null when edge = apigw."
}

variable "vpclink_sg_id" {
  type        = string
  default     = null
  description = "API Gateway VPC-link security group; null when edge = alb."
}

variable "edge" {
  type        = string
  default     = "alb"
  description = "Ingress edge: 'alb' (ALB only), 'both' (ALB + API Gateway, staged cutover), 'apigw' (API Gateway HTTP API only), or 'none' (no dedicated edge - served only via a shared cluster ALB target group)."

  validation {
    condition     = contains(["alb", "both", "apigw", "none"], var.edge)
    error_message = "edge must be 'alb', 'both', 'apigw', or 'none'."
  }
}

variable "image" {
  type        = string
  default     = ""
  description = "The full image reference pinned by digest. Empty means ecr_repo_url:image_tag."
}

variable "image_tag" {
  type        = string
  default     = "latest"
  description = "ECR image tag the service runs when image is empty."
}

variable "container_port" {
  type        = number
  default     = 8080
  description = "Port the app listens on inside the container."
}

variable "desired_count" {
  type        = number
  default     = 2
  description = "Number of Fargate task replicas."
}

variable "task_cpu" {
  type        = number
  default     = 512
  description = "Fargate task CPU units."
}

variable "task_memory" {
  type        = number
  default     = 1024
  description = "Fargate task memory (MiB)."
}

variable "domain" {
  type        = string
  default     = ""
  description = "Public domain. Set → HTTPS:443 with an existing ACM cert; empty → HTTP:80."
}

variable "environment" {
  type        = map(string)
  default     = {}
  description = "Non-secret runtime env for the container."
}

variable "secrets_params" {
  type        = map(string)
  default     = {}
  description = "Map of NAME => SSM parameter ARN injected as container `secrets`."
}

variable "ecr_repo_url" {
  type        = string
  description = "ECR repository URI to pull the task image from (module.ecr.repository_url)."
}

variable "enable_shared_alb" {
  type        = bool
  default     = false
  description = "Register the ECS service into a shared cluster ALB target group. Plan-time-known (the root derives it from alb_cluster != \"\") so it can KEY the load_balancer for_each; the ARN itself arrives via shared_target_group_arn (known-after-apply) as the VALUE. false → dedicated edge only."
}

variable "shared_target_group_arn" {
  type        = string
  default     = null
  description = "Shared cluster ALB target group ARN (from module.alb_member) - the load_balancer VALUE for the shared TG (known-after-apply; gate registration with enable_shared_alb, not this). When enabled, the ECS service registers into it ALONGSIDE any dedicated ALB TG."
}
