output "endpoint" {
  description = "Database host (writer endpoint for Aurora)."
  value       = local.db_endpoint
}

output "db_name" {
  description = "Database name."
  value       = var.db_name
}

output "db_user" {
  description = "Master username."
  value       = var.db_user
}

output "database_url" {
  description = "Full postgres:// connection string for the app (sslmode=require)."
  value       = "postgres://${var.db_user}:${local.db_password}@${local.db_endpoint}:5432/${var.db_name}?sslmode=require"
  sensitive   = true
}
