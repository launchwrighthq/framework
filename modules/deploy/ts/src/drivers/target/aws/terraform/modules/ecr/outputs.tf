output "repository_url" {
  description = "ECR repository URI. The deploy pushes the image here."
  value       = aws_ecr_repository.app.repository_url
}

output "repository_arn" {
  description = "ECR repository ARN (scopes the CI push policy to just this repo)."
  value       = aws_ecr_repository.app.arn
}
