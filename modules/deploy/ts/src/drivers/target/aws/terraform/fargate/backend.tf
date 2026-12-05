# Partial S3 backend with a DynamoDB lock. The lw deploy aws target fills the values at init:
#   terraform init \
#     -backend-config="bucket=${APP_NAME}-tfstate-${ACCOUNT}" \
#     -backend-config="key=fargate/terraform.tfstate" \
#     -backend-config="region=${AWS_REGION}" \
#     -backend-config="dynamodb_table=${APP_NAME}-tflock"
terraform {
  backend "s3" {}
}
