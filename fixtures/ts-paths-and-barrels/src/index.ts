import { add } from "@core/math";
import { externalThing } from "some-external-pkg";
import { ghost } from "./missing-module";

export function runApp(x: number): number {
  void externalThing;
  void ghost;
  return add(x, 1);
}
