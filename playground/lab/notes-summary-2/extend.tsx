/** @jsxImportSource react */
// The extension of this experiment: the size of each device frame. The Lab app mounts each export
// in its slot and gives it the `lab` prop only.

interface ExtensionProps {
  lab: { switches: Readonly<Record<string, string>> };
}

const SIZES: Array<[string, string]> = [
  ['phone', '390 x 844'],
  ['tablet', '820 x 1180'],
  ['desktop', '1440 x 900'],
];

export function toolbar({ lab }: ExtensionProps) {
  return <span data-lab-ext="toolbar">Frame: {lab.switches['device'] ?? 'phone, desktop'}</span>;
}

export function tab() {
  return (
    <table data-lab-ext="tab">
      <tbody>
        {SIZES.map(([device, size]) => (
          <tr key={device}>
            <th scope="row">{device}</th>
            <td>{size}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function below({ lab }: ExtensionProps) {
  return <p data-lab-ext="below">Mode: {lab.switches['mode'] ?? 'grid'}</p>;
}
