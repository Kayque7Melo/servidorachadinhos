import { get, put } from "@vercel/blob";
import { randomBytes, createHash, timingSafeEqual } from "node:crypto";
import { waitUntil } from "@vercel/functions";
const env = process.env;
const api = "https://api.mercadolibre.com";
const callback = () =>
  "https://" + env.VERCEL_PROJECT_PRODUCTION_URL + "/api/callback";
const random = () => randomBytes(32).toString("hex");
const ready = () =>
  Boolean(
    env.MELI_CLIENT_ID &&
    env.MELI_CLIENT_SECRET &&
    env.BLOB_READ_WRITE_TOKEN &&
    env.VERCEL_PROJECT_PRODUCTION_URL,
  );
async function load(path) {
  const r = await get(path + ".json", { access: "private", useCache: false });
  return r
    ? { data: await new Response(r.stream).json(), etag: r.blob.etag }
    : { data: null };
}
async function save(path, value, etag) {
  return put(path + ".json", JSON.stringify(value), {
    access: "private",
    allowOverwrite: true,
    ifMatch: etag,
    contentType: "application/json",
  });
}
async function request(path, options = {}) {
  const r = await fetch(api + path, {
    ...options,
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error("ML " + r.status);
  return r.json();
}
async function exchange(fields) {
  const r = await request("/oauth/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: env.MELI_CLIENT_ID,
      client_secret: env.MELI_CLIENT_SECRET,
      ...fields,
    }),
  });
  if (
    !r.refresh_token ||
    !r.access_token ||
    !r.expires_in ||
    !/^\d+$/.test(String(r.user_id))
  )
    throw Error("OAuth");
  return {
    user: String(r.user_id),
    access: r.access_token,
    refresh: r.refresh_token,
    expires: Date.now() + Number(r.expires_in) * 1000,
  };
}
async function session() {
  const { data, etag } = await load("session");
  if (!data || data.expires > Date.now() + 120000) return data;
  // Só uma execução pode usar o refresh token descartável.
  if (data.lock > Date.now()) throw Error("Renovação em andamento");
  const claim = await save(
    "session",
    { ...data, lock: Date.now() + 30000 },
    etag,
  );
  const fresh = await exchange({
    grant_type: "refresh_token",
    refresh_token: data.refresh,
  });
  await save("session", fresh, claim.etag);
  return fresh;
}
const read = (s, path) =>
  request(path, { headers: { Authorization: "Bearer " + s.access } });
const valid = (id) => /^MLB\d+$/.test(id);
export async function product(s, id) {
  if (!valid(id)) throw Error("ID");
  const p = await read(s, "/items/" + id);
  if (
    String(p.seller_id) !== s.user ||
    p.status !== "active" ||
    p.currency_id !== "BRL" ||
    !p.price ||
    p.available_quantity === 0
  )
    return null;
  if (!valid(p.category_id)) throw Error("Categoria");
  const [cat, desc] = await Promise.all([
    read(s, "/categories/" + p.category_id),
    read(s, "/items/" + id + "/description").catch((e) => {
      if (e.message === "ML 404") return {};
      throw e;
    }),
  ]);
  const photos = (p.pictures || [])
    .map((x) => x.secure_url)
    .filter((x) => /^https:\/\/[\w-]+\.mlstatic\.com\/[\w./-]+$/.test(x));
  if (!photos.length) return null;
  return {
    id,
    name: p.title,
    category: cat.name,
    department: cat.path_from_root?.[0]?.name || cat.name,
    description: desc.plain_text || p.title,
    price: Math.round(p.price * 100),
    img: photos[0],
    photos,
    shipping: p.shipping?.free_shipping ? "Frete grátis" : "",
  };
}
async function sync(s, id) {
  const key = "catalog-" + s.user;
  const { data, etag } = await load(key);
  if (!id && data?.updated > Date.now() - 300000) return data.items;
  let items,
    updated = data?.updated || 0;
  if (id) {
    const item = await product(s, id);
    items = (data?.items || []).filter((p) => p.id !== id);
    if (item) items.unshift(item);
  } else {
    const ids = [];
    let scroll;
    do {
      const r = await read(
        s,
        "/users/" +
          s.user +
          "/items/search?status=active&search_type=scan&limit=100" +
          (scroll ? "&scroll_id=" + encodeURIComponent(scroll) : ""),
      );
      if (!r.results.length) break;
      ids.push(...r.results);
      scroll = r.scroll_id;
    } while (scroll);
    const unique = [...new Set(ids)];
    items = [];
    for (let i = 0; i < unique.length; i += 6)
      items.push(
        ...(
          await Promise.all(unique.slice(i, i + 6).map((x) => product(s, x)))
        ).filter(Boolean),
      );
    updated = Date.now();
  }
  await save(key, { updated, items }, etag);
  return items;
}
export function handler(action) {
  return async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const fail = (status, error) => res.status(status).json({ error });
    try {
      // A verificação de disponibilidade não depende da autorização do vendedor.
      if (action === "webhook") {
        if (req.method === "HEAD") return res.status(200).end();
        if (req.method === "GET")
          return res
            .status(200)
            .json({ webhook: "items", method: "POST", configured: ready() });
        const body = req.body;
        if (
          req.method === "POST" &&
          (body == null ||
            body === "" ||
            (typeof body === "object" &&
              !Array.isArray(body) &&
              !Object.keys(body).length))
        )
          return res.status(200).json({ probe: true });
      }
      const post = ["connect", "webhook"].includes(action);
      if (req.method !== (post ? "POST" : "GET")) return fail(405, "method");
      if (action === "health")
        return res.json({ service: "servidorachadinhos", configured: ready() });
      if (action === "products" || action === "connect") {
        const auth = Buffer.from(req.headers.authorization || "");
        const expected = Buffer.from("Bearer " + env.BRIDGE_KEY?.trim());
        if (
          !env.BRIDGE_KEY ||
          auth.length !== expected.length ||
          !timingSafeEqual(auth, expected)
        )
          return fail(401, "unauthorized");
      }
      if (!ready()) return fail(503, "configure_oauth");
      if (action === "connect") {
        const verifier = random(),
          state = random();
        await save("pending", {
          state,
          verifier,
          expires: Date.now() + 600000,
        });
        const params = new URLSearchParams({
          response_type: "code",
          client_id: env.MELI_CLIENT_ID,
          redirect_uri: callback(),
          state,
          code_challenge_method: "S256",
          code_challenge: createHash("sha256")
            .update(verifier)
            .digest("base64url"),
        });
        return res.json({
          url: "https://auth.mercadolivre.com.br/authorization?" + params,
        });
      }
      if (action === "callback") {
        const { code, state } = req.query;
        if (typeof code !== "string" || typeof state !== "string" || !state)
          return fail(400, "invalid_callback");
        const { data, etag } = await load("pending");
        if (!data || data.state !== state || data.expires < Date.now())
          return fail(403, "invalid_state");
        await save("pending", {}, etag);
        const s = await exchange({
          grant_type: "authorization_code",
          code,
          redirect_uri: callback(),
          code_verifier: data.verifier,
        });
        await save("session", s);
        return res.end(
          "Conta conectada ao Achadinhos. Pode fechar esta janela.",
        );
      }
      if (action === "webhook") {
        const { topic, resource, user_id, application_id } = req.body || {};
        if (
          topic !== "items" ||
          String(application_id) !== env.MELI_CLIENT_ID ||
          !/^\/items\/MLB\d+$/.test(resource) ||
          typeof resource !== "string"
        )
          return fail(400, "invalid_event");
        waitUntil(
          (async () => {
            const s = await session();
            if (s && s.user === String(user_id))
              await sync(s, resource.slice(7));
          })().catch(() =>
            console.error(
              "Falha ao sincronizar evento. Nova tentativa na leitura periódica.",
            ),
          ),
        );
        return res.status(200).end();
      }
      const s = await session();
      if (!s) return fail(503, "authorize_seller");
      const items = await sync(s);
      const q = String(req.query.q || "")
        .toLowerCase()
        .trim();
      return res.json({
        items: q
          ? items.filter((x) =>
              (x.name + " " + x.category).toLowerCase().includes(q),
            )
          : items,
      });
    } catch {
      return fail(502, "integration_unavailable");
    }
  };
}
