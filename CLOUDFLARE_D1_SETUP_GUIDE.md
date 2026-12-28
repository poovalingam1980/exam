# Cloudflare Workers Static Assets + D1 அமைப்பு வழிகாட்டி (`cg.ceosvg.in` — v4.44)

1. இந்த ZIP கோப்பை Extract செய்து உங்கள் GitHub Repository-இன் முதன்மை இடத்தில் (root) push செய்யவும்:
   - பழைய root HTML மற்றும் `functions/` கோப்புறையை நீக்கிவிட்டு, புதிய **`wrangler.jsonc`**, **`src/worker.js`**, **`public/`** (46 கோப்புகள் + உங்கள் `icon-192.png`, `icon-512.png`) ஆகியவற்றை push செய்யவும்.
2. Cloudflare Dashboard → **Workers & Pages → + Create application → From Git repository → Continue with GitHub** சென்று உங்கள் Repository-ஐத் தேர்வு செய்து **Deploy** அழுத்தவும்.
   - `wrangler.jsonc`-இல் ஏற்கனவே `cg_ceosvg_db` D1 Binding (`DB`) இணைக்கப்பட்டுள்ளதால் `npx wrangler deploy` முதல் முயற்சியிலேயே வெற்றிகரமாக முடியும்!
3. Deploy முடிந்ததும் **Settings → Variables and Secrets** பகுதியில் 2 Secrets சேர்க்கவும்:
   - `AUTH_SECRET` (32+ எழுத்து ரகசியக் குறியீடு)
   - `ADMIN_KEY` (நிர்வாகி CSV பதிவிறக்கக் கடவுச்சொல்)
4. **Settings → Domains & Routes → + Add → Custom domain** சென்று **`cg.ceosvg.in`** இணைக்கவும் (இலவசம்).
