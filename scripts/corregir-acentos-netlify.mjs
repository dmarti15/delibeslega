// Arregla en Netlify Blobs los textos con acentos estropeados por la primera importación
// (Aarón -> Aar├│n, Cáucaso -> C├íucaso...). No toca nada más, así que respeta lo que los
// alumnos hayan hecho en Netlify después de la importación.
//
// Uso (PowerShell, en la carpeta del proyecto):
//   $env:NETLIFY_TOKEN="nfp_..."; node scripts/corregir-acentos-netlify.mjs       (prueba, no escribe)
//   node scripts/corregir-acentos-netlify.mjs --si                                (corrige de verdad)
//
// Qué pasó: PowerShell leyó la salida UTF-8 de wrangler como si fuera la página de códigos 850
// de la consola. Aquí se deshace: cada carácter vuelve a su byte de la página 850 y se lee como
// UTF-8. Solo se cambia una secuencia si forma UTF-8 válido, así que un "ó" normal no se toca.
import { getStore } from "@netlify/blobs";

// Caracteres de la página de códigos 850 para los bytes 0x80..0xFF
const CP850 =
  "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´­±‗¾¶§÷¸°¨·¹³²■ ";
const BYTE = new Map([...CP850].map((c, i) => [c, 0x80 + i]));
const dec = new TextDecoder("utf-8", { fatal: true });

export function arreglar(texto) {
  const ch = [...texto];
  let out = "", i = 0;
  while (i < ch.length) {
    const b0 = BYTE.get(ch[i]);
    const largo = b0 >= 0xc2 && b0 <= 0xdf ? 2 : b0 >= 0xe0 && b0 <= 0xef ? 3 : b0 >= 0xf0 && b0 <= 0xf4 ? 4 : 0;
    if (largo) {
      const bytes = ch.slice(i, i + largo).map((c) => BYTE.get(c));
      if (bytes.length === largo && bytes.every((b) => b !== undefined)) {
        try { out += dec.decode(new Uint8Array(bytes)); i += largo; continue; } catch {}
      }
    }
    out += ch[i++];
  }
  return out;
}

// Solo se ejecuta cuando se llama directamente (no al importarlo para probar)
if ((process.argv[1] || "").endsWith("corregir-acentos-netlify.mjs")) {
  const siteID = process.env.NETLIFY_SITE_ID || "f0098fc3-7ccf-459a-a215-a040108d89f0";
  const token = process.env.NETLIFY_TOKEN;
  const deVerdad = process.argv.includes("--si");
  if (!token) { console.error("Falta NETLIFY_TOKEN."); process.exit(1); }

  const store = getStore({ name: "ranking", siteID, token, consistency: "strong" });
  const { blobs } = await store.list();
  const cambios = [];
  for (let i = 0; i < blobs.length; i += 10) {
    await Promise.all(blobs.slice(i, i + 10).map(async ({ key }) => {
      const v = await store.get(key);
      if (v === null) return;
      const nuevo = arreglar(v);
      if (nuevo !== v) cambios.push({ key, v, nuevo });
    }));
  }
  console.log(`Netlify: ${blobs.length} claves; ${cambios.length} con acentos estropeados.`);
  for (const c of cambios) {
    const malos = [...new Set(c.v.match(/[^\x00-\x7f]{2,}\S*/gu) || [])].slice(0, 3);
    console.log(`  ${c.key}: ${malos.map((m) => `${m} -> ${arreglar(m)}`).join(", ")}`);
  }
  // Aviso si un alumno con nombre estropeado se ha creado otro jugador con el nombre bien escrito
  const usuarios = new Map();
  for (const { key } of blobs.filter((b) => b.key.startsWith("u/"))) {
    const c = cambios.find((x) => x.key === key);
    const v = c ? c.nuevo : await store.get(key);
    try { const a = JSON.parse(v).alias.toLowerCase(); usuarios.set(a, [...(usuarios.get(a) || []), key]); } catch {}
  }
  for (const [a, ks] of usuarios) if (ks.length > 1) console.log(`  ¡Ojo! Tras corregir habría ${ks.length} jugadores llamados "${a}": ${ks.join(", ")}`);

  if (!deVerdad) {
    console.log("Prueba terminada, no se ha escrito nada. Para corregir: node scripts/corregir-acentos-netlify.mjs --si");
    process.exit(0);
  }
  for (const c of cambios) {
    // Se vuelve a leer justo antes de escribir, por si un alumno lo ha cambiado mientras tanto
    const actual = await store.get(c.key);
    if (actual !== null) await store.set(c.key, arreglar(actual));
  }
  console.log(`Hecho: ${cambios.length} claves corregidas.`);
}
