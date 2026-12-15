import { useRef, useState } from "react";
import { api } from "../lib/api";

export default function AuthModal({ onAuth }: { onAuth: (u: any) => void }) {
  const [mode, setMode] = useState<"login" | "signup">("signup");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [pass, setPass] = useState<string[]>(Array(7).fill(""));
  const [passErr, setPassErr] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [referral] = useState(() => new URLSearchParams(window.location.search).get("ref") ?? "");
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  const passcode = pass.join("");

  const pwChecks = { len: password.length >= 8, letter: /[A-Za-z]/.test(password), digit: /\d/.test(password) };
  const pwOk = pwChecks.len && pwChecks.letter && pwChecks.digit;
  const userValid = /^[A-Za-z0-9]+$/.test(username) && username.length >= 3 && username.length <= 10;

  function onPassChange(i: number, v: string) {
    setPassErr(false);
    const clean = v.replace(/[^A-Za-z]/g, "").toUpperCase();
    if (v.length > 1 || clean.length > 1) {
      // Paste: distribute across boxes from i.
      const next = [...pass]; let j = i;
      for (const ch of clean) { if (j < 7) next[j++] = ch; }
      setPass(next);
      requestAnimationFrame(() => boxes.current[Math.min(6, j)]?.focus());
      return;
    }
    const next = [...pass]; next[i] = clean;
    setPass(next);
    if (clean && i < 6) boxes.current[i + 1]?.focus();
  }
  function onPassKey(i: number, e: React.KeyboardEvent) {
    if (e.key === "Backspace" && !pass[i] && i > 0) boxes.current[i - 1]?.focus();
    if (e.key === "ArrowLeft" && i > 0) boxes.current[i - 1]?.focus();
    if (e.key === "ArrowRight" && i < 6) boxes.current[i + 1]?.focus();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setError(""); setBusy(true);
    try {
      if (mode === "signup") {
        if (!userValid) throw new Error("Username must be 3–10 letters/numbers");
        if (!pwOk) throw new Error("Password needs 8+ characters, a letter and a number");
        if (password !== confirm) throw new Error("Passwords do not match");
        if (!referral && passcode.length !== 7) { setPassErr(true); throw new Error("Enter the full 7-character club passcode"); }
        const r = referral
          ? await api.register({ username, password, confirm, referral })
          : await api.register({ username, password, confirm, passcode });
        if (referral) window.history.replaceState(null, "", window.location.pathname);
        onAuth(r.user);
      } else {
        const r = await api.login({ username, password });
        onAuth(r.user);
      }
    } catch (err: any) {
      if (err.data?.field === "passcode" || /passcode/i.test(err.message ?? "")) setPassErr(true);
      setError(err.message ?? "Something went wrong");
    } finally { setBusy(false); }
  }

  return (
    <div className="overlay">
      <form className="modal" onSubmit={submit} noValidate>
        <div className="modal-head">
          <div>
            <h2>GO <span style={{ color: "var(--accent)" }}>HOME CLUB</span></h2>
            <div style={{ fontSize: 14, color: "var(--muted)", marginTop: 2 }}>A quiet corner of Ikebukuro. Members only.</div>
          </div>
          <div style={{ fontSize: 22 }} aria-hidden>🌃</div>
        </div>
        <div className="modal-body">
          <div className="auth-tabs" role="tablist">
            {(["login", "signup"] as const).map((m) => (
              <button type="button" key={m} className={mode === m ? "active" : ""} onClick={() => { setMode(m); setError(""); }}>
                {m === "login" ? "Log in" : "Sign up"}
              </button>
            ))}
          </div>

          <div className="field">
            <label htmlFor="au">Username <span className="char-count">{username.length}/10</span></label>
            <input id="au" autoFocus value={username} maxLength={10} onChange={(e) => setUsername(e.target.value.replace(/[^A-Za-z0-9]/g, ""))}
              placeholder="3–10 letters & numbers" autoComplete="username" className={username && !userValid ? "err" : ""} />
            {mode === "signup" && username.length > 0 && !userValid && <div className="field-error">3–10 characters, letters and numbers only</div>}
          </div>

          <div className="field">
            <label htmlFor="ap">Password</label>
            <div className="pw-wrap">
              <input id="ap" type={showPw ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••" autoComplete={mode === "login" ? "current-password" : "new-password"} />
              <button type="button" onClick={() => setShowPw((s) => !s)} aria-label="Toggle password visibility">{showPw ? "Hide" : "Show"}</button>
            </div>
            {mode === "signup" && password && (
              <div style={{ fontSize: 13, marginTop: 5, color: "var(--muted)" }}>
                <span style={{ color: pwChecks.len ? "var(--accent)" : "var(--danger)" }}>8+ chars</span> ·{" "}
                <span style={{ color: pwChecks.letter ? "var(--accent)" : "var(--danger)" }}>a letter</span> ·{" "}
                <span style={{ color: pwChecks.digit ? "var(--accent)" : "var(--danger)" }}>a number</span>
              </div>
            )}
          </div>

          {mode === "signup" && (
            <>
              <div className="field">
                <label htmlFor="ac">Verify password</label>
                <input id="ac" type={showPw ? "text" : "password"} value={confirm} onChange={(e) => setConfirm(e.target.value)}
                  placeholder="Repeat it" autoComplete="new-password" className={confirm && confirm !== password ? "err" : ""} />
                {confirm && confirm !== password ? <div className="field-error">Passwords do not match</div>
                  : confirm && password && <div className="field-ok">Passwords match ✓</div>}
              </div>
              {referral ? (
                <div className="field">
                  <div style={{ fontSize: 14, color: "var(--accent)", border: "1px solid var(--border)", borderRadius: 10, padding: "10px 12px", textAlign: "center" }}>
                    ✓ You were invited — no club passcode needed. Just pick a username and password.
                  </div>
                </div>
              ) : (
              <div className="field">
                <label>Club passcode</label>
                <div className="passcode-row" role="group" aria-label="Club passcode, 7 characters">
                  {pass.map((v, i) => (
                    <input key={i} ref={(el) => { boxes.current[i] = el; }} className={`pass-box${passErr ? " err" : ""}${v ? " good" : ""}`}
                      value={v} maxLength={1} inputMode="text" autoComplete="off" aria-label={`Passcode character ${i + 1}`}
                      onChange={(e) => onPassChange(i, e.target.value)} onKeyDown={(e) => onPassKey(i, e)}
                      onPaste={(e) => { e.preventDefault(); const t = e.clipboardData.getData("text").replace(/-/g, ""); onPassChange(0, t); boxes.current[Math.min(6, t.length)]?.focus(); }} />
                  ))}
                </div>
                {passErr && <div className="field-error" style={{ textAlign: "center" }}>Incorrect passcode. Check with a club member.</div>}
                <div style={{ fontSize: 12.5, color: "var(--muted)", textAlign: "center", marginTop: 6 }}>7 characters — find it from someone already inside.</div>
              </div>
              )}
            </>
          )}

          {error && <div className="field-error" role="alert" style={{ marginBottom: 10 }}>{error}</div>}
          <button className="primary-btn" disabled={busy} type="submit">{busy ? "Entering…" : mode === "login" ? "Log in" : "Create account & enter"}</button>
          <div className="auth-note">
            {mode === "signup" ? "New here? You start in Class D and earn your way up." : <>Forgot something? Ask in person — there's no reset for the uninvited.</>}
          </div>
        </div>
      </form>
    </div>
  );
}
