// Calls to the FastAPI backend. Every error becomes an Error with a readable message.
const API_URL = import.meta.env.VITE_API_URL || "";

async function request(method, path, body, isForm = false) {
  let res;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method,
      headers: body !== undefined && !isForm ? { "Content-Type": "application/json" } : undefined,
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    });
  } catch {
    throw new Error("Cannot reach the backend. Make sure it is running (python -m app).");
  }
  if (res.status === 204) return null;
  const type = res.headers.get("content-type") || "";
  const data = type.includes("json") ? await res.json() : await res.text();
  if (!res.ok) {
    const detail = data && typeof data === "object" ? data.detail : null;
    throw new Error(typeof detail === "string" ? detail : `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  listRfps: () => request("GET", "/api/rfps"),
  getRfp: (id) => request("GET", `/api/rfps/${id}`),
  upload: (file, ocr) => {
    const form = new FormData();
    form.append("file", file);
    form.append("ocr", ocr ? "true" : "false");
    return request("POST", "/api/rfps", form, true);
  },
  deleteRfp: (id) => request("DELETE", `/api/rfps/${id}`),
  retry: (id) => request("POST", `/api/rfps/${id}/retry`),
  result: (id) => request("GET", `/api/rfps/${id}/result`),
  questions: (id) => request("GET", `/api/rfps/${id}/questions`),
  answer: (id, qid, payload) => request("PUT", `/api/rfps/${id}/answers/${qid}`, payload),
  // a reviewer's minimum where the RFP is unclear; threshold null removes it. Returns the whole questions view.
  decide: (id, qid, threshold) => request("PUT", `/api/rfps/${id}/decisions/${qid}`, { threshold }),
  saveToProfile: (id) => request("POST", `/api/rfps/${id}/profile`),
  profile: () => request("GET", "/api/profile"),
  deleteProfile: (key) => request("DELETE", `/api/profile/${encodeURIComponent(key)}`),
};

export const pdfUrl = (id, page) => `${API_URL}/api/rfps/${id}/pdf${page ? `#page=${page}` : ""}`;
export const reportUrl = (id) => `${API_URL}/api/rfps/${id}/report`;
export const resultUrl = (id) => `${API_URL}/api/rfps/${id}/result`;
