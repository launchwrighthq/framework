output "vpc_id" {
  description = "Default VPC id."
  value       = data.aws_vpc.default.id
}

output "subnet_ids" {
  description = "Default subnet ids (one per AZ)."
  value       = data.aws_subnets.default.ids
}

output "app_sg_id" {
  description = "Security group for the app (EC2 box / Fargate tasks)."
  value       = aws_security_group.app.id
}

output "db_sg_id" {
  description = "Security group for the database (5432 from app only)."
  value       = aws_security_group.db.id
}

output "alb_sg_id" {
  description = "Security group for the ALB (fargate + edge alb/both; null otherwise)."
  value       = one(aws_security_group.alb[*].id)
}

output "vpclink_sg_id" {
  description = "Security group for the API Gateway VPC link (fargate + edge both/apigw; null otherwise)."
  value       = one(aws_security_group.vpclink[*].id)
}
