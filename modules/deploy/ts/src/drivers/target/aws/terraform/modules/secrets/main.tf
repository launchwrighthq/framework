# Secrets: one SecureString SSM parameter per entry, under /<app_name>/<NAME>.
# The fargate task definition references these by ARN in its `secrets` block so the
# values never appear in the task def or in CloudWatch. (EC2 ships secrets in .env
# instead, so it doesn't use this module.)

resource "aws_ssm_parameter" "this" {
  # The values are sensitive, but the NAMES (map keys) are not - unwrap just the keys
  # so they can be used as for_each instance keys; the value stays sensitive.
  for_each = toset(nonsensitive(keys(var.secrets)))

  name  = "/${var.app_name}/${each.key}"
  type  = "SecureString"
  value = var.secrets[each.key]

  tags = merge(var.tags, { Name = "${var.app_name}-${each.key}" })
}
