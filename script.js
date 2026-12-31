const $ = id => document.getElementById(id);
const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} }
};
let past = [];
try { past = JSON.parse(store.get("ct_history_v3", "[]")); } catch {}
let answer = "", job = null;

const esc = s => s.replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const inline = s => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");

// Small, safe Markdown reader: all AI text is escaped before display
function render(md, live) {
  $("result").classList.toggle("done", !live); // animate only finished answers
  let html = "", pre = false, list = "";
  const close = () => { if (list) html += `</${list}>`; list = ""; };
  for (const line of md.split("\n")) {
    if (line.trim().startsWith("```")) { close(); html += pre ? "</code></pre>" : "<pre><code>"; pre = !pre; continue; }
    if (pre) { html += esc(line) + "\n"; continue; }
    const head = line.match(/^#{1,4}\s+(.*)/), item = line.match(/^\s*([-*]|\d+\.)\s+(.*)/);
    const note = line.match(/^\s*(?:[-*]\s+|\d+\.\s+)?(?:\*\*)?(BUG|FIX):(?:\*\*)?\s*(.*)/);
    if (note) {
      close();
      const bug = note[1] === "BUG";
      html += `<div class="note ${bug ? "bug" : "fix"}"><b>${bug ? "🐞 Bug" : "✅ Fix"}</b>${inline(note[2])}</div>`;
    } else if (item) {
      const tag = /\d/.test(item[1]) ? "ol" : "ul";
      if (list !== tag) { close(); list = tag; html += `<${tag}>`; }
      html += `<li${tag === "ol" ? ` value="${parseInt(item[1])}"` : ""}>${inline(item[2])}</li>`;
    } else {
      close();
      if (head) html += `<h3>${inline(head[1])}</h3>`;
      else if (line.trim()) html += `<p>${inline(line)}</p>`;
    }
  }
  close();
  $("result").innerHTML = html + (pre ? "</code></pre>" : "");
}

async function explain() {
  if (job) { job.abort(); return; }
  const code = $("code").value.trimEnd(), lang = $("codeLang").value.trim();
  const out = $("outLang").value;
  if (!code.trim()) { $("status").textContent = "Paste some code first."; return; }
  const id = JSON.stringify([code, lang, out]);
  const saved = past.find(p => p.id === id);
  if (saved) { answer = saved.answer; render(answer); $("status").textContent = "Loaded from history."; return; }

  job = new AbortController();
  answer = ""; render("");
  $("run").textContent = "Stop";
  $("status").textContent = "Reading your code…";
  try {
    const res = await fetch("/api/explain", {
      method: "POST", signal: job.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, lang, out })
    });
    if (!res.ok) throw new Error(res.status === 429 ? "Too many requests. Wait a minute and try again." : `Request failed (${res.status})`);
    const reader = res.body.getReader(), decoder = new TextDecoder();
    let buffer = "", finish = "", painted = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const l of lines) {
        if (!l.startsWith("data:")) continue;
        const c = JSON.parse(l.slice(5)).candidates?.[0];
        answer += c?.content?.parts?.filter(p => !p.thought).map(p => p.text || "").join("") || "";
        finish = c?.finishReason || finish;
      }
      if (Date.now() - painted > 100) { render(answer, true); painted = Date.now(); $("status").textContent = "Writing…"; }
    }
    render(answer);
    if (!answer || finish !== "STOP") throw new Error("The answer is incomplete. Please try again.");
    past = [{ id, code, lang, out, answer }, ...past].slice(0, 15);
    store.set("ct_history_v3", JSON.stringify(past));
    $("status").textContent = "Done.";
  } catch (e) {
    $("status").textContent = e.name === "AbortError" ? "Stopped." : `Could not finish: ${e.message}`;
  } finally {
    job = null;
    $("run").textContent = "Explain code";
  }
}

$("run").onclick = explain;
document.addEventListener("keydown", e => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !job) explain(); });
$("sample").onclick = () => { $("code").value = 'marks = [72, 85, 90]\ntotal = 0\nfor m in marks:\n    total += m\nprint("Average:", total / len(marks))'; $("codeLang").value = "Python"; };
$("clear").onclick = () => { job?.abort(); $("code").value = $("codeLang").value = answer = ""; render(""); $("status").textContent = ""; };
$("copy").onclick = async () => {
  if (!answer) return;
  try { await navigator.clipboard.writeText(answer); $("status").textContent = "Copied."; }
  catch { $("status").textContent = "Could not copy. Select the text and copy it."; }
};
$("historyBtn").onclick = () => {
  $("historyList").textContent = past.length ? "" : "Your explanations will appear here.";
  past.forEach(p => {
    const b = document.createElement("button");
    b.className = "item";
    b.textContent = `${p.lang || "Code"}, ${p.out.split(" ")[0]}: ${p.code.split("\n")[0]}`;
    b.onclick = () => { job?.abort(); $("code").value = p.code; $("codeLang").value = p.lang; $("outLang").value = p.out; answer = p.answer; render(answer); $("historyDlg").close(); };
    $("historyList").append(b);
  });
  $("historyDlg").showModal();
};
store.set("ct_api_key", "");
