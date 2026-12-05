output "connection_arn" {
  description = "The CodeConnections connection ARN wired to CodeBuild (supplied via github_connection_arn - created + authorized out-of-band)."
  value       = var.github_connection_arn
}

output "codebuild_project" {
  description = "CodeBuild project name."
  value       = aws_codebuild_project.deploy.name
}
