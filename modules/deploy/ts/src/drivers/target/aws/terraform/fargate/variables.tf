# The `aws` deploy target always passes app_name and aws_region in its var file.
# The defaults keep `terraform validate` clean.
variable "app_name" {
  type        = string
  default     = "app"
  description = "Stack identity - names & tags every resource."
}

variable "aws_region" {
  type        = string
  default     = "eu-west-1"
  description = "AWS region."
}

variable "db_engine" {
  type        = string
  default     = "postgres"
  description = "'postgres' (single RDS instance, default) or 'aurora' (cluster + writer)."
}

variable "db_engine_version" {
  type        = string
  default     = "16"
  description = "Postgres major version. null → AWS default."
}

variable "db_instance_class" {
  type        = string
  default     = "db.t3.micro"
  description = "RDS instance class."
}

variable "db_storage_gb" {
  type        = number
  default     = 20
  description = "RDS allocated storage (GB)."
}

variable "db_name" {
  type        = string
  default     = "app"
  description = "Initial database name."
}

variable "db_user" {
  type        = string
  default     = "app"
  description = "Master username."
}

variable "skip_final_snapshot" {
  type        = bool
  default     = true
  description = "Skip the final snapshot on destroy/replace. Set false for stacks holding real data. Wired to module.rds: without this variable, skip_final_snapshot=false at retire is undeclared, and Terraform destroys the old RDS with NO final snapshot."
}

variable "final_snapshot_identifier" {
  type        = string
  default     = ""
  description = "Identifier for the forced final snapshot when skip_final_snapshot=false (empty → none). Set it when you retire a private RDS after a move to a shared cluster, so AWS snapshots the old RDS before it drops it."
}

variable "desired_count" {
  type        = number
  default     = 2
  description = "Number of Fargate task replicas."
}

variable "task_cpu" {
  type        = number
  default     = 512
  description = "Fargate task CPU units."
}

variable "task_memory" {
  type        = number
  default     = 1024
  description = "Fargate task memory (MiB)."
}

variable "domain" {
  type        = string
  default     = ""
  description = "Public domain. Set → ACM + HTTPS:443; empty → HTTP:80."
}

variable "edge" {
  type        = string
  default     = "alb"
  description = <<-EOT
    Public ingress edge for the service:
      'alb'   - Application Load Balancer (default; an hourly charge plus its public IPv4s).
      'both'  - ALB *and* API Gateway HTTP API live at once, for a staged cutover
                (test the execute-api URL, repoint DNS at apigw_domain_target, then flip to 'apigw').
      'apigw' - API Gateway HTTP API only (VPC link → Cloud Map; billed per request, no ALB).
      'none'  - NO dedicated edge; the project serves ONLY through a shared cluster ALB
                (requires alb_cluster). Costs least when several projects share one ALB.
    apigw/both need a domain whose external DNS you control (ACM cert reused from the ALB).
  EOT

  validation {
    condition     = contains(["alb", "both", "apigw", "none"], var.edge)
    error_message = "edge must be 'alb', 'both', 'apigw', or 'none'."
  }

  # The cross-variable "at least one public edge" check (edge="none" needs alb_cluster)
  # does NOT live here. On Terraform < 1.9 and OpenTofu < 1.8, a variable `validation`
  # block can reference only its own variable (a cross-variable reference fails at decode).
  # This root allows required_version ">= 1.5" (see providers.tf), so the check is a
  # `precondition` on terraform_data.require_edge in main.tf. That works since 1.5 and
  # fails the plan.
}

variable "image_tag" {
  type        = string
  default     = "latest"
  description = "ECR image tag the service runs when image is empty."
}

variable "image" {
  type        = string
  default     = ""
  description = "The full image reference pinned by digest (repo@sha256:...). The lw deploy aws target sets it. Empty means ecr_repo_url:image_tag."
}

variable "app_secrets" {
  type        = map(string)
  default     = {}
  sensitive   = true
  description = "Secret NAME => value, such as API keys. The `aws` deploy target fills it from the release env. DATABASE_URL is injected automatically."
}

variable "app_environment" {
  type        = map(string)
  default     = {}
  description = "Extra non-secret runtime env for the container. TELEGRAM_UPDATE_MODE=webhook is set automatically."
}

variable "ci_provider" {
  type        = string
  default     = "github"
  description = "Which CI/CD provider owns push-to-main deploys: 'github' (Actions OIDC role), 'aws' (CodeBuild), or 'none'. Set it in the target `vars`, in one place only: a second source that differs reverts it and tears down the pipeline."

  validation {
    condition     = contains(["github", "aws", "none"], var.ci_provider)
    error_message = "ci_provider must be 'github', 'aws', or 'none'."
  }
}

# Both CI providers read github_repo (CodeBuild's source location is repo:<github_repo>),
# so it lives here and not in github_oidc.tf, whose resources often have count = 0.
variable "github_repo" {
  type        = string
  default     = ""
  description = "owner/repo - GitHub OIDC trust subject and CodeBuild source location."
}

variable "github_deploy_branch" {
  type        = string
  default     = "main"
  description = "Branch whose pushes deploy (OIDC trust subject + CodeBuild webhook filter)."
}

variable "create_github_oidc_provider" {
  type        = bool
  default     = true
  description = "Create the account-global GitHub OIDC provider. Set false if it already exists in this account (then it is looked up instead)."
}

variable "github_connection_arn" {
  type        = string
  default     = ""
  description = "ci_provider=aws only: ARN of an existing, already-authorized CodeConnections GitHub connection (create and authorize it once, then reuse it across projects, like the OIDC provider). Empty is fine for github/none."
}

variable "db_cluster" {
  type        = string
  default     = ""
  description = <<-EOT
    Share an RDS instance with other projects instead of running a private one.
      ""        - (default) this project owns its RDS.
      "<name>"  - join cluster <name>: own DATABASE + ROLE + password inside the
                  SHARED instance. Apply the cluster root first.

    Switching "" → "<name>" on a LIVE project DESTROYS its local RDS (skip_final_snapshot
    defaults to true). Move the data first: snapshot, copy, verify, and only then retire
    the old instance (see db_migrating).
  EOT

  validation {
    condition     = var.db_cluster == "" || can(regex("^[a-z][a-z0-9-]*$", var.db_cluster))
    error_message = "db_cluster must be \"\" or kebab-case ([a-z0-9-], starting with a letter)."
  }
}

variable "cluster_prefix" {
  type        = string
  default     = "app"
  description = "Org-wide cluster prefix; must match the cluster stack's `prefix`."
}

variable "alb_cluster" {
  type        = string
  default     = ""
  description = <<-EOT
    Join a shared cluster ALB (fargate only) instead of running a dedicated edge.
      ""        - (default) this project owns its edge per `edge`.
      "<name>"  - attach to cluster <name>'s shared ALB: own target group + a host-header rule
                  for `domain` + an SNI cert. Pair with edge="none" to drop the dedicated ALB.
    For a single project apigw usually costs less. A shared ALB pays off once several
    projects share the fixed cost of one ALB.
  EOT

  validation {
    condition     = var.alb_cluster == "" || can(regex("^[a-z][a-z0-9-]*$", var.alb_cluster))
    error_message = "alb_cluster must be \"\" or kebab-case ([a-z0-9-], starting with a letter)."
  }
}

variable "alb_rule_priority" {
  type        = number
  default     = null
  description = "Explicit listener-rule priority (1-50000) for this member on the shared ALB. null → a deterministic hash of app_name; set only to resolve a rare cross-member collision."
}

variable "db_migrating" {
  type        = bool
  default     = false
  description = <<-EOT
    TRANSIENT: set it only during a move to a shared cluster, and never commit it.
    When true alongside db_cluster="<name>", it keeps module.rds (the old private RDS) at
    count=1, so the old instance and the new cluster member both stay alive (the copy reads
    the old DB and writes the member). The retire applies with this false and drops
    module.rds. database_url still resolves to the member (its ternary keys on db_cluster
    alone), so the app runs on the member while the old RDS stays as a rollback point.
  EOT
}

variable "github_auth" {
  type        = string
  default     = "connection"
  description = "ci_provider=aws only: how CodeBuild authenticates to GitHub - 'connection' (CodeConnections App, default; needs github_connection_arn) or 'token' (a PAT source credential imported once per region out-of-band)."
}
