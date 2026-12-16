---
name: lw-deploy-aws
description: Use to deploy, plan, roll back or set up an `aws` target, that is ECS Fargate behind the shared ALB or one EC2 box, from the Terraform that ships in the deploy module. Covers `lw deploy plan|apply|rollback` for such a target, where its Terraform state lives (the S3 backend with a DynamoDB lock, or the state driver of `state.driver` with a lock file and mirrors), `lw deploy state status|restore`, the local state refusal, and the ECS wait. Not for reading what runs now, which is `lw-deploy-status`.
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
   never lives in a local file of the root.
3. `terraform init` against the store of `[targets.<name>.state]`:
   - No `state.driver`: the S3 backend with `state.bucket`, the key
     `<target>/<mode>/terraform.tfstate` (or `state.key`), the DynamoDB lock table
     `<project>-tflock` (or `state.lockTable`), encryption on. Without `state.bucket` the target
     refuses to plan. Every old config has this shape, and it keeps its store. A key of a state
     driver here, such as `lock`, fails with `deploy.state.config`: set `state.driver` first.
   - `state.driver` set (`aws`, `s3`, `digitalocean`, `hcp` or `local`): the target writes the
     block of that driver into the work folder as `lw_state_override.tf.json`. The default key is
     `<project>/<target>/<mode>.tfstate`. The `aws` driver locks with a lock file in the bucket
     (`lock = "lockfile"`, the default, needs Terraform 1.10 or later), or with
     `lock = "dynamodb"` and `lockTable`. The `s3` and `digitalocean` drivers lock with a lock
     file too, unless `lock = "none"`.
   - `state.mirrors`: after `init` the plan copies the state to each mirror, and after `apply`
     the new state. An object store mirror seals each copy with `TFSTATE_SEAL_KEY`, or with the
     key that `sealCurrent` names in the key ring of `sealKeys`.
   - The store keys and the seal key come from the run key set: `.env.ci` or the file of
     `--env-file`, then `LW_CI_SECRETS`, then the shell. `plan`, `apply` and `rollback` name a
     target, so no `<KEY>_<ENVIRONMENT>` key replaces a base key there.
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
4. `deploy.state.terraform-version`: install Terraform 1.10 or later, or set
   `lock = "dynamodb"` with a `lockTable`.
5. `deploy.state.empty-primary`: the store holds no resources, and a mirror does. A changed
   driver, key or bucket is the usual cause. Fix the `state` table, or run the restore command
   that the message names. Pass `--allow-empty-state` only for a deliberate new start.
6. `deploy.state.seal-key`: set `TFSTATE_SEAL_KEY` (32 bytes in base64) in `.env.ci` and in the
   secret store. Keep one copy offline: a mirror copy does not open without it.
7. Another `deploy.state` code: the section "Terraform state" of the deploy README lists each one.

## State commands

```bash
lw deploy state status <target>
lw deploy state restore <target> --root <mode> --from <mirror> [--serial <n>] [--force]
lw deploy state restore <target> --root <mode> --file <path>
```

`status` compares the primary with each mirror, prints the time of each mirror's newest copy and
changes nothing. `restore` pushes a mirror copy or a file to the primary with
`terraform state push -`, after a confirmation. The restored state gets the next serial above the
primary and every mirror, so each store sees it as the newest version. To move the
state to another store: add a mirror, run a plan, change `state` to the new store, then restore
from the mirror.

## Setup

- Credentials sit in `deploy.target.drivers.aws`: `region`, and `accessKeyId` with
  `secretAccessKey`, or none for the default AWS credential chain.
- Settings sit in `[targets.<name>]` with `driver = "aws"`: `mode`, `state`, `vars`, `wait`,
  and for ec2 mode `sshHost` and `services`.

## Product facts

Facts about one project sit in `deploy/targets/<target>.md` in the project's harness adapter
folder. No adapter means no product facts are known. Say that, and do not invent them.
