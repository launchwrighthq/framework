variable "app_name" {
  type        = string
  description = "Stack identity - names/tags the role, profile, bucket and instance."
}

variable "aws_region" {
  type        = string
  description = "Region (used inside user-data for the aws-cli deploy pull)."
}

variable "tags" {
  type        = map(string)
  default     = {}
  description = "Common tags (Project/app); the module adds Name."
}

variable "instance_type" {
  type        = string
  default     = "t3.small"
  description = "EC2 instance type."
}

variable "root_volume_gb" {
  type        = number
  default     = 20
  description = "Root EBS volume size (gp3)."
}

variable "app_sg_id" {
  type        = string
  description = "App security group id (80/443 in)."
}

variable "subnet_id" {
  type        = string
  description = "Subnet to launch the instance in."
}
