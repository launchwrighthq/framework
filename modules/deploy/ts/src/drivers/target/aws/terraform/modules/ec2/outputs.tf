output "deploy_bucket" {
  description = "Private S3 bucket for the code tarball and the env file of a deploy."
  value       = aws_s3_bucket.deploy.bucket
}

output "instance_id" {
  description = "EC2 instance id (SSM target)."
  value       = aws_instance.app.id
}

output "eip" {
  description = "Elastic IP associated with the instance."
  value       = aws_eip.app.public_ip
}

output "role_name" {
  description = "Name of the IAM role of the instance."
  value       = aws_iam_role.app.name
}
