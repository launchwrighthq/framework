# AWS-native push-to-main deploy: a CodeBuild project that a webhook on the deploy branch
# triggers. It authenticates to GitHub through a CodeConnections (GitHub App) connection or
# a PAT. It runs the repository's buildspec.yml, which runs the same deploy as the GitHub
# Actions path. Everything lives in the project's own AWS account. Created only when
# ci_provider = "aws".

# ── The CI secret: the whole production env file as one SecureString, read by CodeBuild ──
# It follows the /<app>/<NAME> convention of modules/secrets. Intelligent-Tiering stays on
# the standard tier under the 4 KB limit, and moves to Advanced for a larger env file
# instead of failing the apply.
resource "aws_ssm_parameter" "env_production" {
  name        = "/${var.app_name}/ci/ENV_PRODUCTION"
  description = "Whole production env file for the CodeBuild deploy (written out-of-band, not by Terraform)."
  type        = "SecureString"
  tier        = "Intelligent-Tiering"
  # Seeded to a placeholder here. The real value is written out-of-band, so secrets never
  # enter Terraform state. ignore_changes keeps apply from reverting it.
  value = "PLACEHOLDER_SET_VIA_secrets_push"
  tags  = merge(var.tags, { Name = "${var.app_name}-ci-env-production" })

  lifecycle {
    ignore_changes = [value]
  }
}

# ── var.github_auth chooses how CodeBuild authenticates to GitHub:
#    "connection" (default) - a CodeConnections GitHub App connection, referenced by
#      var.github_connection_arn (auth block below). More secure (short-lived tokens) but the
#      App install often needs a GitHub ORG-OWNER to approve it.
#    "token" - a GitHub Personal Access Token, imported ONCE per region out-of-band
#      (`aws codebuild import-source-credentials … --auth-type PERSONAL_ACCESS_TOKEN`). The
#      source block then carries NO auth block - CodeBuild uses that region-level credential
#      automatically. A classic PAT with `repo` scope needs no org approval (it inherits the
#      user's access), which is the point.
#    BOTH are created + authorized ONCE, out-of-band, and REUSED across every project - like
#    the account-global GitHub OIDC provider (create_github_oidc_provider) - so a fresh
#    `terraform apply` is single-pass and `terraform destroy` never touches them. (A connection
#    created BY terraform would be born PENDING and make CodeBuild CreateProject fail; a PAT in
#    terraform would land the secret in state. Out-of-band avoids both.)

# ── CodeBuild service role: assume-by-codebuild + the shared deploy policy + its own build
#    logs + read of the one CI param. Same deploy_policy_json the GitHub role attaches, so the
#    two providers grant provably the same deploy permissions. ──
data "aws_iam_policy_document" "assume" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["codebuild.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "codebuild" {
  name               = "${var.app_name}-codebuild-deploy"
  description        = "Assumed by CodeBuild to run the deploy."
  assume_role_policy = data.aws_iam_policy_document.assume.json
  tags               = var.tags
}

# The deploy work - identical to the GitHub OIDC role.
resource "aws_iam_role_policy" "deploy" {
  name   = "${var.app_name}-codebuild-deploy"
  role   = aws_iam_role.codebuild.id
  policy = var.deploy_policy_json
}

# CodeBuild-runner extras the GitHub runner doesn't need in-account: its build logs, the
# connection use, and read of the CI param.
data "aws_iam_policy_document" "runner" {
  statement {
    sid       = "BuildLogs"
    effect    = "Allow"
    actions   = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["arn:aws:logs:${var.aws_region}:${var.account_id}:log-group:/aws/codebuild/${var.app_name}-deploy:*"]
  }
  # Only the connection auth path needs this; the PAT path uses a region-level source
  # credential that needs no per-role grant.
  # GetConnectionToken + GetConnection are REQUIRED, not just UseConnection: CodeBuild assumes
  # this service role and mints a GitHub installation token from the connection to clone the
  # repo (and validate the source at CreateProject). Without them, an AVAILABLE connection
  # still fails `CreateProject` with `OAuthProviderException: User is not authorized to access
  # connection`, whatever the caller's own permissions. Both namespaces: AWS checks the
  # `codeconnections:` actions and the older `codestar-connections:` alias.
  dynamic "statement" {
    for_each = var.github_auth == "connection" ? [1] : []
    content {
      sid    = "ConnectionAccess"
      effect = "Allow"
      actions = [
        "codestar-connections:UseConnection",
        "codestar-connections:GetConnectionToken",
        "codestar-connections:GetConnection",
        "codeconnections:UseConnection",
        "codeconnections:GetConnectionToken",
        "codeconnections:GetConnection",
      ]
      resources = [var.github_connection_arn]
    }
  }
  statement {
    sid       = "ReadCiParam"
    effect    = "Allow"
    actions   = ["ssm:GetParameter", "ssm:GetParameters"]
    resources = [aws_ssm_parameter.env_production.arn]
  }
}

resource "aws_iam_role_policy" "runner" {
  name   = "${var.app_name}-codebuild-runner"
  role   = aws_iam_role.codebuild.id
  policy = data.aws_iam_policy_document.runner.json
}

resource "aws_codebuild_project" "deploy" {
  name          = "${var.app_name}-deploy"
  description   = "Push-to-main deploy for ${var.app_name}."
  service_role  = aws_iam_role.codebuild.arn
  build_timeout = 30
  tags          = var.tags

  # One deploy at a time. NOTE the difference from the GitHub path: the workflow's
  # concurrency group QUEUES a second run; CodeBuild at this limit REJECTS the overflow
  # build. Under rapid successive pushes the later commit can be dropped - safer than
  # racing two deploy runs, but recovery is a manual re-run.
  concurrent_build_limit = 1

  artifacts { type = "NO_ARTIFACTS" }

  environment {
    compute_type                = "BUILD_GENERAL1_SMALL"
    image                       = "aws/codebuild/amazonlinux2-x86_64-standard:5.0"
    type                        = "LINUX_CONTAINER"
    image_pull_credentials_type = "CODEBUILD"
    # privileged: the deploy builds the Docker image and pushes it to ECR (both roots;
    # the ec2 box only pulls). The Docker daemon needs a privileged build container.
    privileged_mode = true

    environment_variable {
      name  = "DEPLOY_TARGET"
      value = var.deploy_target
    }
    environment_variable {
      name  = "AWS_REGION"
      value = var.aws_region
    }
    environment_variable {
      name  = "CI_PROVIDER"
      value = "aws"
    }
    environment_variable {
      name  = "ENV_PRODUCTION"
      value = aws_ssm_parameter.env_production.name
      type  = "PARAMETER_STORE"
    }
  }

  source {
    type      = "GITHUB"
    location  = "https://github.com/${var.github_repo}.git"
    buildspec = "buildspec.yml"
    # connection auth: reference the App connection. token auth: no auth block - CodeBuild
    # uses the region-level PAT source credential imported out-of-band.
    dynamic "auth" {
      for_each = var.github_auth == "connection" ? [1] : []
      content {
        type     = "CODECONNECTIONS"
        resource = var.github_connection_arn
      }
    }
  }
}

# Trigger on push to the deploy branch. HEAD_REF, not BASE_REF: BASE_REF is evaluated only
# on pull-request events - on a PUSH it matches nothing, so a BASE_REF filter (as the
# provider's own doc example uses) yields a webhook that never fires. EVENT=PUSH + HEAD_REF
# is the push-to-branch shape.
resource "aws_codebuild_webhook" "push_main" {
  project_name = aws_codebuild_project.deploy.name
  build_type   = "BUILD"

  filter_group {
    filter {
      type    = "EVENT"
      pattern = "PUSH"
    }
    filter {
      type    = "HEAD_REF"
      pattern = "^refs/heads/${var.github_deploy_branch}$"
    }
  }
}
