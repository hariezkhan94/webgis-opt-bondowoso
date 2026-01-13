// ===============================
// WebGIS Waspada OPT Bondowoso
// P = Prioritas (merah), TP = Tidak Prioritas (hijau)
// ===============================

const GEOJSON_URL = "./data/bondowoso_kecamatan.geojson";
const OPT_URL = "./data/opt_bondowoso.json";

let map, layer, geoData, optIndex;
let legendControl;

// DOM refs (diisi saat init)
let elPeriode, elStatus, elApply, elReset, elSearch, tbody;
let stTotal, stP, stTP;

function normName(s) {
  return (s ?? "")
    .toString()
    .trim()
    .toUpperCase()
    .replace(/\s+/g, " ");
}

function kecKeyFromProps(props) {
  const nm = props?.WADMKC || props?.NAMOBJ || props?.nama || "";
  return normName(nm);
}

function statusLabel(v) {
  if (v === "P") return "Prioritas (P)";
  if (v === "TP") return "Tidak Prioritas (TP)";
  return "Tidak ada data";
}

function statusColor(v) {
  if (v === "P") return "#e53935";   // merah
  if (v === "TP") return "#2e7d32";  // hijau
  return "#bdc3c7";                  // NA
}

function listUniqueSorted(arr) {
  const uniq = Array.from(new Set(arr.map(x => (x || "").toString().trim().toUpperCase())));

  return uniq.sort((a, b) => {
    const pa = a.match(/^([A-Z]+)\s*(\d+)$/);
    const pb = b.match(/^([A-Z]+)\s*(\d+)$/);
    if (!pa || !pb) return a.localeCompare(b);

    const mo = { OKT: 10, NOV: 11, DES: 12, JAN: 1, FEB: 2, MAR: 3, APR: 4, MEI: 5, JUN: 6, JUL: 7, AGS: 8, SEP: 9 };
    const ma = mo[pa[1]] ?? 999;
    const mb = mo[pb[1]] ?? 999;

    if (ma !== mb) return ma - mb;
    return Number(pa[2]) - Number(pb[2]);
  });
}

function parsePeriodFromField(fieldName) {
  // OKT1 -> OKT 1
  const m = (fieldName || "").toUpperCase().match(/^([A-Z]+)\s*(\d+)$/);
  if (!m) return null;
  return `${m[1]} ${m[2]}`;
}

function buildOptIndex(optData) {
  const idx = {};
  const periods = [];

  // long format
  if (Array.isArray(optData)) {
    optData.forEach((row) => {
      const kec = normName(row.kecamatan || row.Kecamatan || row.WADMKC || row.NAMOBJ || "");
      const per = (row.periode || row.Periode || "").toString().trim().toUpperCase(); // "OKT 1"
      const st = (row.status || row.Status || "").toString().trim().toUpperCase();   // "P"/"TP"
      if (!kec || !per) return;
      if (!idx[kec]) idx[kec] = {};
      idx[kec][per] = st;
      periods.push(per);
    });
    return { idx, periods: listUniqueSorted(periods) };
  }

  // wide format
  if (optData && typeof optData === "object") {
    Object.keys(optData).forEach((kecName) => {
      const kec = normName(kecName);
      const val = optData[kecName];
      if (!idx[kec]) idx[kec] = {};
      if (val && typeof val === "object") {
        Object.keys(val).forEach((perKey) => {
          const per = perKey.toString().trim().toUpperCase();
          const st = (val[perKey] || "").toString().trim().toUpperCase();
          idx[kec][per] = st;
          periods.push(per);
        });
      }
    });
    return { idx, periods: listUniqueSorted(periods) };
  }

  return { idx: {}, periods: [] };
}

function getStatusForFeature(feature, periodeLabel) {
  const props = feature?.properties || {};
  const kecKey = kecKeyFromProps(props);
  const per = (periodeLabel || "").toString().trim().toUpperCase();

  // 1) dari optIndex
  const st = optIndex?.idx?.[kecKey]?.[per];
  if (st === "P" || st === "TP") return st;

  // 2) fallback baca dari field GeoJSON (OKT1, NOV2, dst.)
  const compact = per.replace(/\s+/g, ""); // "OKT 1" -> "OKT1"
  const v = (props[compact] || props[compact.toUpperCase()] || "").toString().trim().toUpperCase();
  if (v === "P" || v === "TP") return v;

  return "";
}

function styleFeature(feature) {
  const periode = elPeriode.value;
  const v = getStatusForFeature(feature, periode);

  return {
    fillColor: statusColor(v),
    color: "#111",
    weight: 2.5,
    fillOpacity: 0.55,
  };
}

function passFilter(feature) {
  const periode = elPeriode.value;
  const need = elStatus.value; // "" / "P" / "TP"
  const v = getStatusForFeature(feature, periode);
  if (!need) return true;
  return v === need;
}

function updateLegend() {
  const periode = elPeriode.value;

  // Leaflet control (pasti tampil)
  const div = legendControl.getContainer();
  div.innerHTML = `
    <div style="font-weight:700;margin-bottom:8px">Legenda • ${periode}</div>
    <div style="display:flex;align-items:center;gap:8px;margin:6px 0">
      <span style="width:14px;height:14px;border-radius:4px;background:${statusColor("P")};border:1px solid rgba(0,0,0,.25);display:inline-block"></span>
      <span>Prioritas (P)</span>
    </div>
    <div style="display:flex;align-items:center;gap:8px;margin:6px 0">
      <span style="width:14px;height:14px;border-radius:4px;background:${statusColor("TP")};border:1px solid rgba(0,0,0,.25);display:inline-block"></span>
      <span>Tidak Prioritas (TP)</span>
    </div>
    <div style="display:flex;align-items:center;gap:8px;margin:6px 0">
      <span style="width:14px;height:14px;border-radius:4px;background:${statusColor("")};border:1px solid rgba(0,0,0,.25);display:inline-block"></span>
      <span>Tidak ada data</span>
    </div>
  `;
}

function findLayerByKecamatan(kecUpper) {
  let found = null;
  if (!layer) return null;
  layer.eachLayer((l) => {
    const kk = kecKeyFromProps(l.feature?.properties || {});
    if (kk === normName(kecUpper)) found = l;
  });
  return found;
}

function updateUI() {
  if (!geoData || !layer) return;

  const periode = elPeriode.value;
  const need = elStatus.value;
  const q = normName(elSearch.value);

  let total = 0, p = 0, tp = 0;
  tbody.innerHTML = "";

  geoData.features.forEach((f) => {
    const props = f.properties || {};
    const kec = normName(props.WADMKC || props.NAMOBJ || props.nama || "(tanpa nama)");
    const v = getStatusForFeature(f, periode);

    if (need && v !== need) return;
    if (q && !kec.includes(q)) return;

    total++;
    if (v === "P") p++;
    if (v === "TP") tp++;

    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${kec}</td>
      <td>${periode}</td>
      <td>${statusLabel(v)}</td>
    `;
    tr.addEventListener("click", () => {
      const targetLayer = findLayerByKecamatan(kec);
      if (targetLayer) {
        map.fitBounds(targetLayer.getBounds(), { padding: [30, 30] });
        targetLayer.fire("click");
      }
    });
    tbody.appendChild(tr);
  });

  stTotal.textContent = total;
  stP.textContent = p;
  stTP.textContent = tp;

  // refresh styling
  layer.eachLayer((l) => {
    const show = passFilter(l.feature);
    l.setStyle(styleFeature(l.feature));
    if (!show) l.setStyle({ opacity: 0.15, fillOpacity: 0.05 });
  });

  updateLegend();
}

// build periode options
function buildPeriodeOptions() {
  const periods = [];
  if (optIndex?.periods?.length) periods.push(...optIndex.periods);

  // fallback dari field geojson
  const sample = geoData?.features?.[0]?.properties || {};
  Object.keys(sample).forEach((k) => {
    const p = parsePeriodFromField(k);
    if (p) periods.push(p.toUpperCase());
  });

  const finalPeriods = listUniqueSorted(periods);

  elPeriode.innerHTML = "";
  finalPeriods.forEach((p) => {
    const opt = document.createElement("option");
    opt.value = p;
    opt.textContent = p;
    elPeriode.appendChild(opt);
  });

  if (finalPeriods.includes("OKT 1")) elPeriode.value = "OKT 1";
  else if (finalPeriods.length) elPeriode.value = finalPeriods[0];
}

async function init() {
  // DOM refs
  elPeriode = document.getElementById("periode");
  elStatus = document.getElementById("status");
  elApply = document.getElementById("apply");
  elReset = document.getElementById("reset");
  elSearch = document.getElementById("search");
  tbody = document.querySelector("#tbl tbody");

  stTotal = document.getElementById("st_total");
  stP = document.getElementById("st_p");
  stTP = document.getElementById("st_tp");

  // pastikan tombol tidak disabled
  elApply.disabled = false;
  elReset.disabled = false;

  // MAP
  map = L.map("map").setView([-7.98, 113.82], 10);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap",
  }).addTo(map);

  // Legend as Leaflet Control (anti kepotong)
  legendControl = L.control({ position: "bottomright" });
  legendControl.onAdd = () => {
    const div = L.DomUtil.create("div", "legend leaflet-control");
    div.style.background = "rgba(255,255,255,.92)";
    div.style.border = "1px solid rgba(0,0,0,.15)";
    div.style.borderRadius = "12px";
    div.style.padding = "12px";
    div.style.minWidth = "200px";
    div.style.zIndex = "9999";
    div.style.boxShadow = "0 10px 24px rgba(0,0,0,.12)";
    return div;
  };
  legendControl.addTo(map);

  // load data
  const [gj, opt] = await Promise.all([
    fetch(GEOJSON_URL).then((r) => r.json()),
    fetch(OPT_URL).then((r) => r.json()),
  ]);

  geoData = gj;
  optIndex = buildOptIndex(opt);

  buildPeriodeOptions();

  layer = L.geoJSON(geoData, {
    style: styleFeature,
    onEachFeature: (feature, l) => {
      l.on("click", () => {
        const props = feature.properties || {};
        const kec = (props.WADMKC || props.NAMOBJ || props.nama || "(tanpa nama)").toString().trim();
        const periode = elPeriode.value;
        const v = getStatusForFeature(feature, periode);

        l.bindPopup(`
          <b>${kec}</b><br>
          Periode: ${periode}<br>
          Status: <b>${statusLabel(v)}</b>
        `).openPopup();
      });
    },
  }).addTo(map);

  map.fitBounds(layer.getBounds());

  // events (dipasang setelah semua siap)
  elApply.addEventListener("click", updateUI);
  elReset.addEventListener("click", () => {
    elStatus.value = "";
    elSearch.value = "";
    updateUI();
  });
  elPeriode.addEventListener("change", updateUI);
  elStatus.addEventListener("change", updateUI);
  elSearch.addEventListener("input", updateUI);

  updateUI();
}

// jalan setelah DOM siap
window.addEventListener("DOMContentLoaded", () => {
  init().catch((err) => {
    console.error(err);
    alert("Gagal memuat data. Cek file GeoJSON/JSON di folder data/.");
  });
});
