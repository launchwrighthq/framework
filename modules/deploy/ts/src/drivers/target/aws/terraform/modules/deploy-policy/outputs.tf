output "policy_json" {
  description = "The deploy permission document for var.mode. Attach it to any role (GitHub OIDC, CodeBuild) that runs the deploy."
  value       = var.mode == "ec2" ? data.aws_iam_policy_document.ec2[0].json : data.aws_iam_policy_document.fargate[0].json
}
