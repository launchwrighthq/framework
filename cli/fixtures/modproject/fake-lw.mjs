// A stand-in for the lw script in the lw verify test: it exits 0 only for `test --gate --all --base main --target local`.
const args = process.argv.slice(2).join(' ');
process.stdout.write(`lw ${args}\n`);
process.exitCode = args === 'test --gate --all --base main --target local' ? 0 : 3;
