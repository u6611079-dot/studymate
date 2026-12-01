// Starter screen: proves the app can log in and read data from Supabase.
// Nay: replace this with the real screens from Figma (see docs/frontend-guide.md).
import { useEffect, useState } from "react";
import { supabase } from "./lib/supabase";
import "./App.css";

export default function App() {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  if (loading) return <main className="screen">Loading…</main>;
  return session ? <Home /> : <Login />;
}

function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) setError(error.message);
    setBusy(false);
  }

  return (
    <main className="screen">
      <h1>StudyMate</h1>
      <form onSubmit={onSubmit} className="card">
        <input type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <input type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        {error && <p className="error">{error}</p>}
        <button disabled={busy}>{busy ? "Logging in…" : "Log in"}</button>
      </form>
    </main>
  );
}

function Home() {
  const [profile, setProfile] = useState(null);
  const [exams, setExams] = useState([]);

  useEffect(() => {
    supabase.from("profiles").select("name").single().then(({ data }) => setProfile(data));
    supabase
      .from("exams")
      .select("id, title, exam_date, topics ( id, name, priority_score )")
      .gte("exam_date", new Date().toISOString().slice(0, 10))
      .order("exam_date")
      .then(({ data }) => setExams(data ?? []));
  }, []);

  return (
    <main className="screen">
      <h1>Hi {profile?.name || "there"} 👋</h1>
      <p className="muted">Connected to Supabase. Upcoming exams:</p>
      {exams.map((exam) => (
        <section key={exam.id} className="card">
          <strong>{exam.title}</strong>
          <span className="muted">{exam.exam_date}</span>
          <ul>
            {[...exam.topics]
              .sort((a, b) => (b.priority_score ?? 0) - (a.priority_score ?? 0))
              .map((t) => (
                <li key={t.id}>
                  {t.name} <span className="muted">priority {t.priority_score ?? "–"}</span>
                </li>
              ))}
          </ul>
        </section>
      ))}
      <button className="secondary" onClick={() => supabase.auth.signOut()}>Log out</button>
    </main>
  );
}
