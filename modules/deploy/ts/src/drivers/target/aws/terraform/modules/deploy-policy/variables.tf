# Inputs for the shared "what a CI deploy may touch" policy document.
# ec2 and fargate produce DIFFERENT documents (ec2 ships a tarball over SSM; fargate
# runs `terraform apply` to roll ECS). mode switches between them, like the mode switch
# of modules/network.

variable "mode" {
  type        = string
  description = "'ec2' (tfstate + refresh-read of the stack + deploy bucket + SSM SendCommand + ECR push) or 'fargate' (broad: stack-wide refresh-read + ECR + ECS + PassRole + SSM params + logs)."

  validation {
    condition     = contains(["ec2", "fargate"], var.mode)
    error_message = "mode must be 'ec2' or 'fargate'."
  }
}

variable "app_name" {
  type        = string
  description = "Stack identity - the prefix every deployable resource is named after."
}

variable "aws_region" {
  type        = string
  description = "AWS region (for ARN construction)."
}

variable "account_id" {
  type        = string
  description = "AWS account id (for ARN construction)."
}

# ── ec2-only inputs (fargate string-builds its ARNs from app_name/region/account) ──
variable "instance_id" {
  type        = string
  default     = ""
  description = "ec2 mode: the SSM target instance id (module.ec2.instance_id)."
}

variable "deploy_bucket" {
  type        = string
  default     = ""
  description = "ec2 mode: the S3 bucket for the code tarball of a deploy (module.ec2.deploy_bucket)."
}

variable "ecr_repo_arn" {
  type        = string
  default     = ""
  description = "ec2 mode: this app's ECR repo ARN (module.ecr.repository_arn). fargate builds it from app_name."
}

variable "refresh_parameter_arns" {
  type        = list(string)
  default     = []
  description = "ec2 mode: more SSM parameter ARNs that a plan of the root reads, for example the member password of a shared cluster. The CI role reads each value: a workflow that assumes it reads the member database password, which the state holds too."
}
