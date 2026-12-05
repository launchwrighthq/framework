// The framework lints with the rules that `lw new` gives every project (skeleton/eslint.config.mjs),
// which include the lw-test rules of the testing module.
import project from './skeleton/eslint.config.mjs';

export default [{ ignores: ['docs/**'] }, ...project];
