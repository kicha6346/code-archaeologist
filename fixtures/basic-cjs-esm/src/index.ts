import { helper } from "./helper";

export function greet(name: string): string {
  if (!name) {
    return "hi";
  }
  return helper(name);
}

export class Greeter {
  sayHello(who: string): string {
    return greet(who);
  }
}
