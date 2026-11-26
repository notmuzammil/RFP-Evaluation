"use strict";
// RFP Evaluation — plain JS front end. All text from RFPs is inserted with textContent (never as HTML).

const $view = document.getElementById("view");
let pollTimer = null;

// ---------- helpers ----------------------------------------------------------------------------------------------
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

async function api(method, path, body, isForm) {
  const opts = { method, headers: {} };
  if (body !== undefined) {
    if (isForm) opts.body = body;
    else { opts.body = JSON.stringify(body); opts.headers["Content-Type"] = "application/json"; }
  }
  const res = await fetch(path, opts);
  if (res.status === 204) return null;
  const type = res.headers.get("content-type") || "";
  const data = type.includes("json") ? await res.json() : await res.text();
  if (!res.ok) throw new Error((data && data.detail) ? data.detail : `${res.status} ${res.statusText}`);
  return data;
}

function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => { t.hidden = true; }, 3500);
}

function fmtPKR(n) {
  if (n === null || n === undefined || isNaN(n)) return "";
  if (Math.abs(n) >= 1e6) return `PKR ${(n / 1e6).toLocaleString(undefined, { maximumFractionDigits: 2 })} million`;
  return `PKR ${Number(n).toLocaleString()}`;
}
function fmtNum(n) { return Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 }); }
function fmtDate(iso) {
  if (!iso) return "";
  const d = new Date(iso.length === 10 ? iso + "T00:00" : iso);
  if (isNaN(d)) return iso;
  const opts = { weekday: "short", day: "numeric", month: "short", year: "numeric" };
  if (iso.length > 10) Object.assign(opts, { hour: "2-digit", minute: "2-digit" });
  return d.toLocaleString(undefined, opts);
}
function pageLink(rfpId, src, label) {
  if (!src || !src.pdf_page) return null;
  const printed = src.printed_page || src.page;
  return h("a", { href: `/api/rfps/${rfpId}/pdf#page=${src.pdf_page}`, target: "_blank", rel: "noopener" },
    label || (printed ? `p.${printed}` : `PDF p.${src.pdf_page}`));
}
function pageLinks(rfpId, sources) {
  const seen = new Set(), out = [];
  for (const s of sources || []) {
    const key = s.pdf_page; if (seen.has(key)) continue; seen.add(key);
    if (out.length) out.push(", ");
    out.push(pageLink(rfpId, s));
  }
  return out;
}
function stopPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }

const STATUS = {
  met: ["Met", "ok"], not_met: ["Not met", "bad"], partial: ["Partly met", "warn"], unknown: ["Not answered", ""],
  na: ["Not applicable", "info"], needs_review: ["Needs review", "warn"],
};
const VERDICT = { eligible: "Eligible", not_eligible: "Not eligible", needs_review: "Needs review" };
const OPTION_LABEL = {
  yes: "Yes", no: "No", partial: "Partly", unsure: "Unsure", na: "N/A",
  ready: "Ready", partly: "Partly ready", not_ready: "Not ready", have: "We have it", need: "Need to prepare",
};
const GROUPS = [
  ["eligibility", "Eligibility (knock-out)", "Failing any of these usually means the bid is rejected."],
  ["bid_rules", "Bid rules", "Conditions for submitting a valid bid."],
  ["scoring", "Scored items", "These earn technical marks but are not pass/fail."],
  ["documents", "Documents checklist", "Documents to include with the bid."],
];

// ---------- router -------------------------------------------------------------------------------------------------
async function route() {
  stopPolling();
  const hash = location.hash || "#/";
  document.querySelectorAll("[data-nav]").forEach(a =>
    a.classList.toggle("active", (a.dataset.nav === "profile") === hash.startsWith("#/profile")));
  const m = hash.match(/^#\/rfp\/([\w-]+)/);
  try {
    if (m) await viewRfp(m[1]);
    else if (hash.startsWith("#/profile")) await viewProfile();
    else await viewHome();
  } catch (err) {
    $view.replaceChildren(h("div", { class: "card" }, h("h2", {}, "Something went wrong"), h("p", {}, err.message)));
  }
}
window.addEventListener("hashchange", route);

// ---------- home: upload + list -----------------------------------------------------------------------------------
async function viewHome() {
  const fileInput = h("input", { type: "file", accept: "application/pdf,.pdf", id: "file" });
  const ocr = h("input", { type: "checkbox", id: "ocr", checked: true });
  const chosen = h("div", { class: "muted small" }, "No file chosen");
  const uploadBtn = h("button", { class: "btn primary", disabled: true }, "Upload and analyse");
  fileInput.addEventListener("change", () => {
    chosen.textContent = fileInput.files[0] ? fileInput.files[0].name : "No file chosen";
    uploadBtn.disabled = !fileInput.files[0];
  });
  const drop = h("div", { class: "drop" },
    h("p", {}, "Drop an RFP PDF here, or ", h("label", { for: "file", class: "btn" }, "choose a file")),
    fileInput, chosen);
  fileInput.style.display = "none";
  drop.addEventListener("dragover", e => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", e => {
    e.preventDefault(); drop.classList.remove("over");
    if (e.dataTransfer.files[0]) { fileInput.files = e.dataTransfer.files; fileInput.dispatchEvent(new Event("change")); }
  });
  uploadBtn.addEventListener("click", async () => {
    const form = new FormData();
    form.append("file", fileInput.files[0]);
    form.append("ocr", ocr.checked ? "true" : "false");
    uploadBtn.disabled = true; uploadBtn.textContent = "Uploading…";
    try {
      const rfp = await api("POST", "/api/rfps", form, true);
      location.hash = `#/rfp/${rfp.id}`;
    } catch (err) { toast(err.message); uploadBtn.disabled = false; uploadBtn.textContent = "Upload and analyse"; }
  });

  const tableBody = h("tbody");
  const list = h("div", { class: "card" }, h("h2", { style: "margin-top:0" }, "Tenders"),
    h("div", { class: "table-wrap" }, h("table", {},
      h("thead", {}, h("tr", {}, h("th", {}, "Tender"), h("th", {}, "Status"), h("th", {}, "Deadline"), h("th", {}, ""))),
      tableBody)));

  $view.replaceChildren(h("div", { class: "stack" },
    h("div", { class: "card stack" },
      h("h1", {}, "Upload a tender"),
      h("p", { class: "muted" }, "The RFP is read page by page, its eligibility and evaluation criteria are extracted with page references, and turned into questions for the company to answer."),
      drop,
      h("div", { class: "row" },
        h("label", { class: "row", style: "gap:.4rem" }, ocr, "Read scanned pages with OCR"),
        h("span", { class: "muted small" }, "First read of a scanned page takes ~8 s; repeats are instant."),
        h("span", { class: "spacer" }), uploadBtn)),
    list));

  async function refresh() {
    const rfps = await api("GET", "/api/rfps");
    tableBody.replaceChildren(...(rfps.length ? rfps.map(rfpRow) : [h("tr", {}, h("td", { colspan: 4, class: "empty" }, "No tenders yet."))]));
    const busy = rfps.some(r => r.status === "queued" || r.status === "processing");
    if (busy && !pollTimer) pollTimer = setInterval(refresh, 2000);
    if (!busy) stopPolling();
  }
  await refresh();
}

function statusCell(r) {
  if (r.status === "ready") return h("span", { class: "badge ok" }, "Ready");
  if (r.status === "failed") return h("div", {}, h("span", { class: "badge bad" }, "Failed"), h("div", { class: "small muted" }, r.error || ""));
  const pct = r.total ? Math.round(100 * r.done / r.total) : 0;
  return h("div", {}, h("span", { class: "badge info" }, r.status === "queued" ? "Queued" : "Processing"),
    h("div", { class: "small" }, `${r.stage || ""}${r.total > 1 ? ` ${r.done}/${r.total}` : ""} ${r.note || ""}`),
    h("div", { class: "progress" }, h("span", { style: `width:${pct}%` })));
}

function rfpRow(r) {
  const actions = h("div", { class: "row" });
  actions.append(h("a", { class: "btn small", href: `#/rfp/${r.id}` }, "Open"));
  if (r.status === "failed") actions.append(h("button", { class: "btn small", onclick: async () => {
    await api("POST", `/api/rfps/${r.id}/retry`); route(); } }, "Retry"));
  if (r.status !== "processing") actions.append(h("button", { class: "btn small danger", onclick: async () => {
    if (!confirm(`Delete "${r.filename}" and its answers?`)) return;
    await api("DELETE", `/api/rfps/${r.id}`); route(); } }, "Delete"));
  return h("tr", {},
    h("td", {}, h("div", {}, h("strong", {}, r.title || r.filename)),
      h("div", { class: "small muted" }, [r.reference, r.title ? r.filename : null, r.page_count ? `${r.page_count} pages` : null].filter(Boolean).join(" · ")),
      r.conflicts ? h("span", { class: "badge warn" }, `${r.conflicts} conflict(s) to decide`) : null),
    h("td", {}, statusCell(r)),
    h("td", {}, r.deadline ? fmtDate(r.deadline) : ""),
    h("td", {}, actions));
}

// ---------- one RFP ------------------------------------------------------------------------------------------------
async function viewRfp(id) {
  const rfp = await api("GET", `/api/rfps/${id}`);
  if (rfp.status !== "ready") {
    $view.replaceChildren(h("div", { class: "card stack" },
      h("h1", {}, rfp.filename), statusCell(rfp),
      rfp.status === "failed" ? h("button", { class: "btn", onclick: async () => { await api("POST", `/api/rfps/${id}/retry`); route(); } }, "Retry") : null,
      h("p", { class: "muted small" }, "This page refreshes by itself.")));
    if (rfp.status !== "failed") pollTimer = setInterval(async () => {
      const r = await api("GET", `/api/rfps/${id}`);
      if (r.status !== rfp.status || r.status === "ready" || r.done !== rfp.done || r.stage !== rfp.stage) route();
    }, 2000);
    return;
  }
  const [qv, result] = await Promise.all([api("GET", `/api/rfps/${id}/questions`), api("GET", `/api/rfps/${id}/result`)]);
  const state = { id, rfp, result, questions: qv.questions, evaluation: qv.evaluation, tab: "questions", filter: "all" };

  const header = h("div", { class: "card" },
    h("div", { class: "row" },
      h("div", {}, h("h1", {}, rfp.title || rfp.filename),
        h("div", { class: "muted small" }, [rfp.reference, rfp.filename, `${rfp.page_count} pages`, rfp.profile].filter(Boolean).join(" · "))),
      h("span", { class: "spacer" }),
      rfp.deadline ? h("div", {}, h("div", { class: "small muted" }, "Bid deadline"), h("strong", {}, fmtDate(rfp.deadline))) : null,
      h("a", { class: "btn", href: `/api/rfps/${id}/pdf`, target: "_blank", rel: "noopener" }, "Open PDF")));
  const verdict = h("div", { class: "card verdict" });
  const tabs = h("div", { class: "tabs", role: "tablist" });
  const body = h("div");
  state.renderVerdict = () => renderVerdict(state, verdict);
  state.renderBody = () => {
    tabs.replaceChildren(...[["questions", "Questions"], ["findings", "Findings"], ["report", "Report & files"]].map(([k, label]) =>
      h("button", { class: state.tab === k ? "active" : "", role: "tab", onclick: () => { state.tab = k; state.renderBody(); } }, label)));
    body.replaceChildren(state.tab === "questions" ? renderQuestions(state) : state.tab === "findings" ? renderFindings(state) : renderReport(state));
  };
  // the verdict is a direct child of the page so it stays pinned under the top bar while scrolling
  verdict.style.marginTop = ".75rem";
  $view.replaceChildren(header, verdict, tabs, body);
  state.renderVerdict(); state.renderBody();
}

function renderVerdict(state, box) {
  const ev = state.evaluation;
  const score = ev.score;
  const scoreText = score ? h("div", {}, h("div", { class: "small muted" }, "Estimated technical score"),
    h("strong", {}, score.min === score.max ? fmtNum(score.min) : `${fmtNum(score.min)} – ${fmtNum(score.max)}`),
    score.total ? ` of ${fmtNum(score.total)}` : "",
    score.passing !== null && score.passing !== undefined ? h("span", { class: "muted" }, ` (pass ≥ ${fmtNum(score.passing)})`) : "",
    score.outlook ? h("span", { class: `badge ${score.outlook === "likely_pass" ? "ok" : score.outlook === "likely_fail" ? "bad" : "warn"}`, style: "margin-left:.4rem" },
      { likely_pass: "likely pass", likely_fail: "likely fail", uncertain: "uncertain" }[score.outlook]) : "") : null;
  const gaps = ev.gaps.length ? h("details", {}, h("summary", {}, `${ev.gaps.length} gap(s) to look at`),
    h("ul", {}, ev.gaps.map(g => h("li", {}, `${g.qid}: ${g.text} `, h("span", { class: `badge ${STATUS[g.status][1]}` }, STATUS[g.status][0]), g.note ? h("span", { class: "muted small" }, ` ${g.note}`) : null)))) : null;
  const save = h("button", { class: "btn", onclick: async () => {
    try { const r = await api("POST", `/api/rfps/${state.id}/profile`); toast(`Saved ${r.saved} answer(s) to the company profile`); }
    catch (err) { toast(err.message); } } }, "Save answers to company profile");
  box.replaceChildren(
    h("div", { class: `big ${ev.verdict}` }, VERDICT[ev.verdict]),
    h("div", { class: "stack" },
      h("div", { class: "row" }, h("span", {}, `${ev.answered} of ${ev.total_questions} questions answered`), scoreText,
        ev.documents_to_prepare.length ? h("span", { class: "badge warn" }, `${ev.documents_to_prepare.length} document(s) to prepare`) : null),
      gaps),
    save);
}

// ---------- questions ----------------------------------------------------------------------------------------------
function renderQuestions(state) {
  const filters = h("div", { class: "row", style: "margin-bottom:1rem" },
    ...[["all", "All"], ["unanswered", "Unanswered"], ["flagged", "Needs attention"]].map(([k, label]) =>
      h("button", { class: `btn small ${state.filter === k ? "primary" : ""}`, onclick: () => { state.filter = k; state.renderBody(); } }, label)));
  const out = h("div", {}, filters);
  for (const [group, title, desc] of GROUPS) {
    let qs = state.questions.filter(q => q.group === group);
    if (state.filter === "unanswered") qs = qs.filter(q => !q.answer);
    if (state.filter === "flagged") qs = qs.filter(q => q.flags.length || ["not_met", "partial", "needs_review"].includes(state.evaluation.results[q.qid].status));
    if (!qs.length) continue;
    out.append(h("h2", {}, title, " ", h("span", { class: "muted small" }, `(${qs.length})`)), h("p", { class: "muted small", style: "margin-top:-.5rem" }, desc));
    const list = h("div", { class: "stack" });
    for (const q of qs) list.append(group === "documents" ? renderChecklist(state, q) : renderQuestion(state, q));
    out.append(list);
  }
  if (out.childElementCount === 1) out.append(h("p", { class: "empty" }, "Nothing here."));
  return out;
}

async function saveAnswer(state, q, payload, statusEl) {
  try {
    state.evaluation = await api("PUT", `/api/rfps/${state.id}/answers/${q.qid}`, payload);
    q.answer = payload; q.prefill = null;
    updateStatus(state, q, statusEl);
    state.renderVerdict();
  } catch (err) { toast(`${q.qid}: ${err.message}`); }
}

function updateStatus(state, q, el) {
  const r = state.evaluation.results[q.qid];
  const [label, cls] = q.group === "documents"
    ? ({ met: ["We have it", "ok"], not_met: ["To prepare", "warn"], na: ["N/A", "info"] }[r.status] || ["Not answered", ""])
    : STATUS[r.status];
  const parts = [h("span", { class: `badge ${cls}` }, label)];
  if (q.scoring && r.points) {
    const p = r.points;
    parts.push(h("span", { class: "small" }, `Marks: ${p.min === p.max ? fmtNum(p.min) : `${fmtNum(p.min)}–${fmtNum(p.max)}`} of ${fmtNum(q.scoring.max)}`));
  }
  if (r.value !== null && r.value !== undefined && q.type === "number_series")
    parts.push(h("span", { class: "small muted" }, `${(q.rule || {}).kind === "avg_min" ? "Average" : "Total"}: ${fmtPKR(r.value)}`));
  if (r.note && r.status !== "met") parts.push(h("span", { class: "small muted" }, r.note));
  el.replaceChildren(...parts);
}

function optionButtons(q, current, onPick, only) {
  const name = `opt-${q.qid}`;
  return h("div", { class: "options", role: "radiogroup" }, (only || q.options).map(o =>
    h("label", {}, h("input", { type: "radio", name, value: o, checked: current === o, onchange: () => onPick(o) }), OPTION_LABEL[o] || o)));
}

function describe(q, a) {
  if (!a) return "";
  if (a.values) return q.fields.filter(f => a.values[f] !== undefined).map(f => `${f}: ${fmtPKR(a.values[f])}`).join(", ");
  if (a.value !== undefined) return `${fmtNum(a.value)} ${q.unit || ""}`.trim();
  return OPTION_LABEL[a.option] || a.option;
}

function renderQuestion(state, q) {
  const statusEl = h("div", { class: "status-line" });
  const a = q.answer || {};
  const inputs = h("div");
  const commit = payload => saveAnswer(state, q, { ...payload, comment: comment.value }, statusEl);

  if (q.type === "yes_no" || q.type === "readiness") {
    inputs.append(optionButtons(q, a.option, o => commit({ option: o })));
  } else if (q.type === "number_series") {
    const boxes = {};
    const grid = h("div", { class: "fields" }, q.fields.map(f => {
      boxes[f] = h("input", { type: "text", inputmode: "decimal", placeholder: "PKR", value: a.values && a.values[f] !== undefined ? a.values[f] : "" });
      const hint = h("div", { class: "small muted" }, a.values && a.values[f] !== undefined ? fmtPKR(a.values[f]) : "");
      boxes[f].addEventListener("input", () => { const n = Number(boxes[f].value.replace(/,/g, "")); hint.textContent = boxes[f].value && !isNaN(n) ? fmtPKR(n) : ""; });
      boxes[f].addEventListener("change", () => {
        const values = {};
        for (const [k, el] of Object.entries(boxes)) if (el.value.trim() !== "") values[k] = el.value.trim();
        if (Object.keys(values).length) commit({ option: "value", values });
      });
      return h("div", {}, h("label", {}, f, boxes[f]), hint);
    }));
    inputs.append(grid, optionButtons(q, a.option === "value" ? null : a.option, o => commit({ option: o }), ["unsure", "na"]));
  } else {  // count / number
    const box = h("input", { type: "number", min: "0", step: "any", style: "max-width:12rem", placeholder: q.unit || "number", value: a.value !== undefined ? a.value : "" });
    box.addEventListener("change", () => { if (box.value !== "") commit({ option: "value", value: box.value }); });
    inputs.append(h("div", { class: "row", style: "margin-top:.6rem" }, box, h("span", { class: "muted" }, q.unit || "")),
      optionButtons(q, a.option === "value" ? null : a.option, o => commit({ option: o }), ["unsure", "na"]));
  }
  const comment = h("textarea", { placeholder: "Comment (optional) — e.g. where the proof is", rows: 1 }, a.comment || "");
  comment.addEventListener("change", () => { if (q.answer) commit({ ...q.answer }); });

  const prefill = q.prefill ? h("div", { class: "prefill" },
    `From the company profile (saved ${fmtDate(q.prefill.updated_at.slice(0, 10))}): ${describe(q, q.prefill)}`,
    q.prefill.missing && q.prefill.missing.length ? ` — still needed: ${q.prefill.missing.join(", ")}` : "", " ",
    h("button", { class: "btn small", onclick: () => {
      const p = { option: q.prefill.option, from_profile: true };
      if (q.prefill.values) p.values = q.prefill.values; if (q.prefill.value !== undefined) p.value = q.prefill.value;
      commit(p).then(() => state.renderBody());
    } }, "Use this answer")) : null;

  const badges = h("div", { class: "row", style: "gap:.35rem" },
    h("span", { class: "badge" }, q.qid),
    q.mandatory ? h("span", { class: "badge bad" }, "Mandatory") : h("span", { class: "badge info" }, "Scored"),
    q.scoring ? h("span", { class: "badge info" }, `up to ${fmtNum(q.scoring.max)} marks`) : null,
    q.scoring && q.mandatory ? h("span", { class: "badge" }, `also criterion ${q.scoring.criterion}`) : null);

  updateStatus(state, q, statusEl);
  return h("div", { class: "card q" },
    h("div", {}, badges, h("div", { class: "qtext" }, q.text),
      q.llm && q.llm.rewritten ? h("div", { class: "small muted", title: `Template wording: ${q.llm.template_text}` }, "Wording made specific by the AI model (numbers checked against the RFP)") : null,
      q.help ? h("div", { class: "help" }, q.help) : null,
      q.flags.map(f => h("div", { class: "flag" }, "⚠ ", f)), prefill, inputs,
      h("div", { style: "margin-top:.6rem" }, comment), statusEl,
      q.scoring && q.scoring.slabs.length ? h("details", { class: "small", style: "margin-top:.4rem" }, h("summary", {}, "How marks are given"),
        h("ul", { class: "slabs" }, q.scoring.slabs.map(s => h("li", {}, `${s.condition} → ${fmtNum(s.points)}`)))) : null),
    renderSource(state, q.source));
}

function renderSource(state, src) {
  return h("div", { class: "source" },
    h("div", { class: "row small" }, h("strong", {}, "In the RFP"), h("span", { class: "muted" }, [src.page ? `page ${src.page}` : null, src.section].filter(Boolean).join(" · ")),
      h("span", { class: "spacer" }), pageLink(state.id, src, "Open page")),
    h("blockquote", {}, src.text));
}

function renderChecklist(state, q) {
  const statusEl = h("div", { class: "status-line", style: "margin:0" });
  updateStatus(state, q, statusEl);
  const a = q.answer || {};
  return h("div", { class: "card row" },
    h("div", { style: "flex:1;min-width:14rem" }, h("strong", {}, q.text), h("div", { class: "small muted" }, q.help, " · ", pageLink(state.id, q.source))),
    q.prefill ? h("span", { class: "badge info" }, `profile: ${OPTION_LABEL[q.prefill.option]}`) : null,
    optionButtons(q, a.option, o => saveAnswer(state, q, { option: o }, statusEl)), statusEl);
}

// ---------- findings -----------------------------------------------------------------------------------------------
function renderFindings(state) {
  const { result, id } = state;
  const F = result.findings;
  const by = (...cats) => F.filter(f => cats.includes(f.category));
  const out = h("div", { class: "stack" });
  const section = (title, rows, cols) => {
    if (!rows.length) return;
    out.append(h("div", { class: "card" }, h("h2", { style: "margin-top:0" }, title),
      h("div", { class: "table-wrap" }, h("table", {}, h("thead", {}, h("tr", {}, cols.map(c => h("th", {}, c)))), h("tbody", {}, rows)))));
  };
  const flagged = F.filter(f => f.flags.length);
  section("Needs a human decision", flagged.map(f => h("tr", {}, h("td", {}, f.summary, f.flags.map(x => h("div", { class: "flag" }, x))), h("td", {}, pageLinks(id, f.sources)))), ["Item", "Pages"]);
  section("Key dates", by("DATES").map(f => h("tr", {}, h("td", {}, f.summary), h("td", {}, pageLinks(id, f.sources)))), ["Date", "Pages"]);
  const overridden = f => (f.data.overridden || []).map(o => h("div", { class: "small muted" },
    `Standard text elsewhere says “${o.display}” (p.${o.pages.join(", ")}) — set aside: ${o.why}.`));
  section("Bid rules and securities", by("ELIG_STRUCT", "BID_RULES", "SECURITY").filter(f => f.data.number === undefined && !f.flags.length)
    .map(f => h("tr", {}, h("td", {}, f.summary, overridden(f)), h("td", {}, pageLinks(id, f.sources)))), ["Rule", "Pages"]);
  section("Eligibility criteria", F.filter(f => f.data.requirement).sort((a, b) => a.data.number - b.data.number).map(f =>
    h("tr", {}, h("td", {}, f.data.number), h("td", {}, f.data.requirement), h("td", {}, f.data.document_required ? "Yes" : ""),
      h("td", {}, f.data.also_scored_in ? `criterion ${f.data.also_scored_in}` : ""), h("td", {}, pageLinks(id, f.sources)))),
    ["#", "Requirement", "Proof", "Also scored", "Page"]);
  const method = by("EVAL_METHOD").find(f => f.data.technical_marks !== undefined);
  const evals = by("EVAL_TECH");
  if (method || evals.length) {
    const checks = method ? Object.entries(method.data.checks) : [];
    out.append(h("div", { class: "card" }, h("h2", { style: "margin-top:0" }, "Technical evaluation"),
      method ? h("p", {}, method.summary, " ", checks.every(([, ok]) => ok) ? h("span", { class: "badge ok" }, "marks add up") : h("span", { class: "badge bad" }, "marks do not add up")) : null,
      h("div", { class: "table-wrap" }, h("table", {}, h("thead", {}, h("tr", {}, ["#", "Criterion", "Max", "How it is scored", "Page"].map(c => h("th", {}, c)))),
        h("tbody", {}, evals.map(f => h("tr", {}, h("td", {}, f.data.number), h("td", {}, f.data.criterion), h("td", {}, f.data.max_marks ?? "?"),
          h("td", {}, f.data.slabs.length ? h("ul", { class: "slabs" }, f.data.slabs.map(s => h("li", {}, `${s.condition} → ${s.points}`))) : `${f.data.scored_by}`),
          h("td", {}, pageLinks(id, f.sources)))))))));
  }
  section("Other key terms", by("TECH_COMPLIANCE", "COMMERCIAL").map(f => h("tr", {}, h("td", {}, f.summary), h("td", {}, pageLinks(id, f.sources)))), ["Term", "Pages"]);
  section("Other information", by("OTHER", "EVAL_METHOD").filter(f => !f.data.technical_marks && !f.data.bds_entries).map(f =>
    h("tr", {}, h("td", {}, f.data.text || f.summary, f.data.positions ? h("ol", {}, f.data.positions.map(p => h("li", {}, p.title))) : null), h("td", {}, pageLinks(id, f.sources)))), ["Item", "Pages"]);
  const bds = F.find(f => f.data.bds_entries);
  if (bds) out.append(h("details", { class: "card" }, h("summary", {}, `Bid Data Sheet — all ${bds.data.bds_entries.length} entries (tender-specific values that override the standard instructions)`),
    h("div", { class: "table-wrap" }, h("table", {}, h("thead", {}, h("tr", {}, ["Clause", "Value", "Page"].map(c => h("th", {}, c)))),
      h("tbody", {}, bds.data.bds_entries.map(e => h("tr", {}, h("td", {}, e.clause), h("td", {}, e.text), h("td", {}, pageLink(id, e)))))))));
  const cands = result.candidates.filter(c => !c.boilerplate);
  if (cands.length) out.append(h("details", { class: "card" }, h("summary", {}, `Other requirement-like paragraphs to review (${cands.length}, standard text excluded)`),
    h("div", { class: "table-wrap" }, h("table", {}, h("tbody", {}, cands.map(c => h("tr", {},
      h("td", {}, h("span", { class: `badge ${c.disqualification ? "bad" : ""}` }, c.category)), h("td", { class: "small" }, c.text),
      h("td", {}, pageLink(id, c)))))))));
  if (!out.childElementCount) out.append(h("p", { class: "empty" }, "No findings were extracted from this document."));
  return out;
}

// ---------- report & files -------------------------------------------------------------------------------------------
function renderReport(state) {
  const { result, id } = state;
  const d = result.document, p = result.processing, o = d.ocr || {};
  return h("div", { class: "stack" },
    h("div", { class: "card row" },
      h("a", { class: "btn", href: `/api/rfps/${id}/report`, download: `${state.rfp.filename}.report.md` }, "Download report (Markdown)"),
      h("a", { class: "btn", href: `/api/rfps/${id}/result`, download: `${state.rfp.filename}.json` }, "Download all data (JSON)"),
      h("a", { class: "btn", href: `/api/rfps/${id}/pdf`, target: "_blank", rel: "noopener" }, "Original PDF")),
    h("div", { class: "card" }, h("h2", { style: "margin-top:0" }, "How the document was read"),
      h("ul", {},
        h("li", {}, `${d.page_count} pages: ${d.page_kinds.digital} digital, ${d.page_kinds.mixed} mixed, ${d.page_kinds.scanned} scanned`),
        h("li", {}, `Template: ${result.profile}`),
        o.lines ? h("li", {}, `OCR: ${o.pages_read} page(s), ${o.lines} lines, mean confidence ${o.mean_confidence}, ${o.low_confidence_lines} low-confidence line(s)`) : null,
        h("li", {}, p.printed_page_offset !== null ? `Printed page = PDF page − ${p.printed_page_offset}` : "No printed page numbers found"),
        h("li", {}, `${p.sections_found} sections, ${p.paragraphs} paragraphs, ${result.findings.length} findings, ${state.questions.length} questions`),
        p.llm ? h("li", {}, p.llm.skipped ? `AI check: skipped — ${p.llm.skipped}`
          : `AI check (${p.llm.model}): ${p.llm.checked} question(s) checked, ${p.llm.rewritten} reworded, ${p.llm.rejected} rewording(s) rejected by validation, ${p.llm.ambiguous} flagged as ambiguous${p.llm.errors ? `, ${p.llm.errors} error(s)` : ""}`) : null,
        p.warnings.map(w => h("li", {}, h("span", { class: "badge warn" }, "warning"), " ", w)))));
}

// ---------- company profile ----------------------------------------------------------------------------------------
async function viewProfile() {
  const profile = await api("GET", "/api/profile");
  const keys = Object.keys(profile);
  const show = v => typeof v !== "object" ? String(v)
    : v.value !== undefined ? fmtNum(v.value) : v.option !== undefined ? (OPTION_LABEL[v.option] || v.option)
    : Object.entries(v).map(([k, x]) => `${k}: ${fmtPKR(x)}`).join(", ");
  $view.replaceChildren(h("div", { class: "card" },
    h("h1", {}, "Company profile"),
    h("p", { class: "muted" }, "Answers saved from earlier tenders. They are offered as suggestions on new tenders (turnover per year never expires; counts and yes/no answers after 6 months; documents after a year)."),
    keys.length ? h("div", { class: "table-wrap" }, h("table", {},
      h("thead", {}, h("tr", {}, ["Item", "Value", "Saved", ""].map(c => h("th", {}, c)))),
      h("tbody", {}, keys.map(k => h("tr", {}, h("td", {}, k), h("td", {}, show(profile[k].value)), h("td", { class: "small" }, fmtDate(profile[k].updated_at.slice(0, 10))),
        h("td", {}, h("button", { class: "btn small danger", onclick: async () => { await api("DELETE", `/api/profile/${encodeURIComponent(k)}`); route(); } }, "Remove")))))))
      : h("p", { class: "empty" }, "Nothing saved yet. Answer a tender's questions, then use “Save answers to company profile”.")));
}

route();
