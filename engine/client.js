// Sends the page's server requests (/api/… and /admin/api/…) to the demo server in a worker instead of the network.
// Map pictures come straight from the map services, as the real server would fetch them.
(function () {
  const engine = document.currentScript.src.replace(/[^/]*$/, "");
  const worker = new Worker(engine + "worker.js");
  const waiting = new Map();
  let next = 1;
  const realFetch = window.fetch.bind(window);

  const TILES = {
    map: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
    sat: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
    labels: (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/${z}/${y}/${x}`,
  };

  // the overlay shown while the server starts (first visit: about 10–30 seconds)
  const cover = document.createElement("div");
  cover.setAttribute("role", "status");
  cover.style.cssText =
    "position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;" +
    "background:#143A3B;font:16px/1.7 'Plex Arabic','Segoe UI',Tahoma,sans-serif;color:#fff;direction:rtl;text-align:center;padding:24px";
  // the logo's arch fills while the server starts; it slows near the end, because the time left is not known
  cover.innerHTML =
    "<style>@font-face{font-family:'Plex Arabic';font-weight:400 700;src:url(" + engine + "../admin/fonts/ar-600.woff2)}" +
    "@keyframes m365fill{0%{transform:translateY(100%)}45%{transform:translateY(38%)}100%{transform:translateY(8%)}}" +
    "@media (prefers-reduced-motion:reduce){.m365f{animation:none!important;transform:translateY(40%)}}</style>" +
    '<div><svg width="132" height="176" viewBox="0 0 132 176" aria-hidden="true" style="display:block;margin:0 auto 26px">' +
    '<defs><clipPath id="m365a"><path d="M22 176V66a44 44 0 0 1 88 0v110z"/></clipPath></defs>' +
    '<path d="M2 176V66a64 64 0 0 1 128 0v110" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="2"/>' +
    '<g clip-path="url(#m365a)"><rect x="22" y="22" width="88" height="154" fill="#fff" fill-opacity=".1"/>' +
    '<rect class="m365f" x="22" y="22" width="88" height="154" fill="#E2703F" style="animation:m365fill 26s cubic-bezier(.2,.7,.3,1) both"/></g></svg>' +
    '<div style="font-weight:600;font-size:26px;direction:ltr">Microfinance 365</div>' +
    '<div style="font-size:17px;margin-top:6px">بيجهّز نسخة التجربة</div>' +
    '<div style="color:#CFE0DE;margin-top:2px">أول مرة بتاخد حوالي نص دقيقة</div></div>';
  let shown = false;
  const showCover = () => {
    if (shown || !document.body) return;
    shown = true;
    document.body.appendChild(cover);
  };
  const started = new Promise((ok) => {
    worker.addEventListener("message", function f(e) {
      if (e.data && (e.data.ready || e.data.failed)) {
        worker.removeEventListener("message", f);
        if (e.data.failed) {
          cover.innerHTML = '<div style="font-weight:600;font-size:18px">نسخة التجربة ما اشتغلتش. حدّث الصفحة وحاول تاني.</div>';
          showCover();
        } else cover.remove();
        ok();
      }
    });
  });
  window.m365DemoReady = started;
  worker.postMessage({ ping: true });
  setTimeout(() => started.then(() => {}), 0);
  const coverTimer = setTimeout(showCover, 800);
  started.then(() => clearTimeout(coverTimer));

  worker.onmessage = (e) => {
    const m = e.data;
    if (!m || !m.id) return;
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    w(m);
  };

  const isServer = (u) => u.origin === location.origin && /\/(admin\/)?api\//.test(u.pathname);

  function tile(path) {
    const m = path.match(/\/api\/tile\/(?:(sat|labels)\/)?(\d+)\/(\d+)\/(\d+)/);
    return m ? TILES[m[1] || "map"](m[2], m[3], m[4]) : null;
  }

  window.fetch = async function (input, init) {
    const req = new Request(input, init);
    const u = new URL(req.url);
    if (!isServer(u)) return realFetch(input, init);
    const path = u.pathname.replace(/^.*?(\/(admin\/)?api\/)/, "$1") + u.search;
    const t = tile(path);
    if (t) {
      try {
        const r = await realFetch(t);
        return new Response(await r.arrayBuffer(), { status: r.status, headers: { "Content-Type": r.headers.get("Content-Type") || "image/png" } });
      } catch (_) {
        return new Response(JSON.stringify({ message: "الخريطة مش متاحة دلوقتي" }), { status: 502 });
      }
    }
    const headers = {};
    req.headers.forEach((v, k) => (headers[k] = v));
    const body = req.method === "GET" || req.method === "HEAD" ? null : await req.arrayBuffer();
    const id = next++;
    const answer = await new Promise((ok) => {
      waiting.set(id, ok);
      worker.postMessage({ id, method: req.method, path, headers, body }, body ? [body] : []);
    });
    if (answer.error) console.warn("demo server:", answer.error);
    const status = answer.status === 599 ? 500 : answer.status;
    const noBody = status === 204 || status === 304;
    return new Response(noBody ? null : answer.body, { status, headers: answer.headers || {} });
  };
})();
