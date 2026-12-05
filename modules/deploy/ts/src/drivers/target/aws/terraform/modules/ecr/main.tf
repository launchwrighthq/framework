# ECR: one image repository per app, shared by BOTH roots (fargate and ec2).
#
# The deploy builds the image once, off the box (on a workstation or a CI runner), and
# pushes it here. Fargate's task definition pulls it, and the ec2 box pulls the SAME
# image through compose. A build ON the box needs a full build toolchain there, and
# `docker image prune -f` reclaims dangling IMAGES but never BuildKit cache, so the disk
# fills with stale cache. An off-box build avoids both.

resource "aws_ecr_repository" "app" {
  name                 = var.app_name
  image_tag_mutability = "MUTABLE"
  # Each deploy pushes images here, so the repo is not empty at destroy time. Without
  # this, `terraform destroy` fails with RepositoryNotEmptyException.
  force_delete = true

  image_scanning_configuration {
    scan_on_push = true
  }

  tags = merge(var.tags, { Name = var.app_name })
}

# Untagged layers are waste as soon as a newer image replaces them, and a registry build
# cache tag such as `:buildcache` (mode=max) changes on every deploy. Without this policy
# the repo grows without bound.
#
# TWO rules, and the second one bounds the repo. When each build gets a unique tag such
# as <version>-<sha>, a replaced image keeps its tag and never goes untagged, so the
# age-based rule alone reclaims nothing.
resource "aws_ecr_lifecycle_policy" "app" {
  repository = aws_ecr_repository.app.name

  policy = jsonencode({
    rules = [
      {
        rulePriority = 1
        description  = "Expire untagged images after 14 days"
        selection = {
          tagStatus   = "untagged"
          countType   = "sinceImagePushed"
          countUnit   = "days"
          countNumber = 14
        }
        action = { type = "expire" }
      },
      # This cap keeps unique per-build tags affordable, and it is NOT optional.
      #
      # The untagged rule above reclaims an image only when a push reuses a tag: the
      # overwrite orphans the previous digest, which then ages out. With unique tags
      # nothing becomes untagged, so without a cap the repo grows by one image per
      # deploy. (A moving tag such as :latest orphans nothing when the old digest keeps
      # its own unique tag.)
      #
      # tagStatus "any" MUST be the last rule: ECR requires it to carry the highest
      # rulePriority. ECR counts IMAGES, not tags, so several tags on one build count as
      # one image against this cap. 30 keeps a real rollback window and bounds storage.
      # Consecutive builds share almost every layer, so one more image adds little.
      {
        rulePriority = 2
        description  = "Keep the 30 most recent images (rollback window); expire older"
        selection = {
          tagStatus   = "any"
          countType   = "imageCountMoreThan"
          countNumber = 30
        }
        action = { type = "expire" }
      },
    ]
  })
}
