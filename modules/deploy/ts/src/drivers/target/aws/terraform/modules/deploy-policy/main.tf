# Shared permission document for a CI deploy. The GitHub OIDC role (github_oidc.tf) and the
# CodeBuild role (modules/cicd) attach the same document, so the two CI providers cannot
# grant different things. TRUST belongs to the caller: this module holds permissions only.

locals {
  tfstate_bucket = "${var.app_name}-tfstate-${var.account_id}"
  tflock_table   = "${var.app_name}-tflock"

  # fargate: this app's resources, named after app_name by modules/fargate.
  ecr_repo_arn    = "arn:aws:ecr:${var.aws_region}:${var.account_id}:repository/${var.app_name}"
  ecs_cluster_arn = "arn:aws:ecs:${var.aws_region}:${var.account_id}:cluster/${var.app_name}"
  ecs_service_arn = "arn:aws:ecs:${var.aws_region}:${var.account_id}:service/${var.app_name}/${var.app_name}"
  ecs_taskdef_arn = "arn:aws:ecs:${var.aws_region}:${var.account_id}:task-definition/${var.app_name}:*"
  ssm_param_arn   = "arn:aws:ssm:${var.aws_region}:${var.account_id}:parameter/${var.app_name}/*"
  log_group_arn   = "arn:aws:logs:${var.aws_region}:${var.account_id}:log-group:/ecs/${var.app_name}:*"
  task_role_arns = [
    "arn:aws:iam::${var.account_id}:role/${var.app_name}-ecs-exec",
    "arn:aws:iam::${var.account_id}:role/${var.app_name}-ecs-task",
  ]
}

# ── ec2: the plan refresh (read), tarball over SSM, image built in CI and pushed to ECR. ──
data "aws_iam_policy_document" "ec2" {
  count = var.mode == "ec2" ? 1 : 0

  statement {
    sid       = "TfStateList"
    effect    = "Allow"
    actions   = ["s3:ListBucket"]
    resources = ["arn:aws:s3:::${local.tfstate_bucket}"]
  }
  statement {
    sid       = "TfStateObjects"
    effect    = "Allow"
    actions   = ["s3:GetObject", "s3:PutObject"]
    resources = ["arn:aws:s3:::${local.tfstate_bucket}/*"]
  }
  statement {
    sid       = "TfLock"
    effect    = "Allow"
    actions   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem", "dynamodb:DescribeTable"]
    resources = ["arn:aws:dynamodb:${var.aws_region}:${var.account_id}:table/${local.tflock_table}"]
  }
  # `terraform plan` of the ec2 root refreshes (reads) each resource of the stack. The actions
  # of this statement read configuration only. The role still reads secrets: the next statement
  # reads the CI env and the member database password, and TfStateObjects reads the state.
  statement {
    sid    = "TerraformRefreshRead"
    effect = "Allow"
    actions = [
      "sts:GetCallerIdentity",
      "ec2:Describe*",
      "ecr:Describe*",
      "ecr:List*",
      "ecr:GetRepositoryPolicy",
      "ecr:GetLifecyclePolicy",
      "rds:Describe*",
      "rds:ListTagsForResource",
      "s3:ListBucket",
      "s3:GetBucket*",
      "s3:GetAccelerateConfiguration",
      "s3:GetEncryptionConfiguration",
      "s3:GetLifecycleConfiguration",
      "s3:GetReplicationConfiguration",
      "iam:GetRole",
      "iam:GetRolePolicy",
      "iam:ListRolePolicies",
      "iam:ListAttachedRolePolicies",
      "iam:GetPolicy",
      "iam:GetPolicyVersion",
      "iam:GetInstanceProfile",
      "iam:ListInstanceProfilesForRole",
      "iam:GetOpenIDConnectProvider",
      "iam:ListOpenIDConnectProviders",
      "codebuild:BatchGetProjects",
      "ecs:Describe*",
      "ecs:List*",
      "ssm:DescribeParameters",
      "ssm:ListTagsForResource",
    ]
    resources = ["*"]
  }
  # The refresh reads three parameters by name: the public image parameter of Canonical,
  # the CI env parameter of modules/cicd, and the member password of a shared cluster. So a
  # workflow that assumes the role reads the member database password in clear text.
  statement {
    sid     = "TerraformRefreshParameters"
    effect  = "Allow"
    actions = ["ssm:GetParameter", "ssm:GetParameters"]
    resources = concat([
      "arn:aws:ssm:${var.aws_region}::parameter/aws/service/canonical/*",
      "arn:aws:ssm:${var.aws_region}:${var.account_id}:parameter/${var.app_name}/ci/*",
    ], var.refresh_parameter_arns)
  }
  statement {
    sid       = "DeployBucketList"
    effect    = "Allow"
    actions   = ["s3:ListBucket"]
    resources = ["arn:aws:s3:::${var.deploy_bucket}"]
  }
  statement {
    sid       = "DeployBucketObjects"
    effect    = "Allow"
    actions   = ["s3:PutObject"]
    resources = ["arn:aws:s3:::${var.deploy_bucket}/deploy/*"]
  }
  statement {
    sid     = "SsmSend"
    effect  = "Allow"
    actions = ["ssm:SendCommand"]
    resources = [
      "arn:aws:ec2:${var.aws_region}:${var.account_id}:instance/${var.instance_id}",
      "arn:aws:ssm:${var.aws_region}::document/AWS-RunShellScript",
    ]
  }
  statement {
    sid       = "SsmStatus"
    effect    = "Allow"
    actions   = ["ssm:GetCommandInvocation", "ssm:DescribeInstanceInformation"]
    resources = ["*"]
  }
  statement {
    sid       = "StsWhoAmI"
    effect    = "Allow"
    actions   = ["sts:GetCallerIdentity"]
    resources = ["*"]
  }
  # CI builds the app image and pushes it to ECR; the box only pulls. ECR auth is
  # account-wide by API design - GetAuthorizationToken takes no resource, so it
  # cannot be scoped to a single repository.
  statement {
    sid       = "EcrAuth"
    effect    = "Allow"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"]
  }
  # Push (and read back) ONLY this app's repo. BatchGetImage + GetDownloadUrlForLayer
  # are not optional extras: buildx's registry layer cache IMPORTS from the :buildcache
  # tag, so without read access every build silently misses the cache and rebuilds from
  # scratch.
  statement {
    sid    = "EcrPush"
    effect = "Allow"
    actions = [
      "ecr:BatchCheckLayerAvailability", "ecr:InitiateLayerUpload",
      "ecr:UploadLayerPart", "ecr:CompleteLayerUpload",
      "ecr:PutImage", "ecr:BatchGetImage",
      "ecr:GetDownloadUrlForLayer",
    ]
    resources = [var.ecr_repo_arn]
  }
}

# ── fargate: broad. `terraform apply` refreshes (reads) the whole stack, and writes only
#    to this app's ECR, ECS, SSM, logs and task roles. ──
data "aws_iam_policy_document" "fargate" {
  count = var.mode == "fargate" ? 1 : 0

  statement {
    sid       = "TfStateList"
    effect    = "Allow"
    actions   = ["s3:ListBucket"]
    resources = ["arn:aws:s3:::${local.tfstate_bucket}"]
  }
  statement {
    sid       = "TfStateObjects"
    effect    = "Allow"
    actions   = ["s3:GetObject", "s3:PutObject"]
    resources = ["arn:aws:s3:::${local.tfstate_bucket}/*"]
  }
  statement {
    sid       = "TfLock"
    effect    = "Allow"
    actions   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem", "dynamodb:DescribeTable"]
    resources = ["arn:aws:dynamodb:${var.aws_region}:${var.account_id}:table/${local.tflock_table}"]
  }
  statement {
    sid    = "TerraformRefreshRead"
    effect = "Allow"
    actions = [
      "sts:GetCallerIdentity",
      "ec2:Describe*",
      "ecs:Describe*",
      "ecs:List*",
      "ecr:Describe*",
      "ecr:List*",
      "ecr:GetRepositoryPolicy",
      "ecr:GetLifecyclePolicy",
      "elasticloadbalancing:Describe*",
      "rds:Describe*",
      "rds:ListTagsForResource",
      "application-autoscaling:Describe*",
      "servicediscovery:Get*",
      "servicediscovery:List*",
      "logs:Describe*",
      "logs:ListTagsForResource",
      "ssm:DescribeParameters",
      "acm:Describe*",
      "acm:List*",
      "route53:Get*",
      "route53:List*",
      "iam:GetRole",
      "iam:GetRolePolicy",
      "iam:ListRolePolicies",
      "iam:ListAttachedRolePolicies",
      "iam:GetPolicy",
      "iam:GetPolicyVersion",
      "iam:GetOpenIDConnectProvider",
      "iam:ListInstanceProfilesForRole",
    ]
    resources = ["*"]
  }
  statement {
    sid       = "EcrAuth"
    effect    = "Allow"
    actions   = ["ecr:GetAuthorizationToken"]
    resources = ["*"]
  }
  statement {
    sid    = "EcrPushPull"
    effect = "Allow"
    actions = [
      "ecr:BatchCheckLayerAvailability",
      "ecr:InitiateLayerUpload",
      "ecr:UploadLayerPart",
      "ecr:CompleteLayerUpload",
      "ecr:PutImage",
      "ecr:BatchGetImage",
      "ecr:GetDownloadUrlForLayer",
      "ecr:TagResource",
    ]
    resources = [local.ecr_repo_arn]
  }
  statement {
    sid    = "EcsRegisterTaskDef"
    effect = "Allow"
    actions = [
      "ecs:RegisterTaskDefinition",
      "ecs:DeregisterTaskDefinition",
    ]
    resources = ["*"]
  }
  statement {
    sid    = "EcsRollService"
    effect = "Allow"
    actions = [
      "ecs:UpdateService",
      "ecs:TagResource",
    ]
    resources = [local.ecs_service_arn, local.ecs_cluster_arn, local.ecs_taskdef_arn]
  }
  statement {
    sid       = "PassTaskRoles"
    effect    = "Allow"
    actions   = ["iam:PassRole"]
    resources = local.task_role_arns
    condition {
      test     = "StringEquals"
      variable = "iam:PassedToService"
      values   = ["ecs-tasks.amazonaws.com"]
    }
  }
  statement {
    sid    = "SsmAppParams"
    effect = "Allow"
    actions = [
      "ssm:GetParameter",
      "ssm:GetParameters",
      "ssm:PutParameter",
      "ssm:DeleteParameter",
      "ssm:AddTagsToResource",
      "ssm:RemoveTagsFromResource",
      "ssm:ListTagsForResource",
    ]
    resources = [local.ssm_param_arn]
  }
  statement {
    sid    = "LogsManageGroup"
    effect = "Allow"
    actions = [
      "logs:CreateLogGroup",
      "logs:PutRetentionPolicy",
      "logs:TagResource",
    ]
    resources = [local.log_group_arn]
  }
}
