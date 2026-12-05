variable "app_name" {
  type        = string
  description = "Stack identity - also the SSM parameter path prefix (/<app_name>/<NAME>)."
}

variable "tags" {
  type        = map(string)
  default     = {}
  description = "Common tags (Project/app); the module adds Name."
}

variable "secrets" {
  type        = map(string)
  default     = {}
  sensitive   = true
  description = "Map of NAME => value written as SecureString SSM parameters at /<app_name>/<NAME>."
}
