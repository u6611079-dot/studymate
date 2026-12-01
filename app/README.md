# StudyMate app (React + Vite)

**New here? Read [../docs/notes-for-nay.md](../docs/notes-for-nay.md) first.**

```bash
npm install
cp .env.example .env.local   # fill in the Project URL and publishable key
npm run dev                  # add -- --host to open it on your phone (same Wi-Fi)
```

- `src/lib/supabase.js` – the Supabase connection (import `supabase` from here).
- `src/App.jsx` – starter login + "upcoming exams" screen. Replace with the real screens.
- How every screen reads and writes data: [../docs/frontend-guide.md](../docs/frontend-guide.md).
