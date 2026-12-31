import { expect, test } from "bun:test";
import { adjustRegion, regionBetween } from "./region-selection";

test("keyboard region selection moves and resizes within the source", () => {
  const initial = { x: .25, y: .25, width: .5, height: .5 };
  expect(adjustRegion(initial, "Tab", false)).toBeUndefined();
  const moved = adjustRegion(initial, "ArrowLeft", false)!;
  expect(moved).toEqual({ ...initial, x: .23 });
  const larger = adjustRegion(moved, "ArrowDown", true)!;
  expect(larger).toEqual({ ...moved, height: .52 });
  let region = larger;
  for (const resize of [false, true]) {
    for (const key of ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"]) {
      for (let i = 0; i < 100; i++) {
        region = adjustRegion(region, key, resize)!;
        expect(region.x >= 0 && region.y >= 0 && region.width > 0 && region.height > 0 &&
          region.x + region.width <= 1 && region.y + region.height <= 1).toBe(true);
      }
    }
  }
  expect(region).toEqual({ x: 0, y: 0, width: .02, height: .02 });
});

test("choosing opposite corners in either direction produces the same region", () => {
  const first = { x: .25, y: .75 }, last = { x: .75, y: .25 };
  expect(regionBetween(first, last)).toEqual({ x: .25, y: .25, width: .5, height: .5 });
  expect(regionBetween(last, first)).toEqual(regionBetween(first, last));
});
