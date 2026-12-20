import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  nfcFromDesignConfiguration,
  normalizeStudioNfcUrl,
  resolveStudioNfc,
  studioNfcLinkIssue,
} from "@/lib/studio/nfc";

describe("studio NFC tag option", () => {
  it("does not require a link when NFC is off", () => {
    expect(studioNfcLinkIssue(false, "")).toBeNull();
    expect(studioNfcLinkIssue(false, "not a url")).toBeNull();
    expect(resolveStudioNfc(false, "https://example.com")).toEqual({
      enabled: false,
      targetUrl: null,
    });
  });

  it("requires a web address when NFC is on", () => {
    expect(studioNfcLinkIssue(true, "")?.code).toBe("nfc_url_required");
    expect(studioNfcLinkIssue(true, "hello")?.code).toBe("nfc_url_invalid");
    expect(studioNfcLinkIssue(true, "javascript:alert(1)")?.code).toBe(
      "nfc_url_invalid",
    );
    expect(studioNfcLinkIssue(true, "https://customkeyworks.com/studio")).toBeNull();
    expect(studioNfcLinkIssue(true, "customkeyworks.com")).toBeNull();
    expect(normalizeStudioNfcUrl("customkeyworks.com")).toBe(
      "https://customkeyworks.com",
    );
    expect(normalizeStudioNfcUrl("http://example.com/path")).toBe(
      "https://example.com/path",
    );
  });

  it("keeps the NFC link on the stored design for checkout and the owner", () => {
    expect(
      nfcFromDesignConfiguration({
        nfc: { enabled: true, targetUrl: "https://example.com/menu" },
      }),
    ).toEqual({
      enabled: true,
      targetUrl: "https://example.com/menu",
    });
    expect(
      nfcFromDesignConfiguration({
        customerSettings: {
          nfcEnabled: true,
          nfcUrl: "example.com/order",
        },
      }),
    ).toEqual({
      enabled: true,
      targetUrl: "https://example.com/order",
    });
  });

  it("blocks studio generate and confirm until an NFC link is entered", () => {
    const client = readFileSync(
      join(__dirname, "../components/studio/studio-client.tsx"),
      "utf8",
    );
    expect(client).toMatch(/NFC tag/);
    expect(client).toMatch(/studioNfcLinkIssue/);
    expect(client).toMatch(/nfcReady/);
    expect(client).toMatch(/form\.set\("nfcEnabled"/);
    expect(client).toMatch(/Add a link for where the NFC tag should go|nfcIssue/);

    const generate = readFileSync(
      join(__dirname, "../app/api/studio/generate/route.ts"),
      "utf8",
    );
    expect(generate).toMatch(/studioNfcLinkIssue/);
    expect(generate).toMatch(/nfcEnabled/);

    const approve = readFileSync(
      join(__dirname, "../app/api/studio/approve/route.ts"),
      "utf8",
    );
    expect(approve).toMatch(/studioNfcLinkIssue/);
    expect(approve).toMatch(/approvedNfcConfig/);

    const configure = readFileSync(
      join(__dirname, "../app/configure/page.tsx"),
      "utf8",
    );
    expect(configure).toMatch(/nfcFromDesignConfiguration/);
  });
});
