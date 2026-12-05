variable "app_name" {
  type        = string
  description = "Stack identity - names the ECR repository."
}

variable "tags" {
  type        = map(string)
  default     = {}
  description = "Tags applied to the repository."
}
