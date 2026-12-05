output "target_group_arn" {
  description = "Member target group ARN - the ECS service registers into it."
  value       = aws_lb_target_group.member.arn
}

output "listener_rule_arn" {
  description = "Host-header listener rule ARN on the shared ALB listener."
  value       = aws_lb_listener_rule.member.arn
}
