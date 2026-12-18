import { usedHelper } from "./helpers";
export { reexportedHelper } from "./reexported";

export function publicApi(x: number): number {
  return usedHelper(x);
}
