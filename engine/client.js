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
    "background:rgba(255,255,255,.96);font:16px/1.7 system-ui,'Segoe UI',Tahoma,sans-serif;color:#222;direction:rtl;text-align:center;padding:24px";
  cover.innerHTML =
    '<div><div style="font-weight:700;font-size:18px">بيجهّز نسخة التجربة…</div>' +
    '<div style="color:#555">أول مرة بتاخد من 10 لـ 30 ثانية. البيانات كلها وهمية وبتفضل على جهازك.</div></div>';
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
          cover.innerHTML = '<div style="font-weight:700">نسخة التجربة ما اشتغلتش. حدّث الصفحة وحاول تاني.</div>';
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
