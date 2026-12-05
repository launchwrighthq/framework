import { loader, type PageProps } from '@launchwrighthq/client/react';

export const load = loader(({ params }) => ({ id: params.id ?? '', size: Number(params.id ?? '0') * 3 }));

export const examples = ['/items/1', '/items/2'];

export default function Item({ data }: PageProps<typeof load>) {
  return (
    <section className="card">
      <h1>Item {data.id}</h1>
      <p>Size {data.size}</p>
    </section>
  );
}
