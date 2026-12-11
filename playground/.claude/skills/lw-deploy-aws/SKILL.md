---
name: lw-deploy-aws
description: Use to deploy, plan, roll back or set up an `aws` target, that is ECS Fargate behind the shared ALB or one EC2 box, from the Terraform that ships in the deploy module. Covers `lw deploy plan|apply|rollback` for such a target, the S3 state backend with its DynamoDB lock, the local state refusal, and the ECS wait. Not for reading what runs now, which is `lw-deploy-status`.
---

# Deploy to an aws target

```bash
lw deploy plan aws --image <account>.dkr.ecr.<region>.amazonaws.com/app:v42 --digest sha256:<64 hex>
lw deploy apply aws --image <...>:v42 --digest sha256:<64 hex>
lw deploy rollback aws --to v41
```

## What the target does

1. It copies the module's Terraform roots (`fargate`, `ec2`, `cluster`, `modules`) into
   `.lw/deploy/<target>/`, or the folder that `terraformSource` names.
2. It refuses to run when that folder, or the source root, holds `terraform.tfstate`. State
   lives in S3 only.
3. `terraform init` with the S3 backend: `state.bucket`, the key `<target>/<mode>/terraform.tfstate`,
   the DynamoDB lock table `<project>-tflock` (or `state.lockTable`), encryption on. Without
   `state.bucket` the target refuses to plan.
4. `terraform plan` with `app_name`, `aws_region`, the image pinned as `repo@digest`, and the
   release env as `app_secrets`. Variables reach Terraform through a mode 0600 var file in a
   temp folder, never the command line. The plan file holds those values, so the target reads
   it into memory and deletes its temp folder before `plan` returns.
5. `apply` writes the plan to a new private temp folder, runs it, and deletes the folder. Fargate: the target waits until the ECS deployment is
   `COMPLETED` and every task runs the build digest. A `FAILED` deployment (the circuit breaker)
   stops with `deploy.rollout.unhealthy`. ec2 mode: after Terraform, the app rolls out on the
   box with compose over SSH, as `lw-deploy-compose-ssh` describes.

## Procedure for a refusal

1. `deploy.aws.local-state`: move the state into the bucket with
   `terraform -chdir=<folder> init -migrate-state` and the backend values above, check it, then
   delete the local file. Never commit a state file. It holds the database password.
2. `deploy.aws.state`: set `state.bucket` in `[targets.<name>.state]`. Create the bucket
   (versioning on, public access off) and the lock table (key `LockID`, string) once per account.
3. `deploy.rollout.terraform`: read the Terraform error in the message. Nothing in ECS changed
   when apply failed before the service update.

## Setup

- Credentials sit in `deploy.target.drivers.aws`: `region`, and `accessKeyId` with
  `secretAccessKey`, or none for the default AWS credential chain.
- Settings sit in `[targets.<name>]` with `driver = "aws"`: `mode`, `state`, `vars`, `wait`,
  and for ec2 mode `sshHost` and `services`.

## Product facts

Facts about one project sit in `deploy/targets/<target>.md` in the project's harness adapter
folder. No adapter means no product facts are known. Say that, and do not invent them.
