import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "nagato-uk",
    compatibilityDate: "2026-12-28",
    workersDev: false,
    previewUrls: false,
    domains: ["nagato.uk"],
    assets: {
      notFoundHandling: "single-page-application",
      htmlHandling: "auto-trailing-slash",
    },
    observability: {
      enabled: true,
      logs: { enabled: true },
      traces: { enabled: true },
    },
  },
});
