# Terraform of the aws target

The `aws` deploy target copies this folder into `.lw/deploy/<target>/` and runs one root from
there.
Run Terraform by hand only to repair state.

## Roots

| Root | What it holds |
|---|---|
| `fargate/` | network, RDS, SSM secrets, ECR, the ECS Fargate service, and the ALB (its own or a member of a shared ALB) |
| `ec2/` | network, RDS, and one Ubuntu 24.04 box with Docker, an encrypted root volume and an Elastic IP |
| `cluster/` | the shared resources of a cluster of projects (a shared RDS instance), in its own state |
| `modules/` | the modules the roots use: `network`, `rds`, `ecr`, `secrets`, `ec2`, `fargate`, `cluster-db`, `db-member`, `cluster-alb`, `alb-member`, `cicd`, `deploy-policy` |

## State

- Each root has a partial S3 backend: `terraform { backend "s3" {} }`.
- The target fills it at `terraform init`: `bucket` from `state.bucket`, the key
  `<target>/<mode>/terraform.tfstate`, the DynamoDB lock table `<project>-tflock` and
  `encrypt=true`.
- The target refuses to run when the work folder or this folder holds `terraform.tfstate`.
- The RDS master password is a `random_password` and lives in state only. Keep the bucket
  private, encrypted and versioned.

## Variables

The target always passes `app_name` and `aws_region`. For `fargate` it also passes `image` (the
build pinned as `repo@sha256:...`) and `app_secrets` (the release env, stored as SSM SecureString
parameters). `vars` in the target settings adds any other variable of the root, for example
`desired_count`, `domain`, `edge`, `alb_cluster` or `db_cluster`.

The `ec2` root takes three variables for the access to the box:

| Variable | Default | Rule |
|---|---|---|
| `web_ingress_cidrs` | `["0.0.0.0/0"]` | The IPv4 source ranges of the rules on ports 80 and 443. An empty list is refused at plan. With `caddy.cloudflareOnly`, the target passes the IPv4 ranges of `cloudflare-ips.json`. |
| `ssh_cidrs` | `[]` | The IPv4 source ranges of a rule on port 22. An empty list creates no rule. `0.0.0.0/0` is refused at plan. |
| `deploy_ssh_public_key` | `""` | One `ssh-ed25519` key line, or empty. Another form is refused at plan. |

With a key, the first boot of a new box creates user `deploy` in group `docker` with the key,
installs `amazon-ecr-credential-helper` with a Docker config for the registry of the account, and
creates `/etc/<app_name>` (mode 0750, group `deploy`) and `/srv/<app_name>`. The target refuses to
plan (`deploy.aws.ssh`) when the key or `ssh_cidrs` is empty and it has no `sshHost`.

## Outputs the target reads

- `fargate`: `ecs_cluster`, `ecs_service`. The status reads the ECS tasks of that service.
- `ec2`: `eip`, the SSH host of the box when the target sets no `sshHost`.

## Outputs for the project

- `ec2`: `instance_role_name` (the IAM role of the box), `vpc_id` and `box_subnet_id`. A project
  attaches its own grants and resources to them.

## Notes

- The image of the `ec2` box follows the architecture that `aws_ec2_instance_type` reports for
  `instance_type`. The instance ignores a change of `ami`, `user_data` and
  `root_block_device[0].encrypted`, so a plan never replaces a live box for them. Replace the box
  on purpose with `terraform apply -replace=module.ec2.aws_instance.app`.
- The CI policy of the `ec2` root (`modules/deploy-policy`, mode `ec2`) holds the statement
  `TerraformRefreshRead`, so the CI role can run `terraform plan` of the root.

- The `cicd` module and `github_oidc.tf` are optional CI paths (CodeBuild or GitHub OIDC).
  `ci_provider` in `vars` selects one of them.
- `cluster/` is a separate root because a member's `terraform destroy` must never remove the
  shared database. A member joins with `db_cluster = "<name>"` and `modules/db-member` creates its
  own database and role on the shared instance, in the member's state.
