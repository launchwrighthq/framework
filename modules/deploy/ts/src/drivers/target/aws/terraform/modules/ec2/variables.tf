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
  description = "App security group id (80/443 in, and 22 from ssh_cidrs)."
}

variable "subnet_id" {
  type        = string
  description = "Subnet to launch the instance in."
}

variable "deploy_ssh_public_key" {
  type        = string
  default     = ""
  description = "One ssh-ed25519 public key line, or empty. With a key, the first boot creates user deploy with it, the registry login and the app folders."

  validation {
    condition     = var.deploy_ssh_public_key == "" || can(regex("^ssh-ed25519 [A-Za-z0-9+/]+=*( [A-Za-z0-9@._+-]+)?$", var.deploy_ssh_public_key))
    error_message = "deploy_ssh_public_key must be empty or one ssh-ed25519 key line: the key type, the base64 key and an optional comment of letters, digits and @._+-"
  }
}
