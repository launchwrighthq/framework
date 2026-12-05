# Partial S3 backend with a DynamoDB lock. Give the values at init, for example:
#   terraform init \
#     -backend-config="bucket=${CLUSTER_PREFIX}-cluster-tfstate-${ACCOUNT}" \
#     -backend-config="key=cluster/${CLUSTER}/terraform.tfstate" \
#     -backend-config="region=${AWS_REGION}" \
#     -backend-config="dynamodb_table=${CLUSTER_PREFIX}-cluster-tflock"
#
# All member projects share this state. It is not the per-project
# `<app>-tfstate-<account>` bucket, so a member's `terraform destroy` cannot reach the
# resources that the other members use.
terraform {
  backend "s3" {}
}
