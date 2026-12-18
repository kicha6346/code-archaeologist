import { tyB } from "./ty-b";

export interface TyAShape {
  id: number;
}

export function tyA(): number {
  return tyB();
}
