// The AWS drivers of @launchwrighthq/deploy, exported as "@launchwrighthq/deploy/aws". They load the
// AWS SDK, so the `.` export leaves them out. The managers load this file for the `aws` drivers.
export { AwsServerProvider, type Ec2Like } from '../drivers/server/aws.mts';
export { AwsTarget, type AwsTargetOptions, type EcsLike } from '../drivers/target/aws.mts';
