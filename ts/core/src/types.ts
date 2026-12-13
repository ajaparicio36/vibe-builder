export type Vec3 = readonly [x: number, y: number, z: number]; // +x east, +y up, +z south; origin at the minimum corner
export interface Region {
  readonly from: Vec3;
  readonly to: Vec3;
} // inclusive, any corner order
export type Axis = "x" | "y" | "z";
export type Facing = "north" | "east" | "south" | "west";
export type PlaceFacing = Facing | "outward" | "inward";
export interface BlockState {
  readonly id: string;
  readonly props: Readonly<Record<string, string>>;
} // id always namespaced; props always complete (defaults filled)
export type ErrorCode =
  | "unknown_block"
  | "unknown_property"
  | "bad_value"
  | "bad_syntax"
  | "unknown_role"
  | "out_of_bounds"
  | "bad_params"
  | "too_large"
  | "unknown_checkpoint"
  | "unknown_op";
export interface CoreError {
  readonly code: ErrorCode;
  readonly message: string;
  readonly allowed?: readonly string[];
} // message is written for the model: says what to do
export type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: CoreError };
export interface OpResult {
  readonly changed: number;
  readonly warnings: readonly string[];
}

export function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}

export function fail<T = never>(
  code: ErrorCode,
  message: string,
  allowed?: readonly string[],
): Result<T> {
  return { ok: false, error: allowed ? { code, message, allowed } : { code, message } };
}
