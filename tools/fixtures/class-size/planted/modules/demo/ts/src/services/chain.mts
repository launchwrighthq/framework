// Planted source of the class-size guard: a chain of 3 abstract classes and one of 2.
export abstract class Root {
  root(): number {
    return 1;
  }
}

export abstract class Middle extends Root {}

export abstract class Leaf extends Middle {}

export abstract class Shallow extends Root {}

export class Concrete extends Leaf {}
