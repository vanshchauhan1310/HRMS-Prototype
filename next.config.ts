import type { NextConfig } from "next";

const config: NextConfig = {
  serverExternalPackages: ["postgres", "exceljs"],
  agentRules: false,
  experimental: {
    // Excel imports, documents (5 MB each) and payslip batches (~200 PDFs) are bigger than the 1 MB default.
    serverActions: { bodySizeLimit: "60mb" },
    agentUpgrade: false,
  },
  poweredByHeader: false,
};

export default config;
