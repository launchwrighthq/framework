# AWS-native CI (CodeBuild), created only when ci_provider = "aws". The deploy_policy module
# (github_oidc.tf) always exists (it is only a data source), so both CI providers attach
# the same mode=ec2 deploy permissions.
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
  deploy_target         = "ec2"
  deploy_policy_json    = module.deploy_policy.policy_json
  tags                  = local.tags
}

output "codebuild_connection_arn" {
  description = "The CodeConnections connection wired to CodeBuild (from github_connection_arn). Null unless ci_provider = aws."
  value       = one(module.cicd[*].connection_arn)
}
