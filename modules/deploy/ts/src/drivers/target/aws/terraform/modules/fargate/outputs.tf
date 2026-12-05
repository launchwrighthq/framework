output "ecr_repo_url" {
  description = "ECR repository URI (passed through from module.ecr). The deploy pushes the image here."
  value       = var.ecr_repo_url
}

output "ecs_cluster" {
  description = "ECS cluster name."
  value       = aws_ecs_cluster.app.name
}

output "ecs_service" {
  description = "ECS service name."
  value       = aws_ecs_service.app.name
}

output "alb_dns" {
  description = "Public DNS name of the ALB (null when edge = apigw)."
  value       = one(aws_lb.app[*].dns_name)
}

output "apigw_endpoint" {
  description = "API Gateway default execute-api URL (null unless edge = both/apigw). Use to canary-test before DNS cutover."
  value       = one(aws_apigatewayv2_api.app[*].api_endpoint)
}

output "apigw_domain_target" {
  description = "API Gateway custom-domain target hostname - point the external DNS CNAME here to cut over. Null unless a domain is set on edge both/apigw."
  value       = one(aws_apigatewayv2_domain_name.app[*].domain_name_configuration[0].target_domain_name)
}
