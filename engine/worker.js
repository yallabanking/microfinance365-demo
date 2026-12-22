// The demo's server: the app's own Python server, running in this browser (Pyodide), on invented data.
// Pages send requests here; nothing leaves the browser. What changes is kept in this browser (IndexedDB),
// shared between the app and the dashboard opened from the same site.
importScripts("https://cdn.jsdelivr.net/pyodide/v0.28.3/full/pyodide.js");

const HERE = self.location.href.replace(/[^/]*$/, "");
let py, bridge;
let queue = Promise.resolve();

const sync = (load) => new Promise((ok, bad) => py.FS.syncfs(load, (e) => (e ? bad(e) : ok())));

function writeTree(root, files, binary) {
  for (const [rel, content] of Object.entries(files)) {
    const path = `${root}/${rel}`;
    py.FS.mkdirTree(path.replace(/\/[^/]*$/, ""));
    py.FS.writeFile(path, binary ? Uint8Array.from(atob(content), (c) => c.charCodeAt(0)) : content);
  }
}

function wipe(dir) {
  for (const name of py.FS.readdir(dir)) {
    if (name === "." || name === "..") continue;
    const p = `${dir}/${name}`;
    if (py.FS.isDir(py.FS.stat(p).mode)) {
      wipe(p);
      py.FS.rmdir(p);
    } else py.FS.unlink(p);
  }
}

async function boot() {
  const [pyodide, bundle] = await Promise.all([
    loadPyodide(),
    fetch(HERE + "bundle.json", { cache: "no-cache" }).then((r) => r.json()),
  ]);
  py = pyodide;
  await py.loadPackage(["sqlite3", "ssl"]);
  writeTree("/srv", bundle.code, false);
  writeTree("/srv/img", bundle.images, true);
  py.FS.mkdirTree("/m365");
  py.FS.mount(py.FS.filesystems.IDBFS, {}, "/m365");
  await sync(true);
  const mark = "/m365/.demo-version";
  const have = py.FS.analyzePath(mark).exists ? py.FS.readFile(mark, { encoding: "utf8" }) : "";
  const fresh = have !== bundle.version;
  if (fresh) {
    wipe("/m365");
    writeTree("/m365", bundle.data, false);
    py.FS.writeFile(mark, bundle.version);
  }
  py.runPython(`import sys; sys.path.insert(0, "/srv")`);
  bridge = py.pyimport("bridge");
  if (fresh) py.pyimport("seed").run();
  await sync(false);
}

const ready = boot();

async function serve({ method, path, headers, body }) {
  await ready;
  await sync(true); // what the other page (app or dashboard) changed
  const out = bridge.handle_js(method, path, JSON.stringify(headers || {}), body ? new Uint8Array(body) : undefined);
  const [status, hdrs, data] = out.toJs();
  out.destroy();
  const bytes = data.toJs ? data.toJs() : data;
  if (data.destroy) data.destroy();
  await sync(false);
  return { status, headers: JSON.parse(hdrs), body: bytes };
}

self.onmessage = (e) => {
  const msg = e.data;
  if (msg.ping) {
    ready.then(() => self.postMessage({ ready: true }), (err) => self.postMessage({ failed: String(err) }));
    return;
  }
  queue = queue.then(() =>
    serve(msg).then(
      (r) => {
        const buf = r.body.buffer.slice(r.body.byteOffset, r.body.byteOffset + r.body.byteLength);
        self.postMessage({ id: msg.id, status: r.status, headers: r.headers, body: buf }, [buf]);
      },
      (err) => self.postMessage({ id: msg.id, status: 599, headers: {}, body: null, error: String(err) })
    )
  );
};
