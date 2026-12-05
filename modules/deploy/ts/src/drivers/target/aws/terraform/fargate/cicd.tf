# AWS-native CI (CodeBuild), created only when ci_provider = "aws". See ec2/cicd.tf.
module "cicd" {
  count  = var.ci_provider == "aws" ? 1 : 0
  source = "../modules/cicd"

  app_name              = var.app_name
  aws_region            = var.aws_region
  account_id            = data.aws_caller_identity.current.account_id
  github_repo           = var.github_repo
  github_deploy_branch  = var.github_deploy_branch
  github_auth           = var.github_auth
  github_connection_arn = var.github_connection_arn
  deploy_target         = "fargate"
  deploy_policy_json    = module.deploy_policy.policy_json
  tags                  = local.tags
}

output "codebuild_connection_arn" {
  description = "The CodeConnections connection wired to CodeBuild (from github_connection_arn). Null unless ci_provider = aws."
  value       = one(module.cicd[*].connection_arn)
}
