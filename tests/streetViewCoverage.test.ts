import { describe, expect, it, vi } from "vitest";
import { coverage, streetLocations } from "../scripts/qa/streetViewCoverage";

describe("manual availability check", () => {
  it("queries each public review point once regardless of bearing or weather", () => {
    expect(streetLocations()).toHaveLength(49);
  });
  it("requests only metadata and returns only aggregate counts", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ status: "OK", pano_id: "private" }))
      .mockResolvedValueOnce(Response.json({ status: "ZERO_RESULTS" }));
    const result = await coverage(["1,2", "3,4"], "example", request);
    expect(result).toEqual({ sites: 2, available: 1, missing: 1 });
    for (const [input, init] of request.mock.calls) {
      const url = new URL(input.toString());
      expect(url.origin + url.pathname).toBe("https://maps.googleapis.com/maps/api/streetview/metadata");
      expect(url.searchParams.get("key")).toBe("example");
      expect(url.searchParams.get("source")).toBe("outdoor");
      expect(url.searchParams.get("radius")).toBe("50");
      expect(init?.redirect).toBe("error");
    }
  });
  it("stops on an error without forwarding the URL or API message", async () => {
    const request = vi.fn<typeof fetch>().mockRejectedValue(new Error("key=example"));
    await expect(coverage(["1,2", "3,4"], "example", request)).rejects.toThrow(
      /^Street View .*中止しました。$/,
    );
    expect(request).toHaveBeenCalledTimes(1);
  });
});
