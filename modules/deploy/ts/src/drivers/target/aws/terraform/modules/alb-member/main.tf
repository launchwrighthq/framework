# ALB member - this project's slice of a SHARED Application Load Balancer: its OWN target
# group, a host-header listener rule routing its domain to that TG, and its OWN ACM cert
# attached to the shared HTTPS listener for SNI. The shared ALB itself belongs to the
# cluster stack (modules/cluster-alb); this module only ATTACHES to its listener.
#
# Pure, var-driven module: the shared listener ARN + this member's cert ARN arrive as
# INPUTS. The fargate root discovers the shared ALB by the `${prefix}:cluster`
# tag and looks up the member's cert, then passes both here. This differs from db-member,
# which discovers the shared RDS INTERNALLY - the ALB listener/cert are cleaner as root
# inputs (the listener arn is a cluster-stack output; the cert is a per-project ACM lookup
# the root already knows how to do), so this module stays free of `data` lookups.

locals {
  tags = merge(var.tags, { "${var.cluster_prefix}:cluster" = var.cluster_name })

  # Deterministic, unique-ish listener-rule priority from a hash of the app name
  # (1000..44999), overridable via var.alb_rule_priority. Keeps two members from colliding
  # on a fixed priority without a central registry; set the override if a hash collision
  # ever occurs. `%` binds tighter than `+`, so this is 1000 + (hash % 44000).
  priority = coalesce(var.alb_rule_priority, 1000 + parseint(substr(sha256(var.app_name), 0, 8), 16) % 44000)
}

# ── This member's target group (the ECS service registers into it) ─────────────────
# target_type = "ip": Fargate awsvpc tasks register by IP. The health check mirrors
# modules/fargate's aws_lb_target_group.app exactly. The cluster tag lets a lookup by
# tag find member target groups too.
resource "aws_lb_target_group" "member" {
  # Distinct from fargate's "${app}-tg", so both exist while a project moves between ALBs (32-char TG cap → app_name ≤ 22 chars)
  name        = "${var.app_name}-shared-tg"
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

  tags = merge(local.tags, { Name = "${var.app_name}-shared-tg" })
}

# ── Host-header rule on the shared listener → this member's target group ──────────────
# The rule lives HERE, not in the cluster stack: the cluster cannot know its members, and a
# member leaving must take its own rule with it (mirrors db-member owning its own SG rule).
resource "aws_lb_listener_rule" "member" {
  listener_arn = var.cluster_listener_arn
  priority     = local.priority

  condition {
    host_header {
      values = [var.member_domain]
    }
  }

  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.member.arn
  }

  tags = merge(local.tags, { Name = var.app_name })
}

# ── SNI cert on the shared HTTPS listener ────────────────────────────────────────────
# Attaches this member's cert to the shared 443 listener so it can terminate TLS for the
# member's own domain. Skipped when member_cert_arn == "" - a no-domain cluster runs a
# plain HTTP:80 listener, which has no cert to attach.
resource "aws_lb_listener_certificate" "member" {
  count           = var.member_cert_arn == "" ? 0 : 1
  listener_arn    = var.cluster_listener_arn
  certificate_arn = var.member_cert_arn
}
