variable "app_name" {
  type        = string
  description = "Stack identity - names the connection, project, role, and CI SSM param."
}

variable "aws_region" {
  type        = string
  description = "AWS region."
}

variable "account_id" {
  type        = string
  description = "AWS account id (for the CI param ARN)."
}

variable "github_repo" {
  type        = string
  description = "owner/repo - CodeBuild source location."
}

variable "github_auth" {
  type        = string
  default     = "connection"
  description = "How CodeBuild authenticates to GitHub: 'connection' (CodeConnections App, default) or 'token' (a region-level PAT source credential imported out-of-band)."

  validation {
    condition     = contains(["connection", "token"], var.github_auth)
    error_message = "github_auth must be 'connection' or 'token'."
  }
}

variable "github_connection_arn" {
  type        = string
  default     = ""
  description = "github_auth=connection only: ARN of an EXISTING, already-authorized CodeConnections GitHub connection (create + authorize once, reuse across projects). Empty for github_auth=token. Required when github_auth=connection."

  validation {
    condition     = var.github_connection_arn == "" || can(regex("^arn:aws:(codeconnections|codestar-connections):", var.github_connection_arn))
    error_message = "github_connection_arn must be empty or a CodeConnections connection ARN (arn:aws:codeconnections:… / arn:aws:codestar-connections:…)."
  }
}

variable "github_deploy_branch" {
  type        = string
  default     = "main"
  description = "Branch whose pushes trigger a build (webhook HEAD_REF filter)."
}

variable "deploy_target" {
  type        = string
  description = "'ec2' or 'fargate'. The build gets it as the DEPLOY_TARGET env variable."
}

variable "deploy_policy_json" {
  type        = string
  description = "The deploy permission document (modules/deploy-policy). Attached to the CodeBuild role, so it grants exactly what the GitHub role grants."
}

variable "tags" {
  type        = map(string)
  default     = {}
  description = "Common tags."
}
