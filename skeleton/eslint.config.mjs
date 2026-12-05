import lwTest from '@launchwrighthq/testing/eslint';
import tseslint from 'typescript-eslint';

// `===` on a secret value leaks its length and prefix through timing. A comparison
// of a value named `signature`, `hmac`, `token` or `digest` (or a name that ends in one) must use
// `safeEqual` of the kernel. A comparison with a literal or `undefined` checks presence, not a value.
// An empty block, an empty `catch` too, hides an error.
const SECRET_NAME = '/(signature|hmac|token|digest)$/i';
const SECRET_COMPARE = [
  'BinaryExpression[operator=/^[!=]==?$/]',
  ':not([left.type="Literal"], [right.type="Literal"], [left.type="Identifier"][left.name="undefined"], [right.type="Identifier"][right.name="undefined"])',
  `:matches([left.name=${SECRET_NAME}], [right.name=${SECRET_NAME}], [left.property.name=${SECRET_NAME}], [right.property.name=${SECRET_NAME}])`,
].join('');

const SECRET_RULE = { selector: SECRET_COMPARE, message: 'Compare a signature, hmac, token or digest with safeEqual from @launchwrighthq/kernel, not with ===.' };

// A swallowed error. A `catch` block with no `throw` in it that returns null,
// undefined, a literal, `[]` or `{}` turns a failure into a wrong answer. So does a `.catch()`
// callback that gives one of these, or an empty one. A `catch` block that holds only a comment is
// empty too. Rethrow, or wrap the error with a cause. A default that the code means to give (a
// predicate such as `isTimezone`) states its reason:
// `// eslint-disable-next-line no-restricted-syntax -- <reason>`.
const DEFAULT_VALUE = (at) =>
  `:matches([${at}.type="Literal"], [${at}.type="Identifier"][${at}.name="undefined"], [${at}.type="ArrayExpression"][${at}.elements.length=0], [${at}.type="ObjectExpression"][${at}.properties.length=0], [${at}.type="UnaryExpression"][${at}.operator="void"])`;
const SWALLOW_MESSAGE = 'This catch swallows the error: it returns a default with no rethrow. Rethrow, or wrap it with a cause.';
const SWALLOWED_ERRORS = [
  `CatchClause:not(:has(ThrowStatement)) ReturnStatement${DEFAULT_VALUE('argument')}`,
  'CatchClause > BlockStatement[body.length=0]',
  `CallExpression[callee.property.name="catch"] > ArrowFunctionExpression${DEFAULT_VALUE('body')}`,
  'CallExpression[callee.property.name="catch"] > :matches(ArrowFunctionExpression, FunctionExpression)[body.type="BlockStatement"][body.body.length=0]',
  `CallExpression[callee.property.name="catch"] > :matches(ArrowFunctionExpression, FunctionExpression)[body.type="BlockStatement"]:not(:has(ThrowStatement)) ReturnStatement${DEFAULT_VALUE('argument')}`,
].map((selector) => ({ selector, message: SWALLOW_MESSAGE }));

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', '**/.lw/**'] },
  ...tseslint.configs.recommended,
  {
    files: ['**/*.mts', '**/*.ts', '**/*.tsx'],
    rules: {
      'no-empty': ['error', { allowEmptyCatch: false }],
      'no-restricted-syntax': ['error', SECRET_RULE, ...SWALLOWED_ERRORS],
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    // A test may wait out a failure on purpose (`.catch(() => undefined)`), so tests keep the secret rule only.
    files: ['**/tests/**'],
    rules: { 'no-restricted-syntax': ['error', SECRET_RULE] },
  },
  // The test rules for files in tests/<tier>/, and lw/no-direct-time for source.
  ...lwTest,
);
