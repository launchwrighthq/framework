import type { Rule } from 'eslint';
import type { AnyNode } from './ast.mts';

/** One allowed switch: `<path> <name>(<param>)`, the path relative to the folder that lint runs in. */
export interface BooleanSwitchOptions {
  allow?: readonly string[];
}

const isBoolean = (annotation: AnyNode | undefined): boolean => annotation?.typeAnnotation?.type === 'TSBooleanKeyword';
const isBooleanLiteral = (node: AnyNode | undefined): boolean => node?.type === 'Literal' && typeof node.value === 'boolean';

/** The name of a boolean parameter, else null: `flag: boolean`, `flag = true` or `flag: boolean = true`. */
export function booleanParam(param: AnyNode): string | null {
  if (param.type === 'Identifier' && isBoolean(param.typeAnnotation)) return param.name;
  if (param.type === 'AssignmentPattern' && param.left.type === 'Identifier') {
    const typed = param.left.typeAnnotation;
    if (isBoolean(typed) || (typed === undefined && isBooleanLiteral(param.right))) return param.left.name;
  }
  if (param.type === 'TSParameterProperty') return booleanParam(param.parameter);
  return null;
}

const isExport = (node: AnyNode | undefined): boolean => node?.type === 'ExportNamedDeclaration' || node?.type === 'ExportDefaultDeclaration';

/** The public name of a function of the export surface, such as `Class.method`, else null. */
function exportedName(fn: AnyNode): string | null {
  const parent = fn.parent as AnyNode | undefined;
  if (fn.type === 'FunctionDeclaration') return isExport(parent) ? (fn.id?.name ?? 'default') : null;
  if (fn.type === 'TSMethodSignature') {
    const iface = parent?.parent as AnyNode | undefined;
    return iface?.type === 'TSInterfaceDeclaration' && isExport(iface.parent) && fn.key.type === 'Identifier' ? `${iface.id.name}.${fn.key.name}` : null;
  }
  if (parent?.type !== 'MethodDefinition' || parent.kind !== 'method' || parent.key.type !== 'Identifier') return null;
  if (parent.accessibility === 'private' || parent.accessibility === 'protected') return null;
  const cls = parent.parent?.parent as AnyNode | undefined;
  return cls?.type === 'ClassDeclaration' && isExport(cls.parent) ? `${cls.id?.name ?? 'default'}.${parent.key.name}` : null;
}

/**
 * A public method or function of the export surface takes an option object in place of a
 * boolean switch: `lease(identity, { sticky: true })`, not `lease(identity, true)`. A function
 * with one parameter is exempt: the boolean is its value, as in `setActive(on)`. The `allow`
 * option lists the switches that still exist.
 */
const rule: Rule.RuleModule = {
  meta: {
    type: 'suggestion',
    schema: [{ type: 'object', properties: { allow: { type: 'array', items: { type: 'string' } } }, additionalProperties: false }],
    messages: {
      switch: 'The boolean switch {{param}} of {{name}}: take an option object such as { {{param}}: true } in place of a boolean parameter.',
    },
  },
  create(context) {
    const allow = new Set((context.options[0] as BooleanSwitchOptions | undefined)?.allow ?? []);
    const file = context.filename.startsWith(context.cwd) ? context.filename.slice(context.cwd.length + 1) : context.filename;
    const check = (fn: AnyNode): void => {
      const params = fn.params as AnyNode[];
      if (params.length < 2) return;
      const name = exportedName(fn);
      if (name === null) return;
      for (const p of params) {
        const param = booleanParam(p);
        if (param !== null && !allow.has(`${file} ${name}(${param})`)) context.report({ node: p as Rule.Node, messageId: 'switch', data: { param, name } });
      }
    };
    return {
      FunctionDeclaration: (node) => check(node as AnyNode),
      FunctionExpression: (node) => check(node as AnyNode),
      TSMethodSignature: (node: Rule.Node) => check(node as unknown as AnyNode),
    } as Rule.RuleListener;
  },
};

export default rule;
