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

variable "instance_type" {
  type        = string
  default     = "t3.small"
  description = "EC2 instance type."
}

variable "root_volume_gb" {
  type        = number
  default     = 20
  description = "Root EBS volume size (gp3)."
}

variable "db_instance_class" {
  type        = string
  default     = "db.t4g.micro"
  description = "RDS instance class."
  # Graviton by default: the same 1 GB and 2 vCPU as db.t3.micro at a lower price. RDS
  # hides the CPU architecture, so nothing else changes. Keep it equal to
  # terraform.tfvars.example: a default that differs from the example is a trap for a
  # caller who leaves the key out.
  #
  # This default applies only to a NEW stack. On an EXISTING one, PIN the class in the
  # target `vars`. A default that differs from the running class RESIZES the live DB on
  # the next apply that leaves the key out.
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

variable "domain" {
  type        = string
  default     = ""
  description = "Optional public domain (→ https://domain in public_url; else http://EIP)."
}

variable "db_password" {
  type        = string
  default     = ""
  sensitive   = true
  description = "Master password. Empty (default) → Terraform generates and owns it (normal case). To adopt an already-live database, supply it through TF_VAR_db_password (env) for that one apply, or through a gitignored *.auto.tfvars file. Never commit it (see modules/rds/variables.tf)."
}

variable "skip_final_snapshot" {
  type        = bool
  default     = true
  description = "Skip the final snapshot on destroy/replace. Set false for stacks holding real data."
}

variable "final_snapshot_identifier" {
  type        = string
  default     = ""
  description = "Identifier for the forced final snapshot when skip_final_snapshot=false (empty → none). Set it when you retire a private RDS after a move to a shared cluster, so AWS snapshots the old RDS before it drops it."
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

    Switching "" → "<name>" on a LIVE project plans a DESTROY of its local RDS, and
    var.skip_final_snapshot defaults to true, so by default there is no snapshot and no
    undo. Move the data first: snapshot, copy, verify, and only then retire the old
    instance (see db_migrating).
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

variable "web_ingress_cidrs" {
  type        = list(string)
  default     = ["0.0.0.0/0"]
  description = "The IPv4 source ranges of the rules on ports 80 and 443. With caddy.cloudflareOnly, the `aws` deploy target passes the IPv4 ranges of cloudflare-ips.json."

  validation {
    condition     = length(var.web_ingress_cidrs) > 0 && alltrue([for c in var.web_ingress_cidrs : can(cidrnetmask(c))])
    error_message = "web_ingress_cidrs must hold one IPv4 range or more. An empty list closes ports 80 and 443 to every peer."
  }
}

variable "ssh_cidrs" {
  type        = list(string)
  default     = []
  description = "The IPv4 source ranges of the rule on port 22, for the compose rollout over SSH. An empty list creates no rule."

  validation {
    condition     = alltrue([for c in var.ssh_cidrs : can(cidrnetmask(c)) && can(regex("/([89]|[12][0-9]|3[0-2])$", c))])
    error_message = "ssh_cidrs must hold IPv4 ranges with a prefix of /8 or longer: port 22 never opens to a wide range such as 0.0.0.0/0 or 0.0.0.0/1."
  }
}

variable "deploy_ssh_public_key" {
  type        = string
  default     = ""
  description = "One ssh-ed25519 public key line, or empty. With a key, the first boot of a new box creates user deploy with it. A change does not reach a live box."

  validation {
    condition     = var.deploy_ssh_public_key == "" || can(regex("^ssh-ed25519 [A-Za-z0-9+/]+=*( [A-Za-z0-9@._+-]+)?$", var.deploy_ssh_public_key))
    error_message = "deploy_ssh_public_key must be empty or one ssh-ed25519 key line: the key type, the base64 key and an optional comment of letters, digits and @._+-"
  }
}
