// The Terraform roots that ship with the module, read as files.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TERRAFORM_SOURCE } from '../../src/index.mts';

describe('the Terraform roots that ship with the module', () => {
  it('hold the fargate, ec2 and cluster roots with a partial S3 backend each, and no state', () => {
    for (const root of ['fargate', 'ec2', 'cluster']) {
      expect(readFileSync(join(TERRAFORM_SOURCE, root, 'backend.tf'), 'utf8')).toMatch(/backend "s3" \{\}/);
      expect(existsSync(join(TERRAFORM_SOURCE, root, 'terraform.tfstate'))).toBe(false);
    }
    expect(readFileSync(join(TERRAFORM_SOURCE, 'modules', 'fargate', 'main.tf'), 'utf8')).toContain('var.image != "" ? var.image');
  });
});
