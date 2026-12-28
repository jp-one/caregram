export async function encodeCaregram(dsl: string): Promise<string> {
  const bytes = new TextEncoder().encode(dsl);
  const cs = new CompressionStream("deflate-raw");
  const writer = cs.writable.getWriter();
  writer.write(bytes);
  writer.close();

  const compressed = new Uint8Array(await new Response(cs.readable).arrayBuffer());
  let binary = "";
  for (let i = 0; i < compressed.length; i += 1) {
    binary += String.fromCharCode(compressed[i]);
  }
  const b64 = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `v1:${b64}`;
}

export async function decodeCaregram(hash: string): Promise<string> {
  const raw = hash.replace(/^#/, "");
  if (!raw.startsWith("v1:")) {
    throw new Error("未対応のハッシュバージョンです (v1: のみ対応)");
  }
  const b64 = raw.slice(3).replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(padded);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));

  const ds = new DecompressionStream("deflate-raw");
  const writer = ds.writable.getWriter();
  writer.write(bytes);
  writer.close();

  return await new Response(ds.readable).text();
}
