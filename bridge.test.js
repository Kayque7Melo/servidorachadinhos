import test from "node:test";
import assert from "node:assert/strict";
import { product, handler } from "./bridge.js";
test("Filtra dados privados e anúncios de outra conta", async (t) => {
  const s = { user: "77", access: "teste" };
  const item = {
    status: "active",
    seller_id: 77,
    title: "Produto",
    category_id: "MLB2",
    currency_id: "BRL",
    price: 12.34,
    pictures: [
      { secure_url: "https://http2.mlstatic.com/D_TEST.webp" },
      { secure_url: "https://invalid.example/image" },
    ],
  };
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(opts.headers.Authorization, "Bearer teste");
    const data = {
      "/items/MLB1": item,
      "/items/MLB1/description": { plain_text: "Teste" },
      "/categories/MLB2": {
        name: "Jogos",
        path_from_root: [{ name: "Games" }],
      },
    };
    return Response.json(data[new URL(url).pathname]);
  });
  const p = await product(s, "MLB1");
  assert.equal(p.price, 1234);
  assert.equal(p.department, "Games");
  assert.equal(p.description, "Teste");
  assert.equal(p.photos.length, 1);
  assert(!("seller_id" in p));
  assert.equal(await product({ ...s, user: "88" }, "MLB1"), null);
  item.status = "paused";
  assert.equal(await product(s, "MLB1"), null);
  await assert.rejects(product(s, "../invalid"));
});
test("Rotas privadas recusam chamadas anônimas", async () => {
  const res = {
    setHeader() {},
    status(x) {
      this.code = x;
      return this;
    },
    json() {},
  };
  for (const route of ["products", "connect"]) {
    await handler(route)(
      { method: route === "connect" ? "POST" : "GET", headers: {} },
      res,
    );
    assert.equal(res.code, 401);
  }
});
test("Webhook aceita sondagens sem OAuth e protege eventos reais", async () => {
  const webhook = handler("webhook");
  const res = {
    setHeader() {},
    status(code) {
      this.code = code;
      return this;
    },
    json(data) {
      return data;
    },
    end() {},
  };
  for (const method of ["GET", "HEAD", "POST"]) {
    res.code = 0;
    await webhook({ method, body: {} }, res);
    assert.equal(res.code, 200);
  }
  await webhook(
    { method: "POST", body: { topic: "items", resource: "/items/MLB123" } },
    res,
  );
  assert.ok([400, 503].includes(res.code));
});
