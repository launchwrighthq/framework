// A stand-in for the lw script in the lw verify test: it exits 0 only for `check` and
// `test --gate --all --base main --direct`.
const args = process.argv.slice(2).join(' ');
process.stdout.write(`lw ${args}\n`);
process.exitCode = args === 'check' || args === 'test --gate --all --base main --direct' ? 0 : 3;
