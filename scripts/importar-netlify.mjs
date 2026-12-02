// Vuelta a Netlify: copia los datos de Cloudflare D1 (tabla kv) al almacén "ranking" de Netlify Blobs.
//
// 1) Exportar de D1 (PowerShell, en la carpeta del proyecto). Hay que pasar por cmd: con la
//    tubería de PowerShell (| Out-File) los acentos se estropean (Aarón -> Aar├│n).
//      cmd /c 'npx --yes wrangler d1 execute planes --remote --json --command "SELECT k, v FROM kv" > datos-d1.json'
// 2) Importar en Netlify (token personal: app.netlify.com → User settings → Applications → Personal access tokens):
//      $env:NETLIFY_TOKEN="nfp_..."; node scripts/importar-netlify.mjs
//    Primero hace una prueba sin escribir nada. Para escribir de verdad, añade --si:
//      node scripts/importar-netlify.mjs --si
//
// Las claves que están en D1 sobrescriben las de Netlify. Las que solo quedan en Netlify
// (datos viejos de antes de la migración que luego se borraron en D1) se borran, para que
// Netlify quede igual que D1.
import { getStore } from "@netlify/blobs";
import { readFileSync } from "node:fs";

const SITE_ID_POR_DEFECTO = "f0098fc3-7ccf-459a-a215-a040108d89f0"; // .netlify/state.json
const siteID = process.env.NETLIFY_SITE_ID || SITE_ID_POR_DEFECTO;
const token = process.env.NETLIFY_TOKEN;
const deVerdad = process.argv.includes("--si");
if (!token) {
  console.error("Falta NETLIFY_TOKEN (mira las instrucciones al principio del fichero).");
  process.exit(1);
}

// Lee la salida de wrangler, venga en UTF-8 (con o sin BOM) o en UTF-16 (redirección de PowerShell)
function leerTexto(fichero) {
  const b = readFileSync(fichero);
  if (b[0] === 0xff && b[1] === 0xfe) return b.subarray(2).toString("utf16le");
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return b.subarray(3).toString("utf8");
  return b.toString("utf8");
}
const texto = leerTexto("datos-d1.json");
const salida = JSON.parse(texto.slice(Math.min(...["[", "{"].map((c) => texto.indexOf(c)).filter((i) => i >= 0))));
const filas = (Array.isArray(salida) ? salida : [salida]).flatMap((r) => r.results || []);
if (!filas.length || filas.some((f) => typeof f.k !== "string" || typeof f.v !== "string")) {
  console.error("datos-d1.json no tiene el formato esperado (filas con k y v). No se ha tocado nada.");
  process.exit(1);
}
const d1 = new Map(filas.map((f) => [f.k, f.v]));

const store = getStore({ name: "ranking", siteID, token });
const { blobs } = await store.list();
const sobran = blobs.map((b) => b.key).filter((k) => !d1.has(k));
const usuarios = [...d1.keys()].filter((k) => k.startsWith("u/")).length;

console.log(`D1: ${d1.size} claves (${usuarios} jugadores).`);
console.log(`Netlify ahora: ${blobs.length} claves; se borrarán ${sobran.length} que ya no están en D1.`);
if (!deVerdad) {
  console.log("Prueba terminada, no se ha escrito nada. Para importar de verdad: node scripts/importar-netlify.mjs --si");
  process.exit(0);
}

// Escribe de 10 en 10 para no saturar la API
async function enLotes(items, fn) {
  for (let i = 0; i < items.length; i += 10) {
    await Promise.all(items.slice(i, i + 10).map(fn));
    if ((i / 10) % 10 === 9) console.log(`  ${Math.min(i + 10, items.length)} de ${items.length}…`);
  }
}
await enLotes([...d1], ([k, v]) => store.set(k, v));
await enLotes(sobran, (k) => store.delete(k));

// Comprobación: mismo número de claves y una muestra con el mismo contenido
const despues = (await store.list()).blobs.length;
const muestra = [...d1.keys()].filter((_, i) => i % Math.max(1, Math.floor(d1.size / 20)) === 0);
let iguales = 0;
for (const k of muestra) if ((await store.get(k)) === d1.get(k)) iguales++;
console.log(`Hecho. Netlify tiene ${despues} claves (D1: ${d1.size}). Muestra revisada: ${iguales} de ${muestra.length} iguales.`);
