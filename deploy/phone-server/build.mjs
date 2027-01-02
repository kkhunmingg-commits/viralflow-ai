// node deploy/phone-server/build.mjs <out file>: one file for a Supabase Edge Function (limit 5 MB in the dashboard).
import { createRequire } from "node:module";
import { readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, "..", "..");
const pnpm = join(root, "node_modules", ".pnpm"), dir = readdirSync(pnpm).filter(name => /^esbuild@/.test(name)).sort().at(-1);
const esbuild = createRequire(join(pnpm, dir, "node_modules", "esbuild", "package.json"))("esbuild");
// Loaded only for work a phone never asks for (films, AI LIVE, cutting). Used after all, it is an error, never a wrong answer.
const NOT_HERE = 'module.exports=new Proxy({},{get:(t,k)=>k==="__esModule"?false:k==="then"?undefined:new Proxy(function(){},{apply(){throw new Error("NOT_ON_PHONE_SERVER")}})});';
const outfile = resolve(process.argv[2] ?? join(here, "phone.mjs"));
const result = await esbuild.build({
  entryPoints: [join(here, "entry.ts")], outfile, bundle: true, minify: true, platform: "node", format: "esm", target: "es2022", charset: "utf8", metafile: true, logLevel: "error",
  absWorkingDir: root, tsconfig: join(root, "tsconfig.json"), define: { "process.env.VF_SHARED_STATE": '"1"' },
  // Supabase's runtime has no global "process" for bundled code.
  banner: { js: 'import process from "node:process";import{createRequire as __cr}from"node:module";const require=__cr(import.meta.url);' },
  plugins: [{ name: "phone-server", setup(build) {
    build.onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "empty" }));
    build.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "" }));
    build.onResolve({ filter: /(^@\/lib|^\.)\/supabase\/admin$/ }, () => ({ path: join(here, "admin.ts") }));
    build.onResolve({ filter: /^(ffmpeg-static|ffprobe-static|sharp|playwright.*)$/ }, args => ({ path: args.path, namespace: "not-here" }));
    build.onLoad({ filter: /.*/, namespace: "not-here" }, () => ({ contents: NOT_HERE }));
    build.onLoad({ filter: /[\\/]features[\\/](drama|ai-live|channel-girl)[\\/]/ }, () => ({ contents: NOT_HERE, loader: "js" }));
  } }],
});
console.log(`${outfile} ${Object.values(result.metafile.outputs)[0].bytes} bytes`);
