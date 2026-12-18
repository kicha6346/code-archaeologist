import type { TyAShape } from "./ty-a";

export function tyB(input?: TyAShape): number {
  return input ? input.id : 0;
}
