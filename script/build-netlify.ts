import { build as esbuild } from "esbuild";
import { build as viteBuild } from "vite";
import { rm } from "fs/promises";

// Netlify build: the client goes to dist/public (served by the CDN) and the
// Express API is bundled into one self-contained function file.
async function buildNetlify() {
  await rm("dist", { recursive: true, force: true });
  await rm("netlify/functions-dist", { recursive: true, force: true });

  console.log("building client...");
  await viteBuild();

  console.log("building function...");
  await esbuild({
    entryPoints: ["netlify/functions/api.ts"],
    platform: "node",
    target: "node20",
    bundle: true,
    // CommonJS (.cjs, since package.json has "type": "module"). Netlify's own
    // bundler re-bundles function files to CommonJS anyway, which empties
    // import.meta.url, so an ESM bundle crashed at load. Code that reads
    // import.meta.url (stripe-replit-sync) gets a value built from __filename.
    format: "cjs",
    outfile: "netlify/functions-dist/api.cjs",
    banner: { js: "const __importMetaUrl = require('url').pathToFileURL(__filename).href;" },
    define: {
      "process.env.NODE_ENV": '"production"',
      "import.meta.url": "__importMetaUrl",
    },
    // Optional native add-ons that pg and ws fall back from when absent.
    external: ["pg-native", "bufferutil", "utf-8-validate"],
    minify: true,
    logLevel: "info",
  });
}

buildNetlify().catch((err) => {
  console.error(err);
  process.exit(1);
});
