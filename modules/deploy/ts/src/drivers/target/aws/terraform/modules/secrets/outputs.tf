output "param_arns" {
  description = "Map of NAME => SSM parameter ARN (feed into the task def `secrets`)."
  value       = { for k, p in aws_ssm_parameter.this : k => p.arn }
}

output "prefix" {
  description = "SSM path prefix these parameters live under."
  value       = "/${var.app_name}"
}
