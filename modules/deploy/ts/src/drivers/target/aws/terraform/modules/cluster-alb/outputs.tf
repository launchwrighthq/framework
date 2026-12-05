output "alb_arn" {
  description = "Shared ALB ARN."
  value       = aws_lb.this.arn
}

output "alb_sg_id" {
  description = "Shared ALB security group - members admit this on their app SG's container port."
  value       = aws_security_group.alb.id
}

output "alb_dns_name" {
  description = "Shared ALB DNS name (point member domains at it via CNAME/alias)."
  value       = aws_lb.this.dns_name
}

output "alb_zone_id" {
  description = "Shared ALB hosted-zone id (for a Route 53 alias record)."
  value       = aws_lb.this.zone_id
}

output "listener_arn" {
  description = "The default listener members attach host-header rules to - HTTPS:443 when a domain is set, else HTTP:80."
  value       = local.https ? aws_lb_listener.https[0].arn : aws_lb_listener.http[0].arn
}
