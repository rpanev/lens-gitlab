import { describe, expect, it } from "vitest";
import { builtVersionsOf, isImageBump } from "../src/pipelines/version";

const version = (id: string, title: string) => ({ id, title }) as Parameters<typeof builtVersionsOf>[0][number];

describe("isImageBump", () => {
  it("tells a bot's tag bump from a build", () => {
    expect(isImageBump({ title: "chore(demo): roll core-app pods a0f24da2" })).toBe(true);
    expect(isImageBump({ title: "bump image tag to 1a2b3c4 [skip ci]" })).toBe(true);
    expect(isImageBump({ title: "chore: update values [skip ci]" })).toBe(true);
    expect(isImageBump({ title: "Merge branch 'dev' into 'demo'" })).toBe(false);
    expect(isImageBump({ title: "APP-1157 FEAT add new release" })).toBe(false);
  });

  it("leaves bumps out of the versions an image can be, so the build they roll out is the latest", () => {
    const built = builtVersionsOf([
      version("0d886556", "chore(demo): roll core-app pods a0f24da2"),
      version("a0f24da2", "Merge branch 'dev' into 'demo'"),
    ]);

    expect(built.map((each) => each.id)).toEqual(["a0f24da2"]);
  });
});
