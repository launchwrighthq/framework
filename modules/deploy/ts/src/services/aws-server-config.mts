import { z } from '@launchwrighthq/kernel';
import { awsCredentials, bothKeys } from './aws.mts';

export const awsServerConfig = awsCredentials
  .extend({
    /** Security groups of every new instance. */
    securityGroupIds: z.array(z.string().min(1)).default([]),
    /** The subnet of a new instance when the spec location is a region or an availability zone. */
    subnetId: z.string().min(1).optional(),
    /** An instance profile name for every new instance. */
    instanceProfile: z.string().min(1).optional(),
  })
  .superRefine(bothKeys);
