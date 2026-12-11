// The ec2 root of the bundled Terraform, read as text. No test here runs Terraform.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TERRAFORM_SOURCE } from '../../src/index.mts';
import { actionCovers, hclBlock, hclHeredoc, policyStatements, tfText, tfTypes } from '../support/hcl.mts';

const read = (...parts: string[]): string => readFileSync(join(TERRAFORM_SOURCE, ...parts), 'utf8');
const rootVars = read('ec2', 'variables.tf');
const rootMain = read('ec2', 'main.tf');
const network = read('modules', 'network', 'main.tf');
const networkVars = read('modules', 'network', 'variables.tf');
const box = read('modules', 'ec2', 'main.tf');
/** The modules that the ec2 root calls. */
const EC2_MODULES = ['ecr', 'network', 'rds', 'db-member', 'ec2', 'deploy-policy', 'cicd'];

interface PlanActions {
  backend: string[];
  types: Record<string, string[]>;
}
const planActions = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', 'fixtures', 'terraform', 'ec2-plan-actions.json'), 'utf8')) as PlanActions;

describe('web_ingress_cidrs of the ec2 root', () => {
  it('opens ports 80 and 443 to every peer by default and refuses an empty list', () => {
    for (const text of [rootVars, networkVars]) {
      const v = hclBlock(text, 'variable "web_ingress_cidrs"');
      expect(v).toMatch(/default\s*=\s*\["0\.0\.0\.0\/0"\]/);
      expect(hclBlock(v, 'validation')).toContain('length(var.web_ingress_cidrs) > 0');
    }
  });

  it('reaches both web rules of the box through the network module', () => {
    expect(hclBlock(rootMain, 'module "network"')).toMatch(/web_ingress_cidrs\s*=\s*var\.web_ingress_cidrs/);
    for (const [rule, port] of [
      ['app_http_public', 80],
      ['app_https_public', 443],
    ] as const) {
      const r = hclBlock(network, `resource "aws_security_group_rule" "${rule}"`);
      expect(r).toMatch(new RegExp(`from_port\\s*=\\s*${port}\\n`));
      expect(r).toMatch(/cidr_blocks\s*=\s*var\.web_ingress_cidrs\n/);
    }
  });
});

describe('ssh_cidrs of the ec2 root', () => {
  const rule = hclBlock(network, 'resource "aws_security_group_rule" "app_ssh"');

  it('creates no rule on port 22 for the default empty list', () => {
    expect(hclBlock(rootVars, 'variable "ssh_cidrs"')).toMatch(/default\s*=\s*\[\]/);
    expect(rule).toMatch(/count\s*=\s*var\.mode == "ec2" && length\(var\.ssh_cidrs\) > 0 \? 1 : 0/);
  });

  it('opens port 22 to the ranges of the list and to no other source', () => {
    expect(hclBlock(rootMain, 'module "network"')).toMatch(/ssh_cidrs\s*=\s*var\.ssh_cidrs/);
    expect(rule).toMatch(/from_port\s*=\s*22\n\s*to_port\s*=\s*22\n\s*cidr_blocks\s*=\s*var\.ssh_cidrs\n/);
    expect(network.match(/from_port\s*=\s*22\n/g)).toHaveLength(1);
  });

  it('refuses a range wider than /8 in the root and in the network module', () => {
    for (const text of [rootVars, networkVars]) {
      const validation = hclBlock(hclBlock(text, 'variable "ssh_cidrs"'), 'validation');
      const prefix = /can\(cidrnetmask\(c\)\) && can\(regex\("([^"]+)", c\)\)/.exec(validation);
      const re = new RegExp(prefix?.[1] ?? '(?!)');
      expect(['0.0.0.0/0', '0.0.0.0/1', '128.0.0.0/1', '10.0.0.0/7'].filter((c) => re.test(c))).toEqual([]);
      expect(['10.0.0.0/8', '100.64.0.0/10', '203.0.113.10/32'].filter((c) => !re.test(c))).toEqual([]);
    }
  });
});

describe('deploy_ssh_public_key of the ec2 root', () => {
  const pattern = (text: string): RegExp => {
    const v = hclBlock(text, 'variable "deploy_ssh_public_key"');
    expect(v).toMatch(/default\s*=\s*""/);
    const condition = /condition\s*=\s*var\.deploy_ssh_public_key == "" \|\| can\(regex\("([^"]+)", var\.deploy_ssh_public_key\)\)/.exec(v);
    return new RegExp(condition?.[1] ?? '(?!)');
  };

  it('accepts one ssh-ed25519 key line and refuses every other form', () => {
    const key = 'AAAAC3NzaC1lZDI1NTE5AAAAIHRoaXMgaXMgbm90IGEgcmVhbCBrZXkgYXQgYWxsISEh';
    for (const re of [pattern(rootVars), pattern(read('modules', 'ec2', 'variables.tf'))]) {
      expect(re.test(`ssh-ed25519 ${key}`)).toBe(true);
      expect(re.test(`ssh-ed25519 ${key} deploy@ci`)).toBe(true);
      expect(re.test(`ssh-rsa ${key}`)).toBe(false);
      expect(re.test(`ssh-ed25519 ${key} it's`)).toBe(false);
      expect(re.test(`ssh-ed25519 ${key}\nssh-ed25519 ${key}`)).toBe(false);
    }
  });

  it('writes the first-boot steps of user deploy only when the key is set', () => {
    expect(hclBlock(rootMain, 'module "ec2"')).toMatch(/deploy_ssh_public_key\s*=\s*var\.deploy_ssh_public_key/);
    expect(box).toContain('user_data = var.deploy_ssh_public_key == "" ? local.base_user_data : "${local.base_user_data}${local.deploy_user_data}"');
    expect(hclHeredoc(box, 'base_user_data').join('\n')).not.toContain('/home/deploy');
  });

  it('gives user deploy the key, the docker group, the registry login and the two app folders', () => {
    const values: Record<string, string> = {
      'var.deploy_ssh_public_key': 'ssh-ed25519 AAAAkey deploy@ci',
      'local.registry': '123456789012.dkr.ecr.eu-west-1.amazonaws.com',
      'var.app_name': 'shop',
    };
    const script = hclHeredoc(box, 'deploy_user_data').map((line) => line.replace(/\$\{([a-z_.]+)\}/g, (_, name: string) => values[name] ?? `\${${name}}`));
    expect(script.join('\n')).not.toContain('${');
    expect(script).toContain('id -u deploy >/dev/null 2>&1 || useradd --create-home --shell /bin/bash deploy');
    expect(script).toContain('usermod -aG docker deploy');
    expect(script).toContain("printf '%s\\n' 'ssh-ed25519 AAAAkey deploy@ci' > /home/deploy/.ssh/authorized_keys");
    expect(script).toContain('retry apt-get install -y amazon-ecr-credential-helper');
    expect(script).toContain(`printf '%s\\n' '{"credHelpers":{"123456789012.dkr.ecr.eu-west-1.amazonaws.com":"ecr-login"}}' > /home/deploy/.docker/config.json`);
    expect(script).toContain('install -d -m 0750 -o root -g deploy /etc/shop');
    expect(script).toContain('install -d -m 0755 -o deploy -g deploy /srv/shop');
    expect(box).toMatch(/registry\s*=\s*"\$\{data\.aws_caller_identity\.current\.account_id\}\.dkr\.ecr\.\$\{var\.aws_region\}\.amazonaws\.com"/);
  });
});

describe('the instance of the ec2 root', () => {
  const instance = hclBlock(box, 'resource "aws_instance" "app"');

  it('encrypts the root volume of a new box', () => {
    expect(hclBlock(instance, 'root_block_device')).toMatch(/encrypted\s*=\s*true\n/);
  });

  it('ignores a change of the image, the first-boot script and the volume encryption on a live box', () => {
    // Each of the three keys forces a replacement of the instance when its diff reaches the plan.
    expect(hclBlock(instance, 'lifecycle')).toMatch(/ignore_changes\s*=\s*\[ami, user_data, root_block_device\[0\]\.encrypted\]/);
  });

  it('warns at plan when the live box ran older user data or has a plain root volume', () => {
    const check = hclBlock(box, 'check "box_first_boot"');
    expect(check).toMatch(/condition\s*=\s*aws_instance\.app\.user_data == sha1\(local\.user_data\)\n/);
    expect(check).toMatch(/condition\s*=\s*aws_instance\.app\.root_block_device\[0\]\.encrypted\n/);
    expect(check.match(/terraform apply -replace=module\.ec2\.aws_instance\.app/g)).toHaveLength(2);
  });

  it('takes the Ubuntu 24.04 image in the architecture that the instance type reports', () => {
    expect(hclBlock(box, 'data "aws_ec2_instance_type" "app"')).toMatch(/instance_type\s*=\s*var\.instance_type/);
    expect(box).toMatch(/image_arch\s*=\s*contains\(data\.aws_ec2_instance_type\.app\.supported_architectures, "arm64"\) \? "arm64" : "amd64"/);
    expect(hclBlock(box, 'data "aws_ssm_parameter" "ubuntu"')).toContain('"/aws/service/canonical/ubuntu/server/24.04/stable/current/${local.image_arch}/hvm/ebs-gp3/ami-id"');
    expect(instance).toMatch(/ami\s*=\s*data\.aws_ssm_parameter\.ubuntu\.value/);
  });
});

describe('the CI policy of the ec2 root', () => {
  const statements = policyStatements(read('modules', 'deploy-policy', 'main.tf'), 'ec2');
  const granted = statements.flatMap((s) => s.actions);
  const stackText = [tfText(join(TERRAFORM_SOURCE, 'ec2')), ...EC2_MODULES.map((m) => tfText(join(TERRAFORM_SOURCE, 'modules', m)))].join('\n');

  it('lists the plan actions of every resource and data source type of the root', () => {
    expect(tfTypes(stackText).filter((type) => !(type in planActions.types))).toEqual([]);
  });

  it('grants every action that a plan of the root calls', () => {
    const called = [...planActions.backend, ...Object.values(planActions.types).flat()];
    expect(called.filter((action) => !granted.some((pattern) => actionCovers(pattern, action)))).toEqual([]);
  });

  it('holds the read actions in the statement TerraformRefreshRead', () => {
    const refresh = statements.find((s) => s.sid === 'TerraformRefreshRead');
    expect(refresh?.actions).toEqual(expect.arrayContaining(['ec2:Describe*', 'rds:Describe*', 'iam:GetRole', 'iam:GetInstanceProfile', 's3:GetBucket*']));
    expect(refresh?.actions.filter((a) => !/^[a-z0-9-]+:(Describe|List|Get|BatchGet)/.test(a))).toEqual([]);
  });

  it('says that the CI role reads the member database password', () => {
    const variable = hclBlock(read('modules', 'deploy-policy', 'variables.tf'), 'variable "refresh_parameter_arns"');
    expect(variable).toContain('a workflow that assumes it reads the member database password, which the state holds too');
  });

  it('reads a parameter value by name only, never on every resource', () => {
    const readers = statements.filter((s) => s.actions.some((a) => actionCovers(a, 'ssm:GetParameter')));
    expect(readers.map((s) => s.sid)).toEqual(['TerraformRefreshParameters']);
    expect(readers[0]?.resources).not.toMatch(/"\*"/);
    expect(readers[0]?.resources).toContain('parameter/aws/service/canonical/*');
  });
});

describe('the outputs of the ec2 root', () => {
  const outputs = read('ec2', 'outputs.tf');

  it.each([
    ['instance_role_name', 'module.ec2.role_name'],
    ['vpc_id', 'module.network.vpc_id'],
    ['box_subnet_id', 'module.network.subnet_ids[0]'],
  ])('holds the output %s', (name, value) => {
    expect(hclBlock(outputs, `output "${name}"`)).toContain(`value       = ${value}\n`);
  });

  it('reads the role name from the role of the instance and the subnet from the one the box uses', () => {
    expect(hclBlock(read('modules', 'ec2', 'outputs.tf'), 'output "role_name"')).toContain('aws_iam_role.app.name');
    expect(hclBlock(rootMain, 'module "ec2"')).toMatch(/subnet_id\s*=\s*module\.network\.subnet_ids\[0\]/);
  });
});
