# ── GitHub Actions OIDC deploy role (ec2 target) ─────────────────────────────
# Lets a GitHub Actions workflow assume a scoped role through GitHub OIDC, with no
# long-lived AWS keys in GitHub. Trust is pinned to github_repo and github_deploy_branch.
# The permissions come from the shared modules/deploy-policy (mode=ec2), so the GitHub role
# and the CodeBuild role grant the same thing. Created only when ci_provider = "github".
# After apply, give the workflow the role ARN from the github_deploy_role_arn output.

data "aws_caller_identity" "current" {}

# The GitHub OIDC provider is ACCOUNT-GLOBAL, and other stacks in the account can use it.
# It is not gated on ci_provider: a switch to ci_provider = "aws" would otherwise destroy a
# provider that roles of other stacks depend on. An unused provider is harmless.
resource "aws_iam_openid_connect_provider" "github" {
  count          = var.create_github_oidc_provider ? 1 : 0
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
  thumbprint_list = [
    "6938fd4d98bab03faadb97b34396831e3780aea1",
    "1c58a3a8518e8759bf075b76b750d4f2df264fca",
  ]
}

data "aws_iam_openid_connect_provider" "github" {
  count = var.create_github_oidc_provider ? 0 : 1
  url   = "https://token.actions.githubusercontent.com"
}

locals {
  github_oidc_arn = var.create_github_oidc_provider ? aws_iam_openid_connect_provider.github[0].arn : data.aws_iam_openid_connect_provider.github[0].arn
}

module "deploy_policy" {
  source     = "../modules/deploy-policy"
  mode       = "ec2"
  app_name   = var.app_name
  aws_region = var.aws_region
  account_id = data.aws_caller_identity.current.account_id

  instance_id   = module.ec2.instance_id
  deploy_bucket = module.ec2.deploy_bucket
  ecr_repo_arn  = module.ecr.repository_arn

  refresh_parameter_arns = var.db_cluster == "" ? [] : [
    "arn:aws:ssm:${var.aws_region}:${data.aws_caller_identity.current.account_id}:parameter/${var.cluster_prefix}/cluster/${var.db_cluster}/members/${var.app_name}/password",
  ]
}

data "aws_iam_policy_document" "github_trust" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [local.github_oidc_arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = ["repo:${var.github_repo}:ref:refs/heads/${var.github_deploy_branch}"]
    }
  }
}

# count: this role exists ONLY when GitHub Actions is the chosen CI (ci_provider = "github").
# With ci_provider = "aws" the role is absent, so the workflow cannot deploy. IAM enforces
# the mutual exclusion.
resource "aws_iam_role" "github_deploy" {
  count              = var.ci_provider == "github" ? 1 : 0
  name               = "${var.app_name}-github-deploy"
  description        = "Assumed by GitHub Actions (OIDC) to run the deploy."
  assume_role_policy = data.aws_iam_policy_document.github_trust.json
}

resource "aws_iam_role_policy" "github_deploy" {
  count  = var.ci_provider == "github" ? 1 : 0
  name   = "${var.app_name}-github-deploy"
  role   = aws_iam_role.github_deploy[0].id
  policy = module.deploy_policy.policy_json
}

# `count` above makes the address [0]. These moved blocks tell Terraform that the change is
# a rename, not a destroy and create. State from a role without `count` plans zero changes
# to the live role, so a workflow that holds its ARN keeps working.
moved {
  from = aws_iam_role.github_deploy
  to   = aws_iam_role.github_deploy[0]
}

moved {
  from = aws_iam_role_policy.github_deploy
  to   = aws_iam_role_policy.github_deploy[0]
}

output "github_deploy_role_arn" {
  description = "Role ARN for the GitHub Actions deploy workflow. Null when ci_provider != github."
  value       = one(aws_iam_role.github_deploy[*].arn)
}
