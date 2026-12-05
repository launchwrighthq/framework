// A sample codemod: it changes nothing. It shows the shape that `lw upgrade` runs.
//
// One file per breaking change, in `codemods/<version>/`. `lw upgrade` runs the files of each
// version after the project's version, up to the target, in version order and file name order.
// The default export gets `{ root, from, to, out }`, edits files under `root`, and reports each
// change with `out`. A codemod must be safe to run twice.

/** @param {{ root: string, from: string, to: string, out: (line: string) => void }} ctx */
export default async function sample(ctx) {
  ctx.out(`0.1.0 sample: no change in ${ctx.root}`);
}
