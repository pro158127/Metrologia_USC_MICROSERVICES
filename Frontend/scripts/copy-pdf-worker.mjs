import { copyFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const frontendDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = resolve(frontendDir, "node_modules/pdfjs-dist/build/pdf.worker.min.mjs");
const destination = resolve(frontendDir, "public/generated/pdf.worker.min.mjs");

await mkdir(dirname(destination), { recursive: true });
await copyFile(source, destination);
console.log("PDF.js worker preparado para servir desde la misma aplicación.");
