# EC2 box:
#   • IAM role + instance profile: AmazonSSMManagedInstanceCore (keyless access) + inline
#     read of the private S3 deploy bucket.
#   • S3 deploy bucket (private), named <app>-deploy-<account>: a deploy can put the code
#     tarball and the env file here, and the box pulls them over SSM.
#   • Ubuntu 24.04 instance in the architecture of instance_type: docker + aws-cli +
#     ssm-agent through cloud-init user-data, IMDSv2 required, encrypted gp3 root volume.
#   • With deploy_ssh_public_key: user deploy, the ECR credential helper and the app
#     folders, for the compose rollout over SSH.
#   • Elastic IP: allocated once and associated to the instance.

data "aws_caller_identity" "current" {}

# The instance type states its CPU architecture, and the image follows it.
data "aws_ec2_instance_type" "app" {
  instance_type = var.instance_type
}

# Canonical's published SSM parameter for the latest Ubuntu 24.04 AMI of that architecture.
data "aws_ssm_parameter" "ubuntu" {
  name = "/aws/service/canonical/ubuntu/server/24.04/stable/current/${local.image_arch}/hvm/ebs-gp3/ami-id"
}

locals {
  deploy_bucket = "${var.app_name}-deploy-${data.aws_caller_identity.current.account_id}"
  image_arch    = contains(data.aws_ec2_instance_type.app.supported_architectures, "arm64") ? "arm64" : "amd64"
  registry      = "${data.aws_caller_identity.current.account_id}.dkr.ecr.${var.aws_region}.amazonaws.com"

  # Install script: aws-cli v2, docker CE + compose plugin, amazon-ssm-agent (snap).
  base_user_data = <<-CLOUD
    #!/bin/bash
    set -e
    export DEBIAN_FRONTEND=noninteractive
    # The whole deploy hinges on docker being present, so retry the network-bound steps -
    # a transient apt/download flake must not permanently brick the box.
    retry() { for i in 1 2 3 4 5; do "$@" && return 0; sleep 10; done; return 1; }
    retry apt-get update
    retry apt-get install -y ca-certificates curl gnupg unzip
    retry curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-$(uname -m).zip" -o /tmp/awscliv2.zip
    unzip -q /tmp/awscliv2.zip -d /tmp && /tmp/aws/install || true
    install -m 0755 -d /etc/apt/keyrings
    retry bash -c 'curl -fsSL https://download.docker.com/linux/ubuntu/gpg | gpg --dearmor -o /etc/apt/keyrings/docker.gpg'
    chmod a+r /etc/apt/keyrings/docker.gpg
    . /etc/os-release
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu $${VERSION_CODENAME} stable" > /etc/apt/sources.list.d/docker.list
    retry apt-get update
    retry apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
    systemctl enable --now docker
    # The image ships amazon-ssm-agent pre-running; this is a best-effort belt-and-suspenders.
    snap install amazon-ssm-agent --classic 2>/dev/null || true
    systemctl enable --now snap.amazon-ssm-agent.amazon-ssm-agent.service 2>/dev/null || systemctl enable --now amazon-ssm-agent 2>/dev/null || true
  CLOUD

  # The compose rollout logs in as user deploy and pulls from ECR with the instance role.
  # The validation of var.deploy_ssh_public_key keeps a quote out of the key line.
  deploy_user_data = <<-CLOUD
    id -u deploy >/dev/null 2>&1 || useradd --create-home --shell /bin/bash deploy
    usermod -aG docker deploy
    install -d -m 0700 -o deploy -g deploy /home/deploy/.ssh
    printf '%s\n' '${var.deploy_ssh_public_key}' > /home/deploy/.ssh/authorized_keys
    chown deploy:deploy /home/deploy/.ssh/authorized_keys
    chmod 0600 /home/deploy/.ssh/authorized_keys
    retry apt-get install -y amazon-ecr-credential-helper
    install -d -m 0700 -o deploy -g deploy /home/deploy/.docker
    printf '%s\n' '{"credHelpers":{"${local.registry}":"ecr-login"}}' > /home/deploy/.docker/config.json
    chown deploy:deploy /home/deploy/.docker/config.json
    chmod 0600 /home/deploy/.docker/config.json
    install -d -m 0750 -o root -g deploy /etc/${var.app_name}
    install -d -m 0755 -o deploy -g deploy /srv/${var.app_name}
  CLOUD

  user_data = var.deploy_ssh_public_key == "" ? local.base_user_data : "${local.base_user_data}${local.deploy_user_data}"
}

# ── IAM role + instance profile ──────────────────────────────────────────────
resource "aws_iam_role" "app" {
  name = "${var.app_name}-ec2"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ec2.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })

  tags = merge(var.tags, { Name = "${var.app_name}-ec2" })
}

resource "aws_iam_role_policy_attachment" "ssm_core" {
  role       = aws_iam_role.app.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

# The box PULLS the app image from ECR. The deploy builds and pushes it off the box, so
# the box needs no build toolchain and no docker credentials on disk (the instance
# role authenticates `aws ecr get-login-password`). READ-only on purpose: if a box that
# can push is compromised, every later deploy is poisoned.
resource "aws_iam_role_policy_attachment" "ecr_read" {
  role       = aws_iam_role.app.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonEC2ContainerRegistryReadOnly"
}

resource "aws_iam_role_policy" "deploy_read" {
  name = "${var.app_name}-deploy-read"
  role = aws_iam_role.app.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject"]
        Resource = "${aws_s3_bucket.deploy.arn}/*"
      },
      {
        Effect   = "Allow"
        Action   = ["s3:ListBucket"]
        Resource = aws_s3_bucket.deploy.arn
      }
    ]
  })
}

resource "aws_iam_instance_profile" "app" {
  name = "${var.app_name}-ec2"
  role = aws_iam_role.app.name
  tags = merge(var.tags, { Name = "${var.app_name}-ec2" })
}

# ── Private S3 deploy bucket ─────────────────────────────────────────────────
# force_destroy: a deploy writes objects under deploy/ here, so the bucket is not empty at
# destroy time. Without this, `terraform destroy` fails with BucketNotEmpty and strands the
# stack. Terraform empties the bucket on destroy.
resource "aws_s3_bucket" "deploy" {
  bucket        = local.deploy_bucket
  force_destroy = true
  tags          = merge(var.tags, { Name = var.app_name })
}

resource "aws_s3_bucket_public_access_block" "deploy" {
  bucket                  = aws_s3_bucket.deploy.id
  block_public_acls       = true
  ignore_public_acls      = true
  block_public_policy     = true
  restrict_public_buckets = true
}

# ── EC2 instance ─────────────────────────────────────────────────────────────
resource "aws_instance" "app" {
  ami                    = data.aws_ssm_parameter.ubuntu.value
  instance_type          = var.instance_type
  iam_instance_profile   = aws_iam_instance_profile.app.name
  vpc_security_group_ids = [var.app_sg_id]
  subnet_id              = var.subnet_id
  user_data              = local.user_data

  metadata_options {
    http_tokens   = "required" # IMDSv2 required
    http_endpoint = "enabled"
  }

  root_block_device {
    volume_size           = var.root_volume_gb
    volume_type           = "gp3"
    encrypted             = true
    delete_on_termination = true
  }

  tags = merge(var.tags, { Name = var.app_name })

  # `ami` resolves to Canonical's CURRENT Ubuntu AMI, which they republish roughly
  # monthly - and `ami` is ForceNew. Without this, the mere passage of time makes
  # every `terraform apply` want to DESTROY AND RECREATE the live box, so any
  # unrelated infra change (adding an ECR repo, resizing, a tag) silently drags a
  # prod rebuild along with it, once Canonical has moved the parameter past the AMI
  # the box was originally launched from.
  #
  # `user_data` is the same trap one edit away: also ForceNew, and it only ever
  # executes at FIRST boot - so a change to it cannot help a running box, it can
  # only reroll it.
  #
  # Ignoring both costs nothing real: the AMI matters only at first boot, and the
  # OS is patched via apt, not by re-imaging. A FRESH box still gets the current
  # values (they stay in the body above) - ignore_changes only suppresses the diff
  # against an already-live instance. To deliberately reroll the box onto a new
  # AMI, do it explicitly: `terraform apply -replace=module.ec2.aws_instance.app`.
  #
  # `encrypted` of the root volume is ForceNew too. A box that runs with a plain root
  # volume keeps it, and only a NEW box gets the encrypted one.
  lifecycle {
    ignore_changes = [ami, user_data, root_block_device[0].encrypted]
  }
}

# A plan warns when the live box missed a change that ignore_changes keeps from it. The state
# holds the sha1 of the user data (the aws provider hashes it), so the first assert compares
# hashes.
check "box_first_boot" {
  assert {
    condition     = aws_instance.app.user_data == sha1(local.user_data)
    error_message = "The live box ran older first-boot user data, so it can lack user deploy, its current SSH key or the registry helper. Replace the box: terraform apply -replace=module.ec2.aws_instance.app"
  }
  assert {
    condition     = aws_instance.app.root_block_device[0].encrypted
    error_message = "The live box has a plain root volume. Replace the box (terraform apply -replace=module.ec2.aws_instance.app), or encrypt a copy of its snapshot and swap the volume."
  }
}

# ── Elastic IP (allocate once, associate) ────────────────────────────────────
resource "aws_eip" "app" {
  domain = "vpc"
  tags   = merge(var.tags, { Name = var.app_name })
}

resource "aws_eip_association" "app" {
  instance_id   = aws_instance.app.id
  allocation_id = aws_eip.app.id
}
