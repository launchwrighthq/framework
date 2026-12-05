export class Greeter {
  static count = 0;
  static {
    Greeter.count = 1;
  }
  greet(name) {
    return `hello ${name ?? 'world'}`;
  }
}

export function greet(name) {
  return new Greeter().greet(name);
}
