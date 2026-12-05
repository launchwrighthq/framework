# Shared ALB - ONE internet-facing Application Load Balancer fronting many projects, each
# a MEMBER that attaches its OWN target group + a host-header listener rule (see the
# alb-member module). The listener's DEFAULT action is a fixed-response 404, so an unrouted Host
# gets a clean 404 - never a random member.
#
# Owned by the cluster stack's OWN state, never a member's: a member's `terraform destroy`
# must not be able to reach it. Discovered by members via the name `${prefix}-${cluster}-alb`
# and the `${prefix}:cluster` tag (same discovery contract as modules/cluster-db).

locals {
  name  = "${var.prefix}-${var.cluster_name}"
  tags  = merge(var.tags, { "${var.prefix}:cluster" = var.cluster_name })
  https = var.alb_domain != "" # domain set → HTTPS:443 (+ HTTP→HTTPS redirect); else plain HTTP:80.
}

# ALB SG - public 80/443 in, all out. Members admit THIS SG on their own app SG's container
# port (the member module owns that rule); the ALB reaches those targets via its egress.
resource "aws_security_group" "alb" {
  name        = "${local.name}-alb"
  description = "${local.name} shared ALB (HTTP/HTTPS in)"
  vpc_id      = var.vpc_id
  tags        = merge(local.tags, { Name = "${local.name}-alb" })
}

resource "aws_security_group_rule" "alb_http" {
  type              = "ingress"
  security_group_id = aws_security_group.alb.id
  protocol          = "tcp"
  from_port         = 80
  to_port           = 80
  cidr_blocks       = ["0.0.0.0/0"]
  description       = "HTTP"
}

resource "aws_security_group_rule" "alb_https" {
  type              = "ingress"
  security_group_id = aws_security_group.alb.id
  protocol          = "tcp"
  from_port         = 443
  to_port           = 443
  cidr_blocks       = ["0.0.0.0/0"]
  description       = "HTTPS"
}

resource "aws_security_group_rule" "alb_egress" {
  type              = "egress"
  security_group_id = aws_security_group.alb.id
  protocol          = "-1"
  from_port         = 0
  to_port           = 0
  cidr_blocks       = ["0.0.0.0/0"]
  description       = "all out (to member target groups)"
}

resource "aws_lb" "this" {
  name               = "${local.name}-alb"
  load_balancer_type = "application"
  internal           = false
  security_groups    = [aws_security_group.alb.id]
  subnets            = var.subnet_ids
  # The `${prefix}:cluster` tag (from local.tags) lets a lookup by tag find the cluster.
  tags = merge(local.tags, { Name = "${local.name}-alb" })
}

# ACM cert lookup - an EXISTING issued cert (created out-of-band), not created here. Mirrors
# modules/fargate's lookup. Only needed for the HTTPS listener (domain set).
data "aws_acm_certificate" "default" {
  count       = local.https ? 1 : 0
  domain      = var.alb_domain
  statuses    = ["ISSUED"]
  most_recent = true
}

# HTTPS default listener (domain set): default action 404. Members add host-header rules
# that forward to their own target group; an unmatched Host falls through to this 404.
resource "aws_lb_listener" "https" {
  count             = local.https ? 1 : 0
  load_balancer_arn = aws_lb.this.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-2016-08"
  certificate_arn   = data.aws_acm_certificate.default[0].arn

  default_action {
    type = "fixed-response"
    fixed_response {
      content_type = "text/plain"
      message_body = "404 Not Found"
      status_code  = "404"
    }
  }
}

# HTTP→HTTPS redirect (domain set): port 80 permanently redirects to 443.
resource "aws_lb_listener" "http_redirect" {
  count             = local.https ? 1 : 0
  load_balancer_arn = aws_lb.this.arn
  port              = 80
  protocol          = "HTTP"

  default_action {
    type = "redirect"
    redirect {
      port        = "443"
      protocol    = "HTTPS"
      status_code = "HTTP_301"
    }
  }
}

# HTTP default listener (NO domain): the whole ALB is plain HTTP:80, default 404. Members
# add host-header rules on port 80 instead.
resource "aws_lb_listener" "http" {
  count             = local.https ? 0 : 1
  load_balancer_arn = aws_lb.this.arn
  port              = 80
  protocol          = "HTTP"

  default_action {
    type = "fixed-response"
    fixed_response {
      content_type = "text/plain"
      message_body = "404 Not Found"
      status_code  = "404"
    }
  }
}
