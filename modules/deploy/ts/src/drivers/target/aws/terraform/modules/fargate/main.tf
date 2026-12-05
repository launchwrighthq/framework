# Fargate target - the multi-instance, ALB-fronted deployment:
#   (the ECR repo it pulls from lives in ../ecr - shared with the ec2 target)
#   ECS cluster + CloudWatch log group
#   task execution role (ECR pull + read /<app>/* SSM secrets + logs) and task role
#   Fargate task definition (cpu/memory, container_port, healthcheck, env + secrets)
#   ALB + target group (health check GET /health) + listener (443+ACM if domain else 80)
#   ECS service (desired_count replicas, awsvpc in app subnets, SG allows ALB→port)

data "aws_caller_identity" "current" {}

locals {
  use_alb             = contains(["alb", "both"], var.edge)
  use_apigw           = contains(["both", "apigw"], var.edge)
  use_shared_alb      = var.enable_shared_alb
  https               = var.domain != "" # ALB HTTPS:443 when a domain is set (else HTTP:80)
  apigw_custom_domain = local.use_apigw && var.domain != ""
  # An existing ACM cert (looked up, not created) is needed for ALB-HTTPS or the API
  # Gateway custom domain - the same cert serves both.
  need_cert = (local.use_alb && local.https) || local.apigw_custom_domain

  # Target groups the ECS service registers into, keyed by role. The KEYS ("dedicated",
  # "shared") MUST be known at plan time for for_each - so each gates on a plan-time-known bool
  # (local.use_alb / local.use_shared_alb, both from tfvars), NOT on the target-group ARNs,
  # which are known-after-apply. Keying "shared" on `arn != null` would make the map unknown-
  # keyed → for_each errors at plan on TF 1.5–1.8 (unknown-value refinement only rescues it on
  # ≥1.9); the ARN is fine as the VALUE (values may be unknown). The dedicated ALB TG (edge
  # alb/both) and the shared cluster ALB TG can both be present at once, while a project
  # moves between the two ALBs.
  service_target_groups = merge(
    local.use_alb ? { dedicated = aws_lb_target_group.app[0].arn } : {},
    local.use_shared_alb ? { shared = var.shared_target_group_arn } : {},
  )
}

# ── Cluster + logs ───────────────────────────────────────────────────────────
# The ECR repo lives in ../ecr (it arrives as var.ecr_repo_url): the ec2 root pulls
# from the SAME repo, so this module does not own it.
resource "aws_ecs_cluster" "app" {
  name = var.app_name
  tags = merge(var.tags, { Name = var.app_name })
}

resource "aws_cloudwatch_log_group" "app" {
  name              = "/ecs/${var.app_name}"
  retention_in_days = 14
  tags              = merge(var.tags, { Name = var.app_name })
}

# ── IAM: task execution role (infra pulls image, reads secrets, writes logs) ──
data "aws_iam_policy_document" "ecs_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "exec" {
  name               = "${var.app_name}-ecs-exec"
  assume_role_policy = data.aws_iam_policy_document.ecs_assume.json
  tags               = merge(var.tags, { Name = "${var.app_name}-ecs-exec" })
}

resource "aws_iam_role_policy_attachment" "exec_managed" {
  role       = aws_iam_role.exec.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

# Read the app's SecureString SSM secrets (and decrypt them) at task start.
resource "aws_iam_role_policy" "exec_secrets" {
  count = length(var.secrets_params) > 0 ? 1 : 0

  name = "${var.app_name}-read-secrets"
  role = aws_iam_role.exec.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["ssm:GetParameters", "ssm:GetParameter"]
        Resource = values(var.secrets_params)
      },
      {
        Effect   = "Allow"
        Action   = ["kms:Decrypt"]
        Resource = "*"
      }
    ]
  })
}

# ── IAM: task role (the app's own runtime identity) ──────────────────────────
resource "aws_iam_role" "task" {
  name               = "${var.app_name}-ecs-task"
  assume_role_policy = data.aws_iam_policy_document.ecs_assume.json
  tags               = merge(var.tags, { Name = "${var.app_name}-ecs-task" })
}

# ── Task definition ──────────────────────────────────────────────────────────
resource "aws_ecs_task_definition" "app" {
  family                   = var.app_name
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.task_cpu
  memory                   = var.task_memory
  execution_role_arn       = aws_iam_role.exec.arn
  task_role_arn            = aws_iam_role.task.arn

  container_definitions = jsonencode([
    {
      name      = var.app_name
      image     = var.image != "" ? var.image : "${var.ecr_repo_url}:${var.image_tag}"
      essential = true

      portMappings = [
        {
          containerPort = var.container_port
          protocol      = "tcp"
        }
      ]

      environment = [for k, v in var.environment : { name = k, value = v }]
      secrets     = [for k, arn in var.secrets_params : { name = k, valueFrom = arn }]

      logConfiguration = {
        logDriver = "awslogs"
        options = {
          "awslogs-group"         = aws_cloudwatch_log_group.app.name
          "awslogs-region"        = var.aws_region
          "awslogs-stream-prefix" = "app"
        }
      }

      healthCheck = {
        # node:22 has global fetch - avoids needing curl/wget in the image.
        command     = ["CMD-SHELL", "node -e \"fetch('http://localhost:${var.container_port}/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))\""]
        interval    = 30
        timeout     = 5
        retries     = 3
        startPeriod = 30
      }
    }
  ])

  tags = merge(var.tags, { Name = var.app_name })
}

# ── ALB + target group + listener (edge = alb/both) ──────────────────────────
resource "aws_lb" "app" {
  count              = local.use_alb ? 1 : 0
  name               = "${var.app_name}-alb"
  load_balancer_type = "application"
  internal           = false
  security_groups    = [var.alb_sg_id]
  subnets            = var.subnet_ids
  tags               = merge(var.tags, { Name = "${var.app_name}-alb" })
}

resource "aws_lb_target_group" "app" {
  count       = local.use_alb ? 1 : 0
  name        = "${var.app_name}-tg"
  port        = var.container_port
  protocol    = "HTTP"
  vpc_id      = var.vpc_id
  target_type = "ip"

  health_check {
    path                = "/health"
    protocol            = "HTTP"
    matcher             = "200"
    interval            = 30
    timeout             = 5
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }

  tags = merge(var.tags, { Name = "${var.app_name}-tg" })
}

# ACM cert lookup - for the ALB HTTPS listener and/or the API Gateway custom domain.
data "aws_acm_certificate" "app" {
  count       = local.need_cert ? 1 : 0
  domain      = var.domain
  statuses    = ["ISSUED"]
  most_recent = true
}

resource "aws_lb_listener" "https" {
  count             = local.use_alb && local.https ? 1 : 0
  load_balancer_arn = aws_lb.app[0].arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-2016-08"
  certificate_arn   = data.aws_acm_certificate.app[0].arn

  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.app[0].arn
  }
}

resource "aws_lb_listener" "http" {
  count             = local.use_alb && !local.https ? 1 : 0
  load_balancer_arn = aws_lb.app[0].arn
  port              = 80
  protocol          = "HTTP"

  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.app[0].arn
  }
}

# ── ECS service ──────────────────────────────────────────────────────────────
resource "aws_ecs_service" "app" {
  name            = var.app_name
  cluster         = aws_ecs_cluster.app.id
  task_definition = aws_ecs_task_definition.app.arn
  desired_count   = var.desired_count
  launch_type     = "FARGATE"

  # Fail a bad rollout fast instead of retrying forever. Without this, a task def that
  # crashloops (an image that exits non-zero on boot) is retried indefinitely.
  # `rollback` reverts the service to the last working task def.
  #
  # Prod stays up either way: ECS defaults to minimum_healthy_percent=100, so old tasks are
  # never stopped until new ones are healthy. What this adds is a bounded, self-healing FAILURE.
  #
  # NOTE: rollback makes a failed deploy look *stable* to `aws ecs wait services-stable`: the
  # service is stable, but on the PREVIOUS task def. A deploy must therefore check the
  # SERVING IMAGE, not stability. The `aws` deploy target does: after apply it checks that
  # every running task reports the built digest.
  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  network_configuration {
    subnets          = var.subnet_ids
    security_groups  = [var.app_sg_id]
    assign_public_ip = true # default subnets are public; needed to reach ECR + egress (no NAT)
  }

  # Register the ECS tasks in each active target group: the dedicated ALB TG (edge alb/both)
  # and/or the shared cluster ALB TG (var.shared_target_group_arn - set when the project joins
  # a cluster ALB via alb_cluster). Both exist while a project moves between the two ALBs.
  #
  # IN-PLACE, never a replace: under aws ~> 5.0 aws_ecs_service.load_balancer carries no
  # ForceNew, so adding/removing a target group is a rolling UpdateService (service ARN
  # preserved), NOT a service recreation. load_balancer is a Set, so
  # the for_each map key is cosmetic; the block identity is its content (TG + name + port).
  dynamic "load_balancer" {
    for_each = local.service_target_groups
    content {
      target_group_arn = load_balancer.value
      container_name   = var.app_name
      container_port   = var.container_port
    }
  }

  # API Gateway path (edge both/apigw): register tasks in Cloud Map (SRV carries the port)
  # so the VPC-link integration can reach them without a load balancer. NOTE: under aws ~> 5.0
  # service_registries has NO ForceNew either, so Terraform plans a change here as an in-place
  # UpdateService, not a service replacement. The AWS API has historically restricted changing
  # serviceRegistries on a live service, so still treat an edge change touching this as a
  # maintenance-window action - but at the Terraform level it is NOT a replace.
  dynamic "service_registries" {
    for_each = local.use_apigw ? [1] : []
    content {
      registry_arn   = aws_service_discovery_service.app[0].arn
      container_name = var.app_name
      container_port = var.container_port
    }
  }

  depends_on = [aws_lb_listener.http, aws_lb_listener.https]

  tags = merge(var.tags, { Name = var.app_name })
}

# ── API Gateway HTTP API path (edge = both/apigw) ─────────────────────────────
# No load balancer: API Gateway reaches the tasks through a VPC link into a Cloud Map
# service the ECS service registers into (SRV records carry the container port). This
# replaces the ALB (an hourly charge plus its public IPv4s) with an HTTP API billed per
# request.
#
# Cutover is staged via var.edge: alb → both (API Gateway alongside the ALB; test on the
# execute-api URL, then repoint DNS at aws_apigatewayv2_domain_name.target) → apigw (ALB
# removed). The task keeps assign_public_ip=true for egress (no NAT), so its own IP stays.

resource "aws_service_discovery_private_dns_namespace" "app" {
  count       = local.use_apigw ? 1 : 0
  name        = "${var.app_name}.internal"
  description = "${var.app_name} service discovery (API Gateway VPC-link target)"
  vpc         = var.vpc_id
  tags        = merge(var.tags, { Name = "${var.app_name}-cloudmap" })
}

resource "aws_service_discovery_service" "app" {
  count = local.use_apigw ? 1 : 0
  name  = "app"

  dns_config {
    namespace_id   = aws_service_discovery_private_dns_namespace.app[0].id
    routing_policy = "MULTIVALUE"

    # SRV (not A): conveys the non-standard container port (8080) to API Gateway.
    dns_records {
      type = "SRV"
      ttl  = 10
    }
  }

  # ECS reports task health into Cloud Map; no Route 53 health check of our own.
  health_check_custom_config {
    failure_threshold = 1
  }

  tags = merge(var.tags, { Name = "${var.app_name}-discovery" })
}

resource "aws_apigatewayv2_vpc_link" "app" {
  count              = local.use_apigw ? 1 : 0
  name               = var.app_name
  security_group_ids = [var.vpclink_sg_id]
  subnet_ids         = var.subnet_ids
  tags               = merge(var.tags, { Name = var.app_name })
}

resource "aws_apigatewayv2_api" "app" {
  count         = local.use_apigw ? 1 : 0
  name          = var.app_name
  protocol_type = "HTTP"
  tags          = merge(var.tags, { Name = var.app_name })
}

resource "aws_apigatewayv2_integration" "app" {
  count              = local.use_apigw ? 1 : 0
  api_id             = aws_apigatewayv2_api.app[0].id
  integration_type   = "HTTP_PROXY"
  integration_method = "ANY"
  integration_uri    = aws_service_discovery_service.app[0].arn
  connection_type    = "VPC_LINK"
  connection_id      = aws_apigatewayv2_vpc_link.app[0].id
}

# One integration for every path/method - the app does its own routing.
resource "aws_apigatewayv2_route" "proxy" {
  count     = local.use_apigw ? 1 : 0
  api_id    = aws_apigatewayv2_api.app[0].id
  route_key = "ANY /{proxy+}"
  target    = "integrations/${aws_apigatewayv2_integration.app[0].id}"
}

resource "aws_apigatewayv2_route" "root" {
  count     = local.use_apigw ? 1 : 0
  api_id    = aws_apigatewayv2_api.app[0].id
  route_key = "ANY /"
  target    = "integrations/${aws_apigatewayv2_integration.app[0].id}"
}

resource "aws_apigatewayv2_stage" "default" {
  count       = local.use_apigw ? 1 : 0
  api_id      = aws_apigatewayv2_api.app[0].id
  name        = "$default"
  auto_deploy = true
  tags        = merge(var.tags, { Name = var.app_name })
}

# Custom domain - only when a domain is set. Reuses the SAME existing ACM cert as the ALB.
# The api_mapping binds the domain to the $default stage; repoint DNS at .target to cut over.
resource "aws_apigatewayv2_domain_name" "app" {
  count       = local.apigw_custom_domain ? 1 : 0
  domain_name = var.domain

  domain_name_configuration {
    certificate_arn = data.aws_acm_certificate.app[0].arn
    endpoint_type   = "REGIONAL"
    security_policy = "TLS_1_2"
  }

  tags = merge(var.tags, { Name = var.domain })
}

resource "aws_apigatewayv2_api_mapping" "app" {
  count       = local.apigw_custom_domain ? 1 : 0
  api_id      = aws_apigatewayv2_api.app[0].id
  domain_name = aws_apigatewayv2_domain_name.app[0].id
  stage       = aws_apigatewayv2_stage.default[0].id
}
