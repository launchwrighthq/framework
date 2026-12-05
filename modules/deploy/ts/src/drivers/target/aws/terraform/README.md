# Terraform of the aws target

The `aws` deploy target copies this folder into `.lw/deploy/<target>/` and runs one root from
there.
Run Terraform by hand only to repair state.

## Roots

| Root | What it holds |
|---|---|
| `fargate/` | network, RDS, SSM secrets, ECR, the ECS Fargate service, and the ALB (its own or a member of a shared ALB) |
| `ec2/` | network, RDS, and one Ubuntu box with Docker and an Elastic IP |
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

## Outputs the target reads

- `fargate`: `ecs_cluster`, `ecs_service`. The status reads the ECS tasks of that service.
- `ec2`: `eip`, the SSH host of the box when the target sets no `sshHost`.

## Notes

- The `cicd` module and `github_oidc.tf` are optional CI paths (CodeBuild or GitHub OIDC).
  `ci_provider` in `vars` selects one of them.
- `cluster/` is a separate root because a member's `terraform destroy` must never remove the
  shared database. A member joins with `db_cluster = "<name>"` and `modules/db-member` creates its
  own database and role on the shared instance, in the member's state.
